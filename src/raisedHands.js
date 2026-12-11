import { raisedHandsConfig as config } from './postureConfig.js'

function visible(point) {
  return point && Number.isFinite(point.visibility) && point.visibility >= config.minimumVisibility
    && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
}

function shoulderWidth(left, right, aspectRatio) {
  if (!visible(left) || !visible(right) || !Number.isFinite(aspectRatio) || aspectRatio <= 0) return 0

  const horizontalSpan = left.x - right.x
  if (Math.abs(horizontalSpan) < config.minimumShoulderSpan) return 0

  // Express each x difference in the same image units as y.
  const width = Math.hypot(horizontalSpan * aspectRatio, left.y - right.y)
  return Number.isFinite(width) ? width : 0
}

function newArm() {
  return {
    available: false,
    observation: 'unknown',
    confirmed: 'unknown',
    since: -Infinity,
    announced: false,
    reason: 'awaiting-samples',
  }
}

function setObservation(arm, observation, timestampMs) {
  if (arm.observation === observation) return
  arm.observation = observation
  arm.since = timestampMs
  arm.confirmed = 'unknown'
}

function loseArm(arm, timestampMs, reason) {
  arm.available = false
  setObservation(arm, 'unknown', timestampMs)
  arm.reason = reason
  // Missing samples can invalidate posture, but cannot prove the arm lowered.
}

function observeArm(arm, wrist, shoulder, width, timestampMs) {
  if (!width) {
    loseArm(arm, timestampMs, 'shoulders-unavailable')
    return
  }
  if (!visible(wrist)) {
    loseArm(arm, timestampMs, 'wrist-unavailable')
    return
  }

  arm.available = true
  const height = (shoulder.y - wrist.y) / width
  const raisedHeight = arm.observation === 'raised' ? config.stayAboveShoulder : config.enterAboveShoulder
  let observation = 'unknown'
  if (height >= raisedHeight) observation = 'raised'
  else if (height <= -config.rearmBelowShoulder) observation = 'lowered'
  setObservation(arm, observation, timestampMs)

  if (observation === 'unknown') {
    arm.reason = 'within-height-band'
    return
  }

  const holdMs = observation === 'raised' ? config.confirmationMs : config.neutralRearmMs
  if (timestampMs - arm.since < holdMs) {
    arm.reason = 'waiting-for-hold'
    return
  }

  arm.confirmed = observation
  if (observation === 'lowered') arm.announced = false
  arm.reason = observation === 'raised' && arm.announced ? 'already-announced' : 'confirmed'
}

function poseStatus(left, right) {
  if (left.confirmed === 'raised') return right.confirmed === 'raised' ? 'both' : 'left'
  if (right.confirmed === 'raised') return 'right'
  if (left.observation === 'raised' || right.observation === 'raised') return 'candidate'
  return left.confirmed === 'lowered' && right.confirmed === 'lowered' ? 'neutral' : 'unknown'
}

function reportArm(arm) {
  return {
    available: arm.available,
    observation: arm.observation,
    candidate: arm.observation !== arm.confirmed ? arm.observation : null,
    confirmed: arm.confirmed,
    reason: arm.reason,
  }
}

export function createRaisedHandsDetector({ diagnostics = false } = {}) {
  const left = newArm()
  const right = newArm()
  let lastSampleAt = -Infinity
  let expiredAt = -Infinity
  let shouldersUsable = false

  function result(events = []) {
    const output = { status: poseStatus(left, right), events }
    if (diagnostics) output.debug = { shouldersUsable, left: reportArm(left), right: reportArm(right) }
    return output
  }

  function expireArms(timestampMs) {
    shouldersUsable = false
    loseArm(left, timestampMs, 'stale-sample')
    loseArm(right, timestampMs, 'stale-sample')
  }

  return {
    observe(timestampMs, poseLandmarks, aspectRatio = 1) {
      if (!Number.isFinite(timestampMs) || timestampMs <= lastSampleAt || timestampMs < expiredAt) return result()

      if (timestampMs - lastSampleAt > config.maximumSampleGapMs) expireArms(timestampMs)
      lastSampleAt = timestampMs

      // Raw Pose indices retain anatomical left and right regardless of display mirroring.
      const leftShoulder = poseLandmarks?.[11]
      const rightShoulder = poseLandmarks?.[12]
      const width = shoulderWidth(leftShoulder, rightShoulder, aspectRatio)
      shouldersUsable = Boolean(width)
      observeArm(left, poseLandmarks?.[15], leftShoulder, width, timestampMs)
      observeArm(right, poseLandmarks?.[16], rightShoulder, width, timestampMs)

      const status = poseStatus(left, right)
      if (status === 'both' && (!left.announced || !right.announced)) {
        left.announced = true
        right.announced = true
        left.reason = 'emitted'
        right.reason = 'emitted'
        return result([{ action: 'hands_raised', side: 'both', timestampMs }])
      }
      if (status !== 'left' && status !== 'right') return result()

      const [raised, opposite] = status === 'left' ? [left, right] : [right, left]
      if (raised.announced) return result()

      // If the other wrist began rising around the same time, wait for its
      // independent confirmation before reporting a single arm.
      if (opposite.observation === 'raised' && Math.abs(opposite.since - raised.since) <= config.coalesceMs) {
        raised.reason = 'awaiting-other-arm'
        return result()
      }

      raised.announced = true
      raised.reason = 'emitted'
      return result([{ action: 'hands_raised', side: status, timestampMs }])
    },

    expire(timestampMs) {
      if (Number.isFinite(timestampMs) && timestampMs > expiredAt
        && timestampMs - lastSampleAt > config.maximumSampleGapMs) {
        expiredAt = timestampMs
        expireArms(timestampMs)
      }
      return result()
    },
  }
}
