import { waveConfig } from './waveConfig.js'

const arms = [
  { side: 'left', shoulderIndex: 11, elbowIndex: 13, wristIndex: 15 },
  { side: 'right', shoulderIndex: 12, elbowIndex: 14, wristIndex: 16 },
]

function visible(landmark) {
  return landmark && landmark.visibility >= waveConfig.minimumVisibility
    && landmark.x >= 0 && landmark.x <= 1
    && landmark.y >= 0 && landmark.y <= 1
}

function shoulderWidth(landmarks, aspectRatio) {
  const left = landmarks[11]
  const right = landmarks[12]
  if (!visible(left) || !visible(right) || Math.abs(left.x - right.x) < waveConfig.minimumShoulderSpan) {
    return 0
  }

  // Convert x to the same image units as y before computing lengths.
  return Math.hypot((left.x - right.x) * aspectRatio, left.y - right.y)
}

function readArm(landmarks, arm, width, aspectRatio) {
  const shoulder = landmarks[arm.shoulderIndex]
  const elbow = landmarks[arm.elbowIndex]
  const wrist = landmarks[arm.wristIndex]
  if (!width || !visible(elbow) || !visible(wrist)) return null

  return {
    raised: (wrist.y - shoulder.y) / width <= waveConfig.wristBelowShoulderTolerance
      && (elbow.y - wrist.y) / width >= waveConfig.wristAboveElbowMinimum,
    lateral: (wrist.x - shoulder.x) * aspectRatio / width,
  }
}

function resetHistory(arm) {
  arm.samples = []
  if (arm.phase === 'candidate') arm.phase = 'observing'
}

function endEpisode(arm, timestampMs) {
  if (arm.phase === 'waving') arm.cooldownUntil = timestampMs + waveConfig.cooldownMs
  arm.phase = 'observing'
  arm.activityPosition = null
  resetHistory(arm)
}

function loseArm(arm, timestampMs) {
  resetHistory(arm)
  arm.loweredAt = null
  // Brief occlusion invalidates evidence but does not split a confirmed wave.
  if (timestampMs - arm.lastVisibleAt >= waveConfig.trackingLossMs) endEpisode(arm, timestampMs)
}

function measureStrokes(samples) {
  const origin = samples[0]
  let extreme = origin
  let direction = 0
  let sequenceStart = origin.timestampMs
  let strokes = 0
  let lastStrokeAt = -Infinity

  for (let index = 1; index < samples.length; index += 1) {
    const sample = samples[index]
    const displacement = sample.lateral - extreme.lateral
    if (direction * displacement > 0) {
      extreme = sample
    } else if (Math.abs(displacement) >= waveConfig.minimumStrokeDistance
      && sample.timestampMs - extreme.timestampMs >= waveConfig.minimumStrokeMs) {
      // A reversal is a full stroke away from the previous direction's extremum.
      direction = Math.sign(displacement)
      if (sample.timestampMs - lastStrokeAt > waveConfig.maximumStrokeGapMs) {
        sequenceStart = extreme.timestampMs
        strokes = 0
      }
      strokes += 1
      extreme = sample
      lastStrokeAt = sample.timestampMs
    }
  }

  return { strokes, lastStrokeAt, duration: lastStrokeAt - sequenceStart }
}

function observeRaisedArm(arm, observation, timestampMs, events) {
  if (arm.phase === 'waving') {
    if (timestampMs - arm.lastMotionAt >= waveConfig.stillnessMs) {
      endEpisode(arm, timestampMs)
    } else {
      if (Math.abs(observation.lateral - arm.activityPosition) >= waveConfig.activityDistance) {
        arm.activityPosition = observation.lateral
        arm.lastMotionAt = timestampMs
      }
      return
    }
  }

  arm.samples.push({ timestampMs, lateral: observation.lateral })
  while (timestampMs - arm.samples[0].timestampMs > waveConfig.historyMs) arm.samples.shift()

  const { strokes, lastStrokeAt, duration } = measureStrokes(arm.samples)
  const recentMotion = timestampMs - lastStrokeAt < waveConfig.stillnessMs
  arm.phase = strokes > 0 && recentMotion ? 'candidate' : 'observing'

  if (strokes >= waveConfig.minimumStrokes && arm.samples.length >= waveConfig.minimumSamples
    && duration >= waveConfig.minimumSequenceMs && recentMotion && timestampMs >= arm.cooldownUntil) {
    arm.phase = 'waving'
    arm.lastMotionAt = timestampMs
    arm.activityPosition = observation.lateral
    arm.samples = []
    events.push({ action: 'wave', side: arm.side, timestampMs })
  }
}

