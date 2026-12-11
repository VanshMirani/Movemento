import assert from 'node:assert/strict'
import test from 'node:test'
import { createSidewaysExtensionDetector } from '../src/sidewaysExtension.js'

const straightLeft = { elbow: [-0.6, 0], wrist: [-1.2, 0] }
const straightRight = { elbow: [0.6, 0], wrist: [1.2, 0] }

function pose({
  aspect = 1,
  roll = 0,
  span = 0.18,
  left = straightLeft,
  right = straightRight,
} = {}) {
  const locations = {
    11: [-0.5, 0],
    12: [0.5, 0],
    13: [-0.5 + left.elbow[0], left.elbow[1]],
    14: [0.5 + right.elbow[0], right.elbow[1]],
    15: [-0.5 + left.wrist[0], left.wrist[1]],
    16: [0.5 + right.wrist[0], right.wrist[1]],
  }

  const landmarks = []
  for (const [index, [x, y]] of Object.entries(locations)) {
    const imageX = x * Math.cos(roll) - y * Math.sin(roll)
    const imageY = x * Math.sin(roll) + y * Math.cos(roll)
    landmarks[index] = { x: 0.5 + imageX * span, y: 0.5 + imageY * span * aspect, visibility: 1 }
  }
  return landmarks
}

function hold(detector, landmarks, start = 0, aspect = 1) {
  return Array.from({ length: 6 }, (_, i) => detector.observe(start + 100 * i, landmarks, aspect))
}

const armsExtendedEvent = (timestampMs) => [{ action: 'arms_extended', timestampMs }]

test('requires 500 ms of visible, extended arms and only emits on entry', () => {
  const detector = createSidewaysExtensionDetector()
  assert.deepEqual(detector.expire(0), { status: 'unknown', events: [] })
  const results = hold(detector, pose())
  assert.deepEqual(results.slice(0, 5), Array.from({ length: 5 }, () => ({ status: 'inactive', events: [] })))
  assert.deepEqual(results.at(-1), { status: 'active', events: armsExtendedEvent(500) })
  for (const timestamp of [500, 498, 550, 600]) {
    assert.deepEqual(detector.observe(timestamp, pose()), { status: 'active', events: [] })
  }
})

test('uses the local shoulder axis and compensates for landscape and portrait geometry', () => {
  for (const aspect of [16 / 9, 3 / 4]) {
    const detector = createSidewaysExtensionDetector()
    const landmarks = pose({ aspect, roll: Math.PI / 5 })
    assert.deepEqual(hold(detector, landmarks, 0, aspect).at(-1).events, armsExtendedEvent(500))

    const inside = pose({ aspect, right: { elbow: [0.6, 0.105], wrist: [1.2, 0.21] } })
    const outside = pose({ aspect, right: { elbow: [0.6, 0.16], wrist: [1.2, 0.32] } })
    assert.equal(hold(createSidewaysExtensionDetector(), inside, 0, aspect).at(-1).status, 'active')
    assert.equal(hold(createSidewaysExtensionDetector(), outside, 0, aspect).at(-1).status, 'inactive')
  }
})

test('rejects bent, crossed, diagonal, short, and one-sided arms', () => {
  const patterns = [
    { left: { elbow: [-0.52, 0.17], wrist: [-1.15, -0.2] } },
    { left: { elbow: [0.6, 0], wrist: [1.2, 0] } },
    { right: { elbow: [0.56, -0.17], wrist: [1.12, -0.34] } },
    { right: { elbow: [0.4, 0], wrist: [0.75, 0] } },
    { right: { elbow: [0, 0.6], wrist: [0, 1.2] } },
  ]
  for (const pattern of patterns) {
    const detector = createSidewaysExtensionDetector()
    const results = hold(detector, pose(pattern))
    assert.ok(results.every(({ status, events }) => status === 'inactive' && events.length === 0))
  }
})

test('reports unknown for a missing or unreliable shoulder, elbow, or wrist', () => {
  const detector = createSidewaysExtensionDetector()
  for (const [i, index] of [11, 12, 13, 14, 15, 16].entries()) {
    const landmarks = pose()
    if (i % 2 === 0) delete landmarks[index]
    else landmarks[index].visibility = 0.5
    assert.deepEqual(detector.observe(i * 100, landmarks), { status: 'unknown', events: [] })
  }
  const offFrame = pose()
  offFrame[16].x = 1.1
  assert.equal(detector.observe(600, offFrame).status, 'unknown')
  assert.equal(detector.observe(700, pose({ span: 0.001 })).status, 'unknown')
  const uncertain = pose()
  uncertain[13].presence = 0.25
  assert.equal(detector.observe(800, uncertain).status, 'unknown')
  assert.equal(detector.observe(900, pose(), 0).status, 'unknown')
})

