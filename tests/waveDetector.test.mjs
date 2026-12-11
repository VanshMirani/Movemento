import assert from 'node:assert/strict'
import test from 'node:test'
import { createWaveDetector } from '../src/waveDetector.js'

function pose({
  left = 0,
  right = null,
  translation = 0,
  lowerLeft = false,
  missing,
  scale = 1,
} = {}) {
  const landmarks = new Array(33)
  const point = (x, y) => ({
    x: 0.5 + (x - 0.5) * scale + translation,
    y: 0.5 + (y - 0.5) * scale,
    visibility: 0.95,
  })
  landmarks[11] = point(0.4, 0.46)
  landmarks[12] = point(0.6, 0.46)
  landmarks[13] = point(0.36, 0.54)
  landmarks[15] = point(0.32 + left, lowerLeft ? 0.56 : 0.38)
  if (right !== null) {
    landmarks[14] = point(0.64, 0.54)
    landmarks[16] = point(0.68 + right, 0.38)
  }
  if (missing !== undefined) delete landmarks[missing]
  return landmarks
}

function wave(t) {
  return 0.065 * Math.sin(2 * Math.PI * t / 640)
}

function feed(detector, { start = 0, stop = 2200, step = 100, frame, aspectRatio = 16 / 9 } = {}) {
  const observations = []
  for (let t = start; t <= stop; t += step) {
    observations.push(detector.observe(t, frame(t - start), aspectRatio))
  }
  return { observations, events: observations.flatMap(({ events }) => events) }
}

test('alternating movement confirms a wave once, even while the movement continues', () => {
  const detector = createWaveDetector()
  const { observations, events } = feed(detector, {
    stop: 4800,
    frame: (t) => pose({ left: wave(t) }),
  })

  assert.deepEqual(events.map(({ action, side }) => ({ action, side })), [{ action: 'wave', side: 'left' }])
  assert.ok(observations.some(({ status }) => status === 'candidate'))
  assert.equal(observations.at(-1).status, 'waving')
})

test('a stationary raised hand with landmark jitter never confirms a wave', () => {
  const detector = createWaveDetector()
  assert.deepEqual(feed(detector, {
    stop: 5000,
    frame: (t) => pose({ left: t % 200 === 0 ? -0.008 : 0.008 }),
  }).events, [])
})

test('a single hand raise, reach, and return never confirms a wave', () => {
  const detector = createWaveDetector()
  const { events } = feed(detector, {
    stop: 4000,
    frame: (t) => pose({
      lowerLeft: t < 400 || t >= 2800,
      left: t < 1100 ? Math.max(0, t - 600) * 0.00024 : Math.max(0, 0.12 - (t - 1100) * 0.00017),
    }),
  })
  assert.deepEqual(events, [])
})

test('translated shoulders and wrist do not register as a wave', () => {
  assert.deepEqual(feed(createWaveDetector(), {
    stop: 4000,
    frame: (t) => pose({ translation: 0.1 * Math.sin(2 * Math.PI * t / 670) }),
  }).events, [])
})

test('missing or low-visibility anchors invalidate motion history', () => {
  const detector = createWaveDetector()
  feed(detector, { stop: 500, frame: (t) => pose({ left: wave(t) }) })
  assert.deepEqual(detector.observe(600, pose({ missing: 12 })), { status: 'insufficient', events: [] })
  const hiddenWrist = pose()
  hiddenWrist[15].visibility = 0.1
  assert.deepEqual(detector.observe(700, hiddenWrist), { status: 'insufficient', events: [] })
  assert.deepEqual(feed(detector, {
    start: 800,
    stop: 1200,
    frame: (t) => pose({ left: wave(800 + t) }),
  }).events, [])
})