function inspectArm(arm, width, observation, timestampMs) {
  const base = { side: arm.side, available: Boolean(observation), phase: arm.phase }
  if (!observation) {
    return { ...base, reason: width ? 'Elbow or wrist unreliable' : 'Shoulder scale unreliable' }
  }
  if (!observation.raised) return { ...base, reason: 'Wrist is too low relative to shoulder or elbow' }
  if (arm.phase === 'waving') return { ...base, reason: null }

  const { samples } = arm
  const { strokes, lastStrokeAt, duration } = measureStrokes(samples)
  let reason = 'Waiting for fresh alternating movement'
  if (samples.length < waveConfig.minimumSamples) reason = 'Too few fresh samples'
  else if (strokes < waveConfig.minimumStrokes) reason = 'Too few qualifying alternating strokes'
  else if (duration < waveConfig.minimumSequenceMs) reason = 'Movement sequence is too short'
  else if (timestampMs < arm.cooldownUntil) reason = 'Previous wave cooling down'
  else if (timestampMs - lastStrokeAt >= waveConfig.stillnessMs) reason = 'Qualifying movement is stale'
  return { ...base, samples: samples.length, strokes, reason }
}

export function createWaveDetector({ diagnostics = false } = {}) {
  const states = arms.map((arm) => ({
    ...arm,
    samples: [],
    phase: 'observing',
    lastVisibleAt: -Infinity,
    lastMotionAt: -Infinity,
    cooldownUntil: -Infinity,
    loweredAt: null,
    activityPosition: null,
  }))
  let lastTimestamp = -Infinity
  let status = 'insufficient'
  let debug

  function result(events = []) {
    return diagnostics ? { status, events, debug } : { status, events }
  }

  return {
    observe(timestampMs, poseLandmarks, aspectRatio = 1) {
      if (!Number.isFinite(timestampMs) || timestampMs <= lastTimestamp) return result()

      const gap = timestampMs - lastTimestamp
      lastTimestamp = timestampMs
      const landmarks = poseLandmarks ?? []
      const width = Number.isFinite(aspectRatio) && aspectRatio > 0
        ? shoulderWidth(landmarks, aspectRatio) : 0
      const events = []
      const phases = []
      const armDetails = diagnostics ? [] : null

      for (const arm of states) {
        if (gap > waveConfig.maximumSampleGapMs) loseArm(arm, timestampMs)
        const observation = readArm(landmarks, arm, width, aspectRatio)

        if (!observation) {
          loseArm(arm, timestampMs)
          if (armDetails) armDetails.push(inspectArm(arm, width, observation, timestampMs))
          continue
        }

        arm.lastVisibleAt = timestampMs
        if (!observation.raised) {
          resetHistory(arm)
          arm.loweredAt ??= timestampMs
          if (timestampMs - arm.loweredAt >= waveConfig.loweredArmMs) endEpisode(arm, timestampMs)
          phases.push('observing')
          if (armDetails) armDetails.push(inspectArm(arm, width, observation, timestampMs))
          continue
        }

        arm.loweredAt = null
        observeRaisedArm(arm, observation, timestampMs, events)
        phases.push(arm.phase)
        if (armDetails) armDetails.push(inspectArm(arm, width, observation, timestampMs))
      }

      if (phases.includes('waving')) status = 'waving'
      else if (phases.includes('candidate')) status = 'candidate'
      else status = phases.length ? 'observing' : 'insufficient'
      if (armDetails) {
        debug = {
          available: phases.length > 0,
          candidate: status === 'candidate',
          confirmed: status === 'waving',
          arms: armDetails,
        }
      }
      return result(events)
    },

    expire(timestampMs) {
      if (timestampMs - lastTimestamp > waveConfig.maximumSampleGapMs) {
        for (const arm of states) loseArm(arm, timestampMs)
        status = 'insufficient'
        if (diagnostics) {
          debug = {
            available: false,
            candidate: false,
            confirmed: false,
            reason: 'Waiting for fresh pose observations',
          }
        }
      }
      return result()
    },
  }
}