test('does not count duplicate, late, or gapped samples as persistence', () => {
  const detector = createSidewaysExtensionDetector()
  for (const time of [0, 100, 200, 200, 199, 550, 650, 750, 850, 950]) {
    assert.deepEqual(detector.observe(time, pose()), { status: 'inactive', events: [] })
  }
  assert.deepEqual(detector.expire(1300), { status: 'unknown', events: [] })
  assert.deepEqual(detector.observe(1200, pose()), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, pose(), 1300).at(-1), { status: 'active', events: armsExtendedEvent(1800) })
})

test('uses looser exit thresholds and resumes a brief occlusion without repeating', () => {
  const detector = createSidewaysExtensionDetector()
  const nearEdge = pose({ right: { elbow: [0.56, 0.14], wrist: [1.12, 0.28] } })
  assert.equal(hold(createSidewaysExtensionDetector(), nearEdge).at(-1).status, 'inactive')
  hold(detector, pose())
  assert.deepEqual(detector.observe(600, nearEdge), { status: 'active', events: [] })
  assert.deepEqual(detector.observe(700, null), { status: 'unknown', events: [] })
  assert.deepEqual(detector.observe(850, nearEdge), { status: 'inactive', events: [] })
  assert.deepEqual(detector.observe(1050, nearEdge), { status: 'active', events: [] })
  assert.deepEqual(detector.expire(1400), { status: 'unknown', events: [] })
  assert.deepEqual(detector.observe(1450, pose()), { status: 'inactive', events: [] })
  assert.deepEqual(detector.observe(1650, pose()), { status: 'active', events: [] })
})

test('a sustained release or tracking loss permits a new episode', () => {
  const detector = createSidewaysExtensionDetector()
  assert.deepEqual(hold(detector, pose()).at(-1).events, armsExtendedEvent(500))
  const lowered = pose({ left: { elbow: [-0.1, 0.6], wrist: [-0.2, 1.2] } })
  hold(detector, lowered, 600)
  assert.equal(detector.observe(1200, lowered).status, 'inactive')
  assert.deepEqual(hold(detector, pose(), 1300).at(-1).events, armsExtendedEvent(1800))
  assert.equal(detector.expire(2500).status, 'unknown')
  assert.deepEqual(hold(detector, pose(), 2600).at(-1).events, armsExtendedEvent(3100))
})

test('accepts a longer straight sideways reach at a shallow shoulder-axis angle', () => {
  // Rounded geometry from a real Pose Lite observation of a straight sideways
  // arm. The old fixed deviations of 0.19/0.23 excluded this elbow and wrist.
  const right = { elbow: [0.91, 0.23], wrist: [1.77, 0.4] }
  const detector = createSidewaysExtensionDetector()
  const results = hold(detector, pose({ right }))
  assert.deepEqual(results.at(-1), { status: 'active', events: armsExtendedEvent(500) })
})

test('optional diagnostics expose the decisive gate and track candidate or confirmation', () => {
  const detector = createSidewaysExtensionDetector({ diagnostics: true })
  const missing = pose()
  delete missing[15]
  const unavailable = detector.observe(0, missing)
  assert.equal(unavailable.debug.available, false)
  assert.equal(unavailable.debug.failure, 'Left wrist landmark missing')

  const diagonal = pose({ right: { elbow: [0.6, 0.18], wrist: [1.2, 0.38] } })
  const sideways = detector.observe(100, diagonal)
  assert.equal(sideways.debug.available, true)
  assert.equal(sideways.debug.failure, 'Right wrist too far from the shoulder axis')
  assert.ok(sideways.debug.observed > sideways.debug.threshold)
  assert.equal(sideways.debug.candidate, false)
  const after = hold(detector, pose(), 200)
  assert.equal(after[1].debug.candidate, true)
  assert.equal(after[1].debug.candidateMs, 100)
  assert.equal(after[1].debug.confirmed, false)
  assert.equal(after[1].debug.failure, null)
  assert.equal(after.at(-1).debug.confirmed, true)
  assert.deepEqual(after.at(-1).events, armsExtendedEvent(700))
  assert.equal(detector.expire(1200).debug.failure, 'No recent pose sample')
})
