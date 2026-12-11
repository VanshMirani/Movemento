import assert from 'node:assert/strict'
import test from 'node:test'
import { createRaisedHandsDetector } from '../src/raisedHands.js'

const point = (x, y, visibility = 0.9) => ({ x, y, z: 0, visibility })

function pose(leftOffset = -0.15, rightOffset = -0.15) {
  const landmarks = []
  landmarks[11] = point(0.61, 0.51)
  landmarks[12] = point(0.36, 0.49)
  landmarks[15] = point(0.68, 0.51 - leftOffset)
  landmarks[16] = point(0.31, 0.49 - rightOffset)
  return landmarks
}

function occlude(landmarks, index, absent = false) {
  const next = landmarks.slice()
  next[index] = absent ? undefined : { ...next[index], visibility: 0.2 }
  return next
}

const positions = {
  neutral: pose(),
  left: pose(0.16),
  right: pose(-0.15, 0.16),
  both: pose(0.16, 0.18),
}

function hold(detector, start, end, landmarks, aspectRatio = 4 / 3) {
  const events = []
  let status
  for (let t = start; t <= end; t += 100) {
    const observation = detector.observe(t, landmarks, aspectRatio)
    status = observation.status
    events.push(...observation.events)
  }
  return { status, events }
}

const event = (side, timestampMs) => ({ action: 'hands_raised', side, timestampMs })

test('left, right and both use anatomical wrist indices and require 500 ms of fresh observations', () => {
  for (const side of ['left', 'right', 'both']) {
    const detector = createRaisedHandsDetector()
    assert.deepEqual(hold(detector, 0, 400, positions[side]), { status: 'candidate', events: [] })
    assert.deepEqual(detector.observe(500, positions[side], 4 / 3), { status: side, events: [event(side, 500)] })
    assert.deepEqual(hold(detector, 600, 1400, positions[side]), { status: side, events: [] })
  }
})

test('each single arm is recognized with the opposite wrist hidden or absent', () => {
  for (const [side, opposite] of [['left', 16], ['right', 15]]) {
    for (const absent of [true, false]) {
      const detector = createRaisedHandsDetector()
      assert.deepEqual(hold(detector, 0, 500, occlude(positions[side], opposite, absent)), {
        status: side, events: [event(side, 500)],
      })
    }
  }
})

test('a hidden opposite wrist does not count as lowered or let one known down arm establish neutral', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 800, occlude(positions.neutral, 16, true)), {
    status: 'unknown', events: [],
  })
  assert.deepEqual(hold(detector, 900, 1200, positions.neutral), { status: 'neutral', events: [] })
})

test('almost simultaneous raises coalesce into both, including a 500 ms stagger', () => {
  for (const stagger of [100, 300, 500]) {
    const detector = createRaisedHandsDetector()
    assert.deepEqual(hold(detector, 0, stagger - 100, positions.left).events, [])
    assert.deepEqual(hold(detector, stagger, stagger + 400, positions.both).events, [])
    assert.deepEqual(detector.observe(stagger + 500, positions.both, 4 / 3), {
      status: 'both', events: [event('both', stagger + 500)],
    })
  }
})

test('a coalesced single confirms when the other rising wrist drops before establishing both', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 300, positions.left).events, [])
  assert.deepEqual(hold(detector, 400, 500, positions.both), { status: 'left', events: [] })
  assert.deepEqual(detector.observe(600, occlude(positions.left, 16), 4 / 3), {
    status: 'left', events: [event('left', 600)],
  })
})

test('a later legitimate both upgrade emits once and neither downshift logs just from occlusion', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 600, positions.left).events, [event('left', 500)])
  assert.deepEqual(hold(detector, 700, 1200, positions.both).events, [event('both', 1200)])
  assert.deepEqual(hold(detector, 1300, 1800, occlude(positions.both, 15)), { status: 'right', events: [] })
  assert.deepEqual(hold(detector, 1900, 2400, positions.both), { status: 'both', events: [] })
  assert.deepEqual(hold(detector, 2500, 3000, occlude(positions.both, 16)), { status: 'left', events: [] })
})

test('a persistently lowered wrist re-arms independently while the opposite wrist remains absent', () => {
  for (const [side, opposite] of [['left', 16], ['right', 15]]) {
    const detector = createRaisedHandsDetector()
    const raised = occlude(positions[side], opposite, true)
    const lowered = occlude(positions.neutral, opposite, true)
    assert.deepEqual(hold(detector, 0, 500, raised).events, [event(side, 500)])
    assert.deepEqual(hold(detector, 600, 800, lowered), { status: 'unknown', events: [] })
    assert.deepEqual(hold(detector, 900, 1400, raised), { status: side, events: [] })
    assert.deepEqual(hold(detector, 1500, 1800, lowered), { status: 'unknown', events: [] })
    assert.deepEqual(hold(detector, 1900, 2400, raised), { status: side, events: [event(side, 2400)] })
  }
})