test('a substantial time gap clears old stroke evidence without inventing observations', () => {
  const detector = createWaveDetector()
  const early = feed(detector, { stop: 500, frame: (t) => pose({ left: wave(t) }) })
  assert.deepEqual(early.events, [])
  assert.deepEqual(detector.expire(900), { status: 'insufficient', events: [] })
  const partial = feed(detector, {
    start: 1500,
    stop: 1900,
    frame: (t) => pose({ left: wave(t) }),
  })
  assert.deepEqual(partial.events, [])
  assert.equal(feed(detector, {
    start: 2000,
    stop: 3300,
    frame: (t) => pose({ left: wave(t + 500) }),
  }).events.length, 1)
})

test('duplicate or older timestamps do not add sample evidence', () => {
  const detector = createWaveDetector()
  const events = []
  for (const [index, lateral] of [0, 0.12, -0.06, 0.12].entries()) {
    const timestamp = index * 180
    for (let duplicate = 0; duplicate < 10; duplicate += 1) {
      events.push(...detector.observe(timestamp, pose({ left: lateral })).events)
    }
    events.push(...detector.observe(timestamp - 1, pose({ left: -lateral })).events)
  }
  assert.deepEqual(events, [])
  assert.deepEqual(detector.expire(600).events, [])
})

test('different sampling intervals, camera aspect ratios, and pose scales yield one episode', () => {
  const timestamps = []
  for (const [step, ratio, scale] of [[60, 16 / 9, 1], [100, 1, 0.85], [145, 3 / 4, 1.3]]) {
    const { events } = feed(createWaveDetector(), {
      step,
      stop: 3500,
      aspectRatio: ratio,
      frame: (t) => pose({ left: wave(t), scale }),
    })
    assert.equal(events.length, 1)
    timestamps.push(events[0].timestampMs)
  }
  assert.ok(Math.max(...timestamps) - Math.min(...timestamps) <= 600)
})

test('lowering the arm or holding it still separates two deliberate waves', () => {
  for (const lowerLeft of [true, false]) {
    const detector = createWaveDetector()
    const first = feed(detector, { stop: 1800, frame: (t) => pose({ left: wave(t) }) })
    const breakBetween = feed(detector, {
      start: 1900,
      stop: 3200,
      frame: () => pose({ lowerLeft, left: wave(1800) }),
    })
    const second = feed(detector, {
      start: 3300,
      stop: 5200,
      frame: (t) => pose({ left: wave(t) }),
    })
    assert.equal(first.events.length, 1)
    assert.equal(breakBetween.events.length, 0)
    assert.equal(breakBetween.observations.at(-1).status, 'observing')
    assert.equal(second.events.length, 1)
  }
})

test('momentary anchor loss during a confirmed wave preserves the episode without fresh evidence', () => {
  const detector = createWaveDetector()
  const start = feed(detector, { stop: 1800, frame: (t) => pose({ left: wave(t) }) })
  assert.equal(start.events.length, 1)
  assert.deepEqual(detector.observe(1900, pose({ missing: 15 })), { status: 'insufficient', events: [] })
  assert.deepEqual(detector.observe(2000, pose({ missing: 15 })), { status: 'insufficient', events: [] })
  const resume = feed(detector, {
    start: 2100,
    stop: 4000,
    frame: (t) => pose({ left: wave(2100 + t) }),
  })
  assert.equal(resume.events.length, 0)
  assert.equal(resume.observations.at(-1).status, 'waving')
})

test('both arms use their own motion histories and anatomical indices', () => {
  const { events } = feed(createWaveDetector(), {
    frame: (t) => pose({ left: wave(t), right: wave(t + 80) }),
  })
  assert.deepEqual(events.map(({ side }) => side).sort(), ['left', 'right'])
})

test('two strokes and a separate reach after a long pause do not form a wave', () => {
  const lateralByTime = (t) => {
    if (t <= 200) return t * 0.00055
    if (t <= 400) return 0.11 - (t - 200) * 0.0008
    if (t <= 1300) return -0.05
    return Math.min(0.11, -0.05 + (t - 1300) * 0.0008)
  }
  const { events } = feed(createWaveDetector(), {
    stop: 2100,
    frame: (t) => pose({ left: lateralByTime(t) }),
  })
  assert.deepEqual(events, [])
})
