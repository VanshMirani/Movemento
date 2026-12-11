import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecognition } from '../src/recognition.js'

const point = (x, y) => ({ x, y, visibility: 0.95 })

function pose({ left = 0, leftRaised = true, rightRaised = false } = {}) {
  const landmarks = new Array(33)
  landmarks[11] = point(0.4, 0.46)
  landmarks[12] = point(0.6, 0.46)
  landmarks[13] = point(0.36, 0.54)
  landmarks[14] = point(0.64, 0.54)
  landmarks[15] = point(0.32 + left, leftRaised ? 0.38 : 0.65)
  landmarks[16] = point(0.68, rightRaised ? 0.38 : 0.65)
  return landmarks
}

function feed(recognition, { start = 0, end, interval = 100, frame = () => pose(), aspect = 4 / 3 }) {
  const results = []
  for (let t = start; t <= end; t += interval) {
    results.push(recognition.observe(t, frame(t), aspect))
  }
  return {
    latest: results.at(-1),
    events: results.flatMap(({ events }) => events),
    announcements: results.flatMap(({ announcements }) => announcements),
  }
}

test('one sustained raised posture records and speaks once, with the same event identity', () => {
  let id = 0
  const detector = createRecognition((event) => ({ ...event, id: ++id }))
  const result = feed(detector, { end: 10000 })
  assert.equal(result.latest.postureStatus, 'left')
  assert.deepEqual(result.events.map(({ action, side }) => [action, side]), [['hands_raised', 'left']])
  assert.deepEqual(result.announcements.map(({ id }) => id), [1])
  assert.equal(result.announcements[0], result.events[0])
})

test('a wave and raised hand stay independently confirmed while only the wave speaks', () => {
  const result = feed(createRecognition(), {
    end: 4000,
    frame: (t) => pose({ left: 0.065 * Math.sin(2 * Math.PI * t / 640) }),
  })

  assert.deepEqual(result.events.map(({ action, side }) => [action, side]), [
    ['hands_raised', 'left'], ['wave', 'left'],
  ])
  assert.deepEqual(result.announcements.map(({ action }) => action), ['wave'])
  assert.equal(result.latest.postureStatus, 'left')
  assert.equal(result.latest.actionStatus, 'waving')
})

test('a near-horizontal extension takes precedence over the raised-hands thresholds', () => {
  const extended = pose()
  extended[13] = point(0.29, 0.445)
  extended[14] = point(0.71, 0.445)
  extended[15] = point(0.18, 0.422)
  extended[16] = point(0.82, 0.422)

  const result = feed(createRecognition(), { end: 1800, frame: () => extended, aspect: 1 })
  assert.equal(result.latest.postureStatus, 'arms_extended')
  assert.deepEqual(result.events.map(({ action }) => action), ['arms_extended'])
  assert.deepEqual(result.announcements.map(({ action }) => action), ['arms_extended'])
})

test('stale observations cancel a queued raised-hand announcement', () => {
  const detector = createRecognition()
  const confirmed = feed(detector, { end: 500 })
  assert.equal(confirmed.events.length, 1)
  assert.deepEqual(confirmed.announcements, [])
  assert.equal(detector.expire(850).postureStatus, 'unknown')
  assert.deepEqual(feed(detector, { start: 900, end: 1550 }).announcements, [])
})

test('a new camera session starts with fresh candidates and may emit the same posture again', () => {
  let id = 0
  const decorate = (event) => ({ ...event, id: ++id })
  const first = createRecognition(decorate)
  assert.equal(feed(first, { end: 1100 }).events[0].id, 1)

  const restarted = createRecognition(decorate)
  assert.deepEqual(feed(restarted, { start: 1200, end: 1600 }).events, [])
  const second = feed(restarted, { start: 1700, end: 2400 })
  assert.deepEqual(second.events.map(({ id, side }) => [id, side]), [[2, 'left']])
  assert.deepEqual(second.announcements.map(({ id }) => id), [2])
})

test('posture confirmation uses elapsed time across irregular samples and usable body scales', () => {
  const extended = pose()
  extended[13] = point(0.29, 0.46)
  extended[14] = point(0.71, 0.46)
  extended[15] = point(0.18, 0.46)
  extended[16] = point(0.82, 0.46)

  for (const [landmarks, expected] of [[pose(), 'hands_raised'], [extended, 'arms_extended']]) {
    for (const scale of [0.6, 1.2]) {
      const detector = createRecognition()
      const scaled = landmarks.map(({ x, y, visibility }) => ({
        x: 0.5 + (x - 0.5) * scale,
        y: 0.5 + (y - 0.5) * scale,
        visibility,
      }))
      const earlier = [0, 64, 193, 315, 466].flatMap((time) => detector.observe(time, scaled, 4 / 3).events)
      assert.deepEqual(earlier, [])
      assert.deepEqual(detector.observe(519, scaled, 4 / 3).events.map(({ action }) => action), [expected])
    }
  }
})

test('development snapshots explain single-arm visibility and report stale input and event routing', () => {
  const snapshots = []
  const detector = createRecognition(undefined, (entry) => snapshots.push(entry))
  const missing = pose()
  delete missing[16]

  for (let t = 0; t <= 900; t += 100) detector.observe(t, missing, 4 / 3)
  const first = snapshots[0]
  assert.equal(first.waving.evaluated, true)
  assert.equal(first.raisedHands.evaluated, true)
  assert.equal(first.sidewaysExtension.evaluated, true)
  assert.equal(first.raisedHands.left.available, true)
  assert.equal(first.raisedHands.right.available, false)
  assert.equal(first.raisedHands.right.reason, 'wrist-unavailable')
  assert.match(first.sidewaysExtension.failure, /Right wrist/)
  assert.ok(snapshots.some(({ history }) => history.some(({ side }) => side === 'left')))
  assert.ok(snapshots.some(({ narration }) => narration.some(({ side }) => side === 'left')))
  assert.ok(snapshots.length < 10, 'snapshots do not log every evaluated frame')
  detector.expire(1350)
  const stale = snapshots.at(-1)
  assert.equal(stale.raisedHands.evaluated, false)
  assert.equal(stale.raisedHands.left.reason, 'stale-sample')
  assert.equal(stale.presentation.postureStatus, 'unknown')
})
