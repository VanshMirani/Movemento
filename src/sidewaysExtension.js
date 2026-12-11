import { sidewaysExtensionConfig as config } from './postureConfig.js'

const armLandmarkNames = ['Left shoulder', 'Right shoulder', 'Left elbow', 'Right elbow', 'Left wrist', 'Right wrist']

function fail(diagnostic, failure, observed = null, threshold = null) {
  if (diagnostic) Object.assign(diagnostic, { failure, observed, threshold })
  return false
}

function visible(landmark, name, diagnostic) {
  if (!landmark || !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) {
    return fail(diagnostic, `${name} landmark missing`)
  }
  if (landmark.x < 0 || landmark.x > 1 || landmark.y < 0 || landmark.y > 1) {
    return fail(diagnostic, `${name} outside the video frame`)
  }
  if (!Number.isFinite(landmark.visibility) || landmark.visibility < config.minimumVisibility) {
    return fail(diagnostic, `${name} visibility below minimum`, landmark.visibility, config.minimumVisibility)
  }
  // The installed MediaPipe converter only includes presence when the model sets it.
  if (landmark.presence !== undefined && !(landmark.presence >= config.minimumPresence)) {
    return fail(diagnostic, `${name} presence below minimum`, landmark.presence, config.minimumPresence)
  }
  return true
}

function displacement(from, to) {
  return { x: to.x - from.x, y: to.y - from.y }
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y
}

function axisDeviation(vector, axis) {
  return Math.abs(vector.x * axis.y - vector.y * axis.x)
}

function extendsAlong(shoulder, elbow, wrist, outward, shoulderSpan, limits, side, diagnostic) {
  const upperArm = displacement(shoulder, elbow)
  const forearm = displacement(elbow, wrist)
  const wholeArm = displacement(shoulder, wrist)
  const elbowReach = dot(upperArm, outward) / shoulderSpan
  const forearmReach = dot(forearm, outward) / shoulderSpan
  const wristReach = dot(wholeArm, outward) / shoulderSpan

  if (elbowReach < limits.minimumElbowReach) {
    return fail(diagnostic, `${side} elbow outward reach below minimum`, elbowReach, limits.minimumElbowReach)
  }
  if (forearmReach < limits.minimumForearmReach) {
    return fail(diagnostic, `${side} forearm outward reach below minimum`, forearmReach, limits.minimumForearmReach)
  }
  if (wristReach < limits.minimumWristReach) {
    return fail(diagnostic, `${side} wrist outward reach below minimum`, wristReach, limits.minimumWristReach)
  }

  // Preserve a small measurement tolerance. A greater reach can have a greater
  // perpendicular offset while remaining at the same shallow shoulder-axis angle.
  const elbowDeviation = axisDeviation(upperArm, outward) / shoulderSpan
  const elbowLimit = Math.max(limits.elbowDeviationFloor, elbowReach * limits.maximumElbowSlope)
  if (elbowDeviation > elbowLimit) {
    return fail(diagnostic, `${side} elbow too far from the shoulder axis`, elbowDeviation, elbowLimit)
  }
  const wristDeviation = axisDeviation(wholeArm, outward) / shoulderSpan
  const wristLimit = Math.max(limits.wristDeviationFloor, wristReach * limits.maximumWristSlope)
  if (wristDeviation > wristLimit) {
    return fail(diagnostic, `${side} wrist too far from the shoulder axis`, wristDeviation, wristLimit)
  }

  // The shoulder-to-elbow and elbow-to-wrist vectors point in the same
  // direction when the arm is straight.
  const lengths = Math.hypot(upperArm.x, upperArm.y) * Math.hypot(forearm.x, forearm.y)
  const elbowCosine = dot(upperArm, forearm) / lengths
  return elbowCosine >= limits.minimumElbowCosine
    || fail(diagnostic, `${side} elbow bend exceeds tolerance`, elbowCosine, limits.minimumElbowCosine)
}

