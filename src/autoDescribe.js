import { AUTO_DESCRIBE } from './autoDescribeConfig.js'

const userStopped = 'Auto Describe stopped.'
const recordingFailed = 'Could not start an automatic recording. Check that the camera is live and try again.'
const samplingFailed = 'Could not sample camera movement. Restart Auto Describe or switch to Timed.'
const analysisFailed = 'Clip analysis failed. Start Auto Describe again to retry.'
const reachedLimit = 'Session limit reached. Start Auto Describe again to continue.'

function retainedCount({ latest, candidate }) {
  return Number(Boolean(latest)) + Number(Boolean(candidate && candidate !== latest))
}

export function createAutoDescribe({
  recorder,
  analyze,
  createMotionSampler,
  onResult,
  onStop,
  now = () => performance.now(),
  timers = globalThis,
  settings,
}) {
  const { durationMs, intervalMs, maxSubmissions, historyLimit, candidateMaxAgeMs } = {
    ...AUTO_DESCRIBE, ...settings,
  }
  const listeners = new Set()
  let nextSessionId = 0
  let nextClipId = 0
  let lastSubmittedAt = -Infinity
  let session = null
  let snapshot = {
    active: false,
    mode: 'timed',
    status: 'off',
    reason: '',
    sessionId: null,
    submitted: 0,
    skipped: 0,
    pending: false,
    bufferedClips: 0,
    secondsRemaining: null,
    history: [],
    capture: null,
  }

  function update(fields) {
    snapshot = { ...snapshot, ...fields }
    listeners.forEach((listener) => listener())
  }

  function clearTimer(current) {
    timers.clearTimeout(current.timer)
    current.timer = null
  }

  function releaseCapture(current) {
    const recording = current.recording
    current.recording = null
    recording?.handle?.cancel()

    if (current.motion) {
      const motion = current.motion
      motion.sampler?.stop()
      motion.sampler = null
      motion.latest = null
      motion.candidate = null
    }
  }

  function endSession(current, reason, { completed = false } = {}) {
    if (!current || session !== current) return
    session = null
    clearTimer(current)
    releaseCapture(current)
    current.request?.abort()
    current.stream = null
    current.request = null
    update({
      active: false,
      status: completed && current.motion ? 'finished' : 'off',
      reason,
      pending: false,
      bufferedClips: 0,
      secondsRemaining: null,
      capture: null,
    })
    if (!completed) onStop?.(current.id)
  }

  function waitForNextTimedCapture(current) {
    if (session !== current) return

    const remaining = Math.max(0, current.nextCaptureAt - now())
    update({
      status: 'waiting',
      secondsRemaining: Math.ceil(remaining / 1_000),
      capture: null,
    })
    if (session !== current) return
    current.timer = timers.setTimeout(() => {
      if (session !== current) return
      if (now() < current.nextCaptureAt) waitForNextTimedCapture(current)
      else startCapture(current)
    }, remaining > 0 ? remaining % 1_000 || 1_000 : 0)
  }

  async function analyzeCapture(current, id, clip) {
    if (session !== current || current.request) return
    const request = new AbortController()
    current.request = request
    let counted = false
    update({
      status: 'analyzing',
      capture: { id, startedAt: clip.startedAt, endedAt: clip.endedAt },
    })
    if (session !== current) return

    let description
    try {
      description = await analyze(clip, {
        signal: request.signal,
        onSubmit() {
          request.signal.throwIfAborted()
          if (counted || session !== current) return
          counted = true
          lastSubmittedAt = now()
          const submitted = snapshot.submitted + 1
          if (submitted >= maxSubmissions && current.motion) {
            clearTimer(current)
            releaseCapture(current)
            update({ submitted, bufferedClips: 0, pending: false, secondsRemaining: null })
          } else {
            update({ submitted })
          }
        },
      })
      if (!counted) throw new Error(analysisFailed)
    } catch (error) {
      if (session === current) {
        current.request = null
        endSession(current, error?.message || analysisFailed)
      }
      return
    }

    if (session !== current) return
    const entry = {
      id,
      sessionId: current.id,
      clipId: id,
      startedAt: clip.startedAt,
      endedAt: clip.endedAt,
      description,
      ...(current.motion && { mode: current.mode, captureAgeMs: Math.max(0, now() - clip.capturedAt) }),
    }
    update({ history: [entry, ...snapshot.history].slice(0, historyLimit) })
    if (session !== current) return
    try {
      onResult?.(entry)
    } finally {
      if (session === current) {
        current.request = null
        if (snapshot.submitted >= maxSubmissions) endSession(current, reachedLimit, { completed: true })
        else if (current.motion) processMovement(current)
        else waitForNextTimedCapture(current)
      }
    }
  }

  function removeCandidate(motion) {
    if (motion.latest === motion.candidate) motion.latest = null
    motion.candidate = null
  }

  function processMovement(current, skipped = snapshot.skipped) {
    if (session !== current) return
    clearTimer(current)
    const motion = current.motion
    const time = now()
    const expiresAt = motion.candidate ? motion.candidate.capturedAt + candidateMaxAgeMs : Infinity
    if (time >= expiresAt) {
      removeCandidate(motion)
      skipped += 1
    }

    const candidate = motion.candidate
    const remaining = Math.max(0, lastSubmittedAt + intervalMs - time)
    if (candidate && !current.request && remaining === 0) {
      removeCandidate(motion)
      update({
        status: 'movement',
        pending: false,
        bufferedClips: retainedCount(motion),
        secondsRemaining: null,
        skipped,
      })
      void analyzeCapture(current, candidate.id, candidate)
      return
    }

    update({
      status: current.request ? 'analyzing' : candidate ? 'waiting' : 'buffering',
      capture: current.request ? snapshot.capture : null,
      pending: Boolean(candidate),
      bufferedClips: retainedCount(motion),
      secondsRemaining: candidate && remaining > 0 ? Math.ceil(remaining / 1_000) : null,
      skipped,
    })
    if (session !== current || !candidate) return
    const nextTick = remaining > 0 ? remaining % 1_000 || 1_000 : Infinity
    current.timer = timers.setTimeout(() => processMovement(current), Math.min(expiresAt - time, nextTick))
  }

  function retainMovementClip(current, clip) {
    const motion = current.motion
    motion.latest = clip
    let skipped = snapshot.skipped
    if (clip.motion?.qualifies) {
      if (motion.candidate) skipped += 1
      motion.candidate = clip
    }
    processMovement(current, skipped)
  }

  function handleSamplingError(current, error) {
    endSession(current, typeof error === 'string' ? error : samplingFailed)
  }

  function endClipSampling(current, endedAt) {
    try {
      return current.motion.sampler.endClip(endedAt)
    } catch {
      handleSamplingError(current)
      return null
    }
  }

  function startCapture(current) {
    if (session !== current || current.recording || (current.motion && !current.motion.sampler)) return
    const capture = { id: ++nextClipId, handle: null, capturedAt: null, motionSummary: null }
    current.recording = capture
    const isCurrent = () => session === current && current.recording === capture
    const motion = current.motion
    if (!motion) update({ status: 'recording', secondsRemaining: null, capture: null })
    if (!isCurrent()) return
    const recording = recorder.recordAutomatic(current.stream, {
      durationMs,
      onFinalizing(endedAt) {
        if (!isCurrent()) return
        capture.capturedAt = now()
        if (motion) {
          capture.motionSummary = endClipSampling(current, endedAt)
          if (isCurrent() && capture.motionSummary?.qualifies && !current.request && !motion.candidate) {
            update({ status: 'movement' })
          }
        } else {
          update({ status: 'finalizing', capture: { ...snapshot.capture, endedAt } })
        }
      },
      onClip(clip) {
        if (!isCurrent()) return
        current.recording = null
        if (!motion) {
          void analyzeCapture(current, capture.id, clip)
          return
        }
        const motionSummary = capture.motionSummary ?? endClipSampling(current, clip.endedAt)
        if (session !== current) return
        retainMovementClip(current, {
          ...clip,
          id: capture.id,
          byteSize: clip.blob.size,
          motion: motionSummary,
          capturedAt: capture.capturedAt ?? now(),
        })
        startCapture(current)
      },
      onError(error) {
        if (isCurrent()) endSession(current, error)
      },
    })

    if (!isCurrent()) {
      recording?.cancel()
      return
    }
    if (!recording) {
      endSession(current, recordingFailed)
      return
    }
    capture.handle = recording
    if (motion) {
      try {
        motion.sampler.beginClip(recording.startedAt)
      } catch {
        handleSamplingError(current)
      }
    } else {
      current.nextCaptureAt = now() + intervalMs
      update({ capture: { id: capture.id, startedAt: recording.startedAt, endedAt: null } })
    }
  }

  return {
    start(stream, { mode = 'timed', video } = {}) {
      if (session || recorder.isBusy() || (mode !== 'timed' && mode !== 'movement')) return false
      const motion = mode === 'movement' ? { sampler: null, latest: null, candidate: null } : null
      const current = { id: ++nextSessionId, mode, motion, stream, timer: null, recording: null, request: null }
      session = current
      update({
        active: true,
        mode,
        status: motion ? 'buffering' : 'recording',
        reason: '',
        sessionId: current.id,
        submitted: 0,
        skipped: 0,
        pending: false,
        bufferedClips: 0,
      })
      if (motion && session === current) {
        try {
          const sampler = createMotionSampler(video, { onError: (error) => handleSamplingError(current, error) })
          if (session !== current) sampler?.stop()
          else if (sampler) motion.sampler = sampler
          else handleSamplingError(current)
        } catch {
          handleSamplingError(current)
        }
      }
      startCapture(current)
      return session === current
    },
    stop(reason = userStopped) { endSession(session, reason) },
    isActive: () => session !== null,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
