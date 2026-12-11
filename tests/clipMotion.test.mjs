import assert from 'node:assert/strict'
import test from 'node:test'
import { CLIP_MOTION, createClipMotionDetector, createClipMotionSampler } from '../src/clipMotion.js'

const epoch = 1_800_000_000_000
const { width, height } = CLIP_MOTION

function frame({ x = -30, light = 0, noise = 0, pan = false } = {}) {
  return Uint8Array.from({ length: width * height }, (_, i) => {
    const column = i % width
    const row = Math.floor(i / width)
    const onPatch = row > 9 && row < 26 && column >= x && column < x + 12
    const stripe = (Math.floor(column / 4) + Number(pan)) % 2 ? 30 : 0
    return (onPatch ? 202 : 67 + stripe) + light + ((i * 5 + noise * 3) % 7 - 3) + (noise % 5)
  })
}

function run(frames) {
  const detector = createClipMotionDetector()
  detector.beginClip(epoch)
  frames.forEach((options, i) => detector.observe(frame(options), epoch + i * 250))
  return detector.endClip(epoch + frames.length * 250)
}

test('low-amplitude pixel noise and one localized jump do not qualify', () => {
  const noisy = run(Array.from({ length: 24 }, (_, i) => ({ noise: i })))
  assert.equal(noisy.qualifies, false)
  assert.equal(noisy.peakChangedArea, 0)
  assert.ok(noisy.comparedSamples >= 20)

  const single = run([{}, {}, {}, {}, { x: 10 }, { x: 10 }, { x: 10 }, { x: 10 }])
  assert.equal(single.qualifies, false)
  assert.ok(single.peakChangedArea > CLIP_MOTION.entryArea)
})

test('sustained movement qualifies with hysteresis after initial warm-up', () => {
  const movement = run([{}, {}, { x: 2 }, { x: 8 }, { x: 14 }, { x: 20 }, { x: 23 }, { x: 26 }])
  assert.equal(movement.qualifies, true)
  assert.ok(movement.motionSamples >= CLIP_MOTION.entrySamples + 2)
  assert.ok(movement.peakChangedArea > CLIP_MOTION.entryArea)

  const warmupOnly = run([{ x: 2 }, { x: 9 }, { x: 15 }, { x: 15 }, { x: 15 }])
  assert.equal(warmupOnly.qualifies, false)
})

test('uniform brightness changes and abrupt broad camera shifts rebaseline', () => {
  const lighting = run([{}, {}, {}, { light: 12 }, { light: 38 }, { light: 44 }, { light: 10 }, {}])
  assert.equal(lighting.qualifies, false)
  assert.equal(lighting.peakChangedArea, 0)

  const sceneChange = run([{}, {}, {}, { pan: true }, {}, { pan: true }, { pan: true }, { pan: true }])
  assert.equal(sceneChange.qualifies, false)
  assert.equal(sceneChange.motionSamples, 0)

  const resumesMotion = run([{}, {}, {}, { pan: true }, { pan: true }, { pan: true, x: 2 },
    { pan: true, x: 8 }, { pan: true, x: 14 }, { pan: true, x: 20 }])
  assert.equal(resumesMotion.qualifies, true)
})

test('restart comparisons and earlier evidence are never credited to the next clip', () => {
  const detector = createClipMotionDetector()
  detector.beginClip(epoch)
  const positions = [2, 2, 2, 2, 8, 14]
  positions.forEach((x, i) => detector.observe(frame({ x }), epoch + 250 * i))
  assert.equal(detector.endClip(epoch + 1_300).qualifies, false)

  detector.beginClip(epoch + 1_350)
  detector.observe(frame({ x: 20 }), epoch + 1_400)
  detector.observe(frame({ x: 26 }), epoch + 1_650)
  detector.observe(frame({ x: 32 }), epoch + 1_900)
  const second = detector.endClip(epoch + 1_950)
  assert.equal(second.qualifies, true)
  assert.equal(second.motionSamples, 2)
  assert.equal(second.comparedSamples, 2)

  detector.beginClip(epoch + 2_000)
  detector.observe(frame({ x: 4 }), epoch + 2_010)
  detector.observe(frame({ x: 4 }), epoch + 2_260)
  assert.deepEqual(detector.endClip(epoch + 2_400), {
    qualifies: false, motionSamples: 0, comparedSamples: 1, peakChangedArea: 0,
  })
})

test('gaps reset sustained evidence and out-of-capture samples are ignored', () => {
  const detector = createClipMotionDetector()
  detector.beginClip(epoch)
  const offsets = [0, 250, 500, 750, 1_750, 2_000, 2_250]
  offsets.forEach((ms, i) => detector.observe(frame({ x: i * 4 }), epoch + ms))
  assert.equal(detector.endClip(epoch + 2_500).qualifies, false)
  detector.beginClip(epoch + 3_000)
  detector.observe(frame({ x: 2 }), epoch + 2_510)
  detector.observe(frame({ x: 2 }), epoch + 3_500)
  assert.equal(detector.endClip(epoch + 3_499).comparedSamples, 0)
})

test('browser sampler reads only fresh raw video and ignores cleared callbacks', () => {
  const jobs = new Map()
  let nextId = 0
  const errors = []
  const reads = []
  const video = { currentTime: 0, readyState: 2, videoWidth: 640, videoHeight: 480 }
  const canvas = {
    getContext(kind, options) {
      assert.equal(kind, '2d')
      assert.deepEqual(options, { willReadFrequently: true })
      return {
        drawImage(source, left, top, w, h) {
          if (video.currentTime === 3) throw new Error('Frame unavailable')
          reads.push({ source, left, top, w, h })
        },
        getImageData() { return { data: new Uint8ClampedArray(width * height * 4) } },
      }
    },
  }
  const sampler = createClipMotionSampler(video, {
    createCanvas: () => canvas,
    now: () => epoch + video.currentTime * 1_000,
    timers: {
      setTimeout(callback, delay) {
        assert.equal(delay, CLIP_MOTION.sampleIntervalMs)
        jobs.set(++nextId, callback)
        return nextId
      },
      clearTimeout(id) { jobs.delete(id) },
    },
    onError: (error) => errors.push(error.message),
  })
  const tick = () => {
    const [id, callback] = jobs.entries().next().value
    jobs.delete(id)
    callback()
  }

  sampler.beginClip(epoch)
  assert.deepEqual(reads, [{ source: video, left: 0, top: 0, w: width, h: height }])
  tick()
  assert.equal(reads.length, 1)
  video.currentTime = 1
  tick()
  assert.equal(reads.length, 2)
  const lateTick = jobs.values().next().value
  sampler.endClip(epoch + 1_000)
  video.currentTime = 2
  sampler.beginClip(epoch + 2_000)
  lateTick()
  assert.equal(reads.length, 3)
  assert.equal(jobs.size, 1)
  video.currentTime = 3
  tick()
  assert.deepEqual(errors, ['Frame unavailable'])
  assert.equal(jobs.size, 0)
  sampler.stop()
})
