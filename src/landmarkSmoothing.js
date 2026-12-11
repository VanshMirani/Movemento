import { smoothingLimits, smoothingPresets } from './smoothingConfig.js'

function isOnFrame(point) {
  return point != null && Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
}

function isVisiblePosePoint(point) {
  return isOnFrame(point) && point.visibility >= smoothingLimits.poseVisibility
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function poseAnchor(points) {
  const left = points[11]
  const right = points[12]
  if (!isVisiblePosePoint(left) || !isVisiblePosePoint(right)) return null

  const width = distance(left, right)
  if (width < smoothingLimits.minPoseAnchorWidth) return null
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2, width }
}

function handAnchor(points, classifications) {
  const wrist = points[0]
  if (!isOnFrame(wrist)) return null

  const classification = classifications?.[0]
  const side = classification?.score >= smoothingLimits.handednessScore
    ? classification.categoryName?.toLowerCase()
    : null
  return {
    x: wrist.x,
    y: wrist.y,
    side: side === 'left' || side === 'right' ? side : null,
  }
}

function canContinuePose(previous, current) {
  if (!previous || !current) return false

  const widthRatio = Math.max(previous.width, current.width) / Math.min(previous.width, current.width)
  return widthRatio <= smoothingLimits.maxPoseWidthRatio
    && distance(previous, current) <= smoothingLimits.maxPoseAnchorDistance
}

function handMatchDistance(previous, current) {
  if (!previous || !current) return Infinity
  if (previous.side && current.side && previous.side !== current.side) return Infinity

  const separation = distance(previous, current)
  return separation <= smoothingLimits.maxHandWristDistance ? separation : Infinity
}

function uniqueNearest(distances) {
  let index = -1
  let minimum = Infinity
  let nextMinimum = Infinity
  for (const [candidate, separation] of distances.entries()) {
    if (separation < minimum) {
      index = candidate
      nextMinimum = minimum
      minimum = separation
    } else if (separation < nextMinimum) {
      nextMinimum = separation
    }
  }
  return nextMinimum - minimum >= smoothingLimits.handAssociationMargin ? index : -1
}

function matchHands(anchors, previous) {
  const distances = anchors.map((anchor) => previous.map((track) => handMatchDistance(track.anchor, anchor)))
  return distances.map((row, currentIndex) => {
    const previousIndex = uniqueNearest(row)
    if (previousIndex === -1) return undefined

    // Match only mutual, unambiguous nearest neighbors. An uncertain track starts fresh.
    const column = distances.map((entry) => entry[previousIndex])
    return uniqueNearest(column) === currentIndex ? previous[previousIndex] : undefined
  })
}

function alpha(cutoff, seconds) {
  const scaled = 2 * Math.PI * cutoff * seconds
  return scaled / (1 + scaled)
}

function advanceAxis(value, previous, seconds, preset) {
  if (!previous) return { raw: value, filtered: value, velocity: 0 }

  // One Euro filter. Use real inter-sample timing and increase cutoff during fast motion.
  const slope = (value - previous.raw) / seconds
  const velocity = previous.velocity + alpha(preset.derivativeCutoff, seconds) * (slope - previous.velocity)
  const cutoff = preset.minCutoff + preset.beta * Math.abs(velocity)
  const filtered = previous.filtered + alpha(cutoff, seconds) * (value - previous.filtered)
  return { raw: value, filtered, velocity }
}

function smoothGroup(points, previous, seconds, preset, isUsable) {
  const filters = points.map((point, index) => {
    if (!isUsable(point)) return null
    return {
      x: advanceAxis(point.x, previous?.filters[index]?.x, seconds, preset),
      y: advanceAxis(point.y, previous?.filters[index]?.y, seconds, preset),
    }
  })
  const display = points.map((point, index) => {
    const filter = filters[index]
    if (!filter) return point
    return { ...point, x: filter.x.filtered, y: filter.y.filtered }
  })
  return { filters, display }
}

export function createLandmarkSmoother() {
  const tracks = { pose: null, hand: null }

  function reset(kind) {
    if (!kind || kind === 'pose') tracks.pose = null
    if (!kind || kind === 'hand') tracks.hand = null
  }

  function update(kind, timestampMs, landmarks, mode, handedness) {
    if (kind !== 'pose' && kind !== 'hand') return landmarks

    const preset = smoothingPresets[mode]
    if (!preset || !Number.isFinite(timestampMs) || !landmarks?.length) {
      reset(kind)
      return landmarks
    }

    const prior = tracks[kind]
    if (prior?.mode === mode && timestampMs <= prior.timestampMs) return prior.display

    const gap = timestampMs - (prior?.timestampMs ?? timestampMs)
    const previous = prior?.mode === mode && gap <= smoothingLimits.maxGapMs ? prior.groups : []
    const anchors = kind === 'pose'
      ? landmarks.map(poseAnchor)
      : landmarks.map((points, index) => handAnchor(points, handedness?.[index]))
    const matched = kind === 'hand'
      ? matchHands(anchors, previous)
      : anchors.map((anchor, index) => canContinuePose(previous[index]?.anchor, anchor) ? previous[index] : undefined)

    const isUsable = kind === 'pose' ? isVisiblePosePoint : isOnFrame
    const groups = landmarks.map((points, index) => ({
      anchor: anchors[index],
      ...smoothGroup(points, matched[index], gap / 1000, preset, isUsable),
    }))
    const display = groups.map((group) => group.display)
    tracks[kind] = { mode, timestampMs, groups, display }
    return display
  }

  return { update, reset }
}