test('lowering and raising one wrist after Both can begin a legitimate new event for that wrist', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 500, positions.both).events, [event('both', 500)])
  assert.deepEqual(hold(detector, 600, 900, occlude(positions.neutral, 16, true)), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 1000, 1500, occlude(positions.left, 16, true)), {
    status: 'left', events: [event('left', 1500)],
  })
})

test('hysteresis rejects marginal height jitter and an ambiguous shoulder-height band cannot re-arm', () => {
  const detector = createRaisedHandsDetector()
  const heldNearShoulder = pose(0.030)
  const uncertain = pose(0.007)
  assert.deepEqual(hold(detector, 0, 600, heldNearShoulder), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 700, 1200, positions.left).events, [event('left', 1200)])
  assert.deepEqual(hold(detector, 1300, 1800, heldNearShoulder), { status: 'left', events: [] })
  assert.deepEqual(hold(detector, 1900, 2800, uncertain), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 2900, 3400, positions.left), { status: 'left', events: [] })
})

test('loss of either shoulder or the corresponding wrist clears that arm’s pending hold', () => {
  for (const missing of [11, 12, 15]) {
    const detector = createRaisedHandsDetector()
    assert.deepEqual(hold(detector, 0, 400, positions.left).events, [])
    assert.deepEqual(hold(detector, 500, 600, occlude(positions.left, missing)), { status: 'unknown', events: [] })
    assert.deepEqual(hold(detector, 700, 1100, positions.left).events, [])
    assert.deepEqual(detector.observe(1200, positions.left, 4 / 3).events, [event('left', 1200)])
  }
})

test('rejects too narrow or off-screen shoulders and malformed image aspect ratios', () => {
  const detector = createRaisedHandsDetector()
  const narrow = positions.both.map((point, index) => index === 12 ? { ...point, x: 0.59 } : point)
  assert.deepEqual(hold(detector, 0, 600, narrow), { status: 'unknown', events: [] })
  const offscreen = positions.both.map((point, index) => index === 12 ? { ...point, x: -0.1 } : point)
  assert.deepEqual(detector.observe(700, offscreen), { status: 'unknown', events: [] })
  assert.deepEqual(detector.observe(800, positions.both, 0), { status: 'unknown', events: [] })
})

test('brief and long loss of visibility require revalidation and cannot repeat a confirmed raise', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 500, positions.both).events, [event('both', 500)])
  assert.deepEqual(detector.observe(600, undefined), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 700, 1100, positions.both), { status: 'candidate', events: [] })
  assert.deepEqual(detector.observe(1200, positions.both, 4 / 3), { status: 'both', events: [] })
  assert.deepEqual(hold(detector, 1300, 8000, undefined), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 8100, 8600, positions.both), { status: 'both', events: [] })
  assert.deepEqual(detector.expire(9000), { status: 'unknown', events: [] })
  assert.deepEqual(detector.expire(20000), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 20100, 20600, positions.both), { status: 'both', events: [] })
})

test('duplicates, stale frames and substantial input gaps do not advance the pending hold', () => {
  const detector = createRaisedHandsDetector()
  assert.deepEqual(hold(detector, 0, 400, positions.left).events, [])
  assert.deepEqual(detector.observe(400, positions.both), { status: 'candidate', events: [] })
  assert.deepEqual(detector.observe(399, positions.right), { status: 'candidate', events: [] })
  assert.deepEqual(detector.observe(NaN, positions.both), { status: 'candidate', events: [] })
  assert.deepEqual(detector.expire(750), { status: 'unknown', events: [] })
  assert.deepEqual(detector.observe(720, positions.left), { status: 'unknown', events: [] })
  assert.deepEqual(hold(detector, 800, 1200, positions.left).events, [])
  assert.deepEqual(detector.observe(1300, positions.left, 4 / 3).events, [event('left', 1300)])
})

test('diagnostics expose actual observations, candidates, reasons and availability only when enabled', () => {
  const detector = createRaisedHandsDetector({ diagnostics: true })
  const leftWithUnknownRight = occlude(positions.left, 16)
  const first = detector.observe(0, leftWithUnknownRight)
  assert.equal(first.status, 'candidate')
  assert.deepEqual(first.debug, {
    shouldersUsable: true,
    left: { available: true, observation: 'raised', candidate: 'raised', confirmed: 'unknown', reason: 'waiting-for-hold' },
    right: { available: false, observation: 'unknown', candidate: null, confirmed: 'unknown', reason: 'wrist-unavailable' },
  })
  hold(detector, 100, 400, leftWithUnknownRight)
  const confirmed = detector.observe(500, leftWithUnknownRight)
  assert.deepEqual(confirmed.events, [event('left', 500)])
  assert.equal(confirmed.debug.left.reason, 'emitted')
  assert.equal(confirmed.debug.left.confirmed, 'raised')
  assert.equal(detector.expire(900).debug.left.reason, 'stale-sample')
  assert.equal(Object.hasOwn(createRaisedHandsDetector().observe(0, leftWithUnknownRight), 'debug'), false)
})
