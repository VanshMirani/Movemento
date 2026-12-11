import { CLIP_DURATION_MS, CLIP_MAX_BYTES } from './clipLimits.js'

const recordingTypes = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4']
const supportedContainers = new Set(['video/webm', 'video/mp4'])
const recordingBitrate = 2_500_000
const finalizationTimeoutMs = 3_000

function baseType(type) {
  return type.split(';', 1)[0].trim().toLowerCase()
}

export function createClipRecorder({
  Recorder,
  Stream,
  urlApi,
  now = () => performance.now(),
  wallNow = () => Date.now(),
  timers = globalThis,
}) {
  const supported = typeof Recorder === 'function' && typeof Stream === 'function'
    && typeof urlApi?.createObjectURL === 'function' && typeof urlApi?.revokeObjectURL === 'function'
  const listeners = new Set()
  let snapshot = { supported, state: 'idle', clip: null, secondsRemaining: 0, error: '' }
  let active = null

  function update(fields) {
    snapshot = { ...snapshot, ...fields }
    listeners.forEach((listener) => listener())
  }

  function releaseClip() {
    if (snapshot.clip) urlApi.revokeObjectURL(snapshot.clip.url)
  }

  function clearTimers(session) {
    timers.clearTimeout(session.autoStop)
    timers.clearInterval(session.countdown)
    timers.clearTimeout(session.finalizeTimeout)
  }

  function detach(session) {
    active = null
    clearTimers(session)
    session.recorder.ondataavailable = null
    session.recorder.onstop = null
    session.recorder.onerror = null
    for (const track of session.tracks) {
      track.removeEventListener('ended', session.onTrackEnded)
    }
  }

  function discard(session) {
    detach(session)
    session.chunks.length = 0
    // Only MediaRecorder owns its encoder. The original live-camera tracks are shared.
    if (session.recorder.state !== 'inactive') {
      try {
        session.recorder.stop()
      } catch {
        // The underlying camera may already have shut down the encoder.
      }
    }
  }

  function reportError(error, automatic) {
    if (automatic) automatic.onError(error)
    else update({ state: snapshot.clip ? 'ready' : 'idle', secondsRemaining: 0, error })
  }

  function fail(session, error) {
    if (active !== session) return
    discard(session)
    reportError(error, session.automatic)
  }

  function finish(session) {
    if (active !== session) return
    if (session.stoppedAt === null) {
      fail(session, 'The camera stopped before the clip was ready. Start the camera and record again.')
      return
    }

    const durationMs = session.stoppedAt - session.startedAt
    if (!session.bytes || !Number.isFinite(durationMs) || durationMs <= 0) {
      fail(session, 'The recording was empty. Try recording a longer clip.')
      return
    }

    const mimeType = session.recorder.mimeType || session.chunks.find((chunk) => chunk.type)?.type || ''
    if (!supportedContainers.has(baseType(mimeType))) {
      fail(session, 'The browser produced an unsupported video format. Try recording in a browser that supports WebM or MP4.')
      return
    }

    let clip
    try {
      const blob = new Blob(session.chunks, { type: mimeType })
      clip = {
        blob, durationMs, mimeType,
        startedAt: session.captureStartedAt,
        endedAt: session.captureEndedAt,
      }
      if (!session.automatic) clip.url = urlApi.createObjectURL(blob)
    } catch {
      fail(session, 'The clip could not be prepared. Try recording again.')
      return
    }

    detach(session)
    session.chunks.length = 0
    if (session.automatic) {
      session.automatic.onClip(clip)
    } else {
      update({ state: 'ready', clip, secondsRemaining: 0 })
    }
  }

  function stopSession(session) {
    if (!session || active !== session || session.stoppedAt !== null) return

    session.stoppedAt = now()
    session.captureEndedAt = wallNow()
    clearTimers(session)
    if (session.automatic) session.automatic.onFinalizing(session.captureEndedAt)
    else update({ state: 'finalizing', secondsRemaining: 0 })
    if (active !== session) return

    session.finalizeTimeout = timers.setTimeout(() => {
      fail(session, 'The browser could not finish the recording. Try recording again.')
    }, finalizationTimeoutMs)
    try {
      session.recorder.stop()
    } catch {
      fail(session, 'The recording could not be finished. Try recording again.')
    }
  }

  function startSession(stream, automatic = null) {
    if (active) return null
    if (!supported) {
      reportError('This browser does not support clip recording.', automatic)
      return null
    }

    const tracks = stream?.getVideoTracks().filter((track) => track.readyState === 'live') ?? []
    if (!tracks.length) {
      reportError('Start the live camera before recording a clip.', automatic)
      return null
    }

    const durationMs = automatic?.durationMs ?? CLIP_DURATION_MS
    let session
    try {
      const canCheckType = typeof Recorder.isTypeSupported === 'function'
      const mimeType = canCheckType ? recordingTypes.find((type) => Recorder.isTypeSupported(type)) : ''
      if (canCheckType && !mimeType) {
        reportError('This browser cannot record WebM or MP4 video.', automatic)
        return null
      }
      const recorder = new Recorder(new Stream(tracks), {
        videoBitsPerSecond: recordingBitrate,
        ...(mimeType ? { mimeType } : {}),
      })
      session = {
        recorder, tracks, automatic, chunks: [], bytes: 0,
        startedAt: now(), stoppedAt: null,
        captureStartedAt: wallNow(), captureEndedAt: null,
        onTrackEnded: () => fail(session, 'The camera stopped during recording. Start the camera and record again.'),
      }
      active = session
      for (const track of tracks) track.addEventListener('ended', session.onTrackEnded)
      recorder.ondataavailable = ({ data }) => {
        if (active !== session || !data?.size) return
        session.bytes += data.size
        if (session.bytes > CLIP_MAX_BYTES) {
          fail(session, 'The recording exceeded the 10 MB limit. Try a shorter clip.')
          return
        }
        session.chunks.push(data)
      }
      recorder.onstop = () => finish(session)
      recorder.onerror = () => fail(session, 'Recording failed. Check the camera and try again.')
      recorder.start(500)
    } catch {
      if (session && active === session) discard(session)
      reportError('Recording could not start. Try another browser or restart the camera.', automatic)
      return null
    }

    if (!automatic) {
      releaseClip()
      update({ state: 'recording', clip: null, secondsRemaining: Math.ceil(durationMs / 1_000), error: '' })
      session.countdown = timers.setInterval(() => {
        if (active !== session || session.stoppedAt !== null) return
        const remaining = Math.max(0, Math.ceil((durationMs - (now() - session.startedAt)) / 1_000))
        if (remaining !== snapshot.secondsRemaining) update({ secondsRemaining: remaining })
      }, 200)
    }
    session.autoStop = timers.setTimeout(() => stopSession(session), durationMs)
    return session
  }

  return {
    start(stream) { return Boolean(startSession(stream)) },
    recordAutomatic(stream, callbacks) {
      const session = startSession(stream, callbacks)
      if (!session) return null
      return {
        startedAt: session.captureStartedAt,
        cancel() { if (active === session) discard(session) },
      }
    },
    stop() { if (active && !active.automatic) stopSession(active) },
    isBusy: () => Boolean(active),
    cancel(error = 'Recording canceled.') {
      if (active) fail(active, error)
    },
    deleteClip() {
      if (active && !active.automatic) return
      releaseClip()
      update({ state: 'idle', clip: null, error: '' })
    },
    release() {
      if (active) discard(active)
      releaseClip()
      update({ state: 'idle', clip: null, error: '', secondsRemaining: 0 })
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