function armsExtended(landmarks, aspectRatio, limits, diagnostic) {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    fail(diagnostic, 'Video aspect ratio unavailable')
    return null
  }

  const points = armLandmarkNames.map((_, offset) => landmarks?.[11 + offset])
  if (!points.every((landmark, i) => visible(landmark, armLandmarkNames[i], diagnostic))) return null
  if (diagnostic) diagnostic.available = true

  // MediaPipe normalizes each coordinate by a different image dimension.
  // Express both in frame-width units before measuring angles and lengths.
  const [leftShoulder, rightShoulder, leftElbow, rightElbow, leftWrist, rightWrist] = points.map(
    ({ x, y }) => ({ x, y: y / aspectRatio }),
  )
  const across = displacement(leftShoulder, rightShoulder)
  const shoulderSpan = Math.hypot(across.x, across.y)
  if (!Number.isFinite(shoulderSpan) || shoulderSpan < config.minimumShoulderSpan) {
    fail(diagnostic, 'Shoulder span below minimum', shoulderSpan, config.minimumShoulderSpan)
    return null
  }

  const rightAxis = { x: across.x / shoulderSpan, y: across.y / shoulderSpan }
  const leftAxis = { x: -rightAxis.x, y: -rightAxis.y }
  return extendsAlong(leftShoulder, leftElbow, leftWrist, leftAxis, shoulderSpan, limits, 'Left', diagnostic)
    && extendsAlong(rightShoulder, rightElbow, rightWrist, rightAxis, shoulderSpan, limits, 'Right', diagnostic)
}

export function createSidewaysExtensionDetector({ diagnostics = false } = {}) {
  let status = 'unknown'
  let lastObservedAt = -Infinity
  let latestTimestamp = -Infinity
  let candidateSince = null
  let exitSince = null
  let lastExtendedAt = -Infinity
  let episodeActive = false
  const reading = diagnostics ? { available: false, failure: 'Waiting for pose landmarks', observed: null, threshold: null } : null

  function result(events = []) {
    if (!reading) return { status, events }
    return {
      status,
      events,
      debug: {
        ...reading,
        candidate: candidateSince !== null,
        candidateMs: candidateSince === null ? 0 : lastObservedAt - candidateSince,
        confirmed: status === 'active',
      },
    }
  }

  function advanceClock(timestampMs) {
    latestTimestamp = timestampMs
    if (timestampMs - lastObservedAt > config.maximumSampleGapMs) {
      candidateSince = null
      exitSince = null
      status = 'unknown'
      if (reading) {
        reading.available = false
        fail(reading, 'No recent pose sample')
      }
    }
    if (episodeActive && timestampMs - lastExtendedAt >= config.releaseMs) {
      episodeActive = false
    }
  }

  return {
    observe(timestampMs, poseLandmarks, aspectRatio = 1) {
      if (!Number.isFinite(timestampMs) || timestampMs < latestTimestamp || timestampMs <= lastObservedAt) return result()

      advanceClock(timestampMs)
      lastObservedAt = timestampMs
      if (reading) Object.assign(reading, { available: false, failure: null, observed: null, threshold: null })
      const extended = armsExtended(poseLandmarks, aspectRatio, episodeActive ? config.hold : config.entry, reading)

      if (!extended) {
        candidateSince = null
        if (extended !== null && status === 'active') {
          exitSince ??= timestampMs
          if (timestampMs - exitSince < config.exitHoldMs) return result()
        }
        exitSince = null
        status = extended === null ? 'unknown' : 'inactive'
        return result()
      }

      exitSince = null
      lastExtendedAt = timestampMs
      if (status === 'active') return result()

      candidateSince ??= timestampMs
      const holdMs = episodeActive ? config.recoveryHoldMs : config.minimumHoldMs
      if (timestampMs - candidateSince < holdMs) {
        status = 'inactive'
        return result()
      }

      const events = episodeActive ? [] : [{ action: 'arms_extended', timestampMs }]
      episodeActive = true
      candidateSince = null
      status = 'active'
      return result(events)
    },

    expire(timestampMs) {
      if (Number.isFinite(timestampMs) && timestampMs >= latestTimestamp) advanceClock(timestampMs)
      return result()
    },
  }
}
