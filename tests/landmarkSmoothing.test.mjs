import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLandmarkSmoother } from '../src/landmarkSmoothing.js'

function point(x, y = 0.4, visibility = 1) {
  return Object.freeze({ x, y, z: 0.12, visibility })
}

function pose(wristX, offset = 0, visibility = 1) {
  const landmarks = Array.from({ length: 33 }, () => point(0.55 + offset))
  landmarks[11] = point(0.4 + offset, 0.55)
  landmarks[12] = point(0.6 + offset, 0.55)
  landmarks[15] = point(wristX, 0.25, visibility)
  return Object.freeze([Object.freeze(landmarks)])
}

function hand(wristX) {
  return Object.freeze([point(wristX), point(wristX + 0.01, 0.35)])
}

const wrist = (groups) => groups[0][15].x

test('display filtering damps wrist jitter without changing raw landmarks or metadata', () => {
  const smoother = createLandmarkSmoother()
  const jitter = Array.from({ length: 16 }, (_, i) => i % 2 ? 0.501 : 0.499)
  const totalError = (values) => values.reduce((sum, value) => sum + Math.abs(value - 0.5), 0)
  const filtered = jitter.map((x, i) => {
    const raw = pose(x)
    const display = smoother.update('pose', i * 83, raw, 'low')
    assert.equal(wrist(raw), x)
    assert.equal(display[0][15].z, raw[0][15].z)
    assert.equal(display[0][15].visibility, raw[0][15].visibility)
    return wrist(display)
  })
  assert.ok(totalError(filtered) < totalError(jitter) * 0.72)
})

test('fast motion raises the cutoff and elapsed time comes from distinct input samples', () => {
  function step(displacement, elapsed) {
    const smoother = createLandmarkSmoother()
    smoother.update('pose', 0, pose(0.5), 'low')
    return (wrist(smoother.update('pose', elapsed, pose(0.5 + displacement), 'low')) - 0.5) / displacement
  }
  assert.ok(step(0.22, 83) > step(0.005, 83))
  assert.ok(step(0.02, 150) > step(0.02, 45))
})

test('duplicates do not change filter state, while loss, gaps, mode changes, and explicit reset clear it', () => {
  const smoother = createLandmarkSmoother()
  const update = (time, raw, mode = 'low') => smoother.update('pose', time, raw, mode)
  update(0, pose(0.45))
  const prior = update(80, pose(0.48))
  assert.strictEqual(update(80, pose(0.62)), prior)
  assert.equal(wrist(update(480, pose(0.58))), 0.58)
  update(540, [])
  assert.equal(wrist(update(620, pose(0.42))), 0.42)
  assert.equal(wrist(update(700, pose(0.36), 'medium')), 0.36)
  smoother.reset()
  assert.equal(wrist(update(720, pose(0.55), 'medium')), 0.55)
})

test('a hidden joint and a sudden body reassociation restart the corresponding filters', () => {
  const smoother = createLandmarkSmoother()
  const update = (time, raw) => smoother.update('pose', time, raw, 'medium')
  update(0, pose(0.43))
  update(80, pose(0.45, 0, 0.15))
  assert.equal(wrist(update(160, pose(0.58))), 0.58)
  assert.equal(wrist(update(240, pose(0.71, 0.24))), 0.71)
})

test('hand association follows wrist geometry across detection-array reordering', () => {
  const smoother = createLandmarkSmoother()
  smoother.update('hand', 0, [hand(0.24), hand(0.73)], 'medium')
  const display = smoother.update('hand', 85, [hand(0.69), hand(0.29)], 'medium')
  assert.ok(display[0][0].x > 0.69 && display[0][0].x < 0.73)
  assert.ok(display[1][0].x > 0.24 && display[1][0].x < 0.29)
})

test('ambiguous and conflicting hand matches start fresh', () => {
  const smoother = createLandmarkSmoother()
  smoother.update('hand', 0, [hand(0.35), hand(0.47)], 'medium')
  const ambiguous = smoother.update('hand', 85, [hand(0.409)], 'medium')
  assert.equal(ambiguous[0][0].x, 0.409)

  const side = (categoryName) => [[{ categoryName, score: 0.95 }]]
  smoother.reset('hand')
  smoother.update('hand', 0, [hand(0.35)], 'medium', side('Left'))
  const conflicting = smoother.update('hand', 85, [hand(0.39)], 'medium', side('Right'))
  assert.equal(conflicting[0][0].x, 0.39)
})

test('Off and face pass through the original model samples', () => {
  const smoother = createLandmarkSmoother()
  const original = pose(0.43)
  assert.strictEqual(smoother.update('pose', 0, original, 'off'), original)
  assert.strictEqual(smoother.update('face', 0, original, 'medium'), original)
})
