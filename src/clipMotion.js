export const CLIP_MOTION = Object.freeze({
  width: 48,
  height: 36,
  sampleIntervalMs: 250,
  maxSampleGapMs: 800,
  warmupMs: 500,
  pixelDelta: 18,
  brightnessJump: 22,
  sceneChangeArea: 0.60,
  entryArea: 0.045,
  exitArea: 0.025,
  entrySamples: 3,
  exitSamples: 2,
  qualifyingSamples: 2,
})

function luma(rgba) {
  const pixels = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < pixels.length; i += 1) {
    const offset = i * 4
    pixels[i] = (77 * rgba[offset] + 150 * rgba[offset + 1] + 29 * rgba[offset + 2]) >> 8
  }
  return pixels
}

function difference(previous, current, pixelDelta) {
  let offset = 0
  for (let i = 0; i < current.length; i += 1) offset += current[i] - previous[i]
  offset /= current.length

  let changed = 0
  for (let i = 0; i < current.length; i += 1) {
    if (Math.abs(current[i] - previous[i] - offset) >= pixelDelta) changed += 1
  }

  return { offset, area: changed / current.length }
}

export function createClipMotionDetector(options) {
  const settings = { ...CLIP_MOTION, ...options }
  let clip = null
  let previous = null
  let warmUntil = 0
  let starts = 0
  let quiet = 0
  let moving = false

  function resetEvidence() {
    starts = 0
    quiet = 0
    moving = false
    if (clip) clip.unconfirmedSamples = 0
  }

  function beginClip(startedAt) {
    clip = {
      startedAt,
      sampledAt: null,
      comparedSamples: 0,
      motionSamples: 0,
      unconfirmedSamples: 0,
      peakChangedArea: 0,
    }
  }

  function observe(pixels, at) {
    if (!clip || at < clip.startedAt || (clip.sampledAt !== null && at <= clip.sampledAt)) return
    const prior = previous
    const comparedInClip = clip.sampledAt !== null
    previous = { pixels, at }
    clip.sampledAt = at

    if (!prior || prior.pixels.length !== pixels.length || at <= prior.at || at - prior.at > settings.maxSampleGapMs) {
      resetEvidence()
      warmUntil = at + settings.warmupMs
      return
    }

    const { offset, area } = difference(prior.pixels, pixels, settings.pixelDelta)
    // Rebaseline on broad changes. A pan can still look like local movement.
    if (Math.abs(offset) >= settings.brightnessJump || area >= settings.sceneChangeArea) {
      resetEvidence()
      warmUntil = at + settings.warmupMs
      return
    }
    // A difference that spans a recorder restart is not evidence for either clip.
    if (!comparedInClip || at < warmUntil) return

    clip.comparedSamples += 1
    clip.peakChangedArea = Math.max(clip.peakChangedArea, area)
    if (area >= (moving ? settings.exitArea : settings.entryArea)) {
      quiet = 0
      if (moving) {
        clip.motionSamples += 1
      } else {
        starts += 1
        clip.unconfirmedSamples += 1
        if (starts >= settings.entrySamples) {
          moving = true
          clip.motionSamples += clip.unconfirmedSamples
          clip.unconfirmedSamples = 0
        }
      }
    } else {
      quiet += 1
      if (quiet >= settings.exitSamples) resetEvidence()
    }
  }

  function endClip(endedAt) {
    const captured = clip
    clip = null
    // The recorder calls this when capture stops, before waiting for final data.
    // If its wall clock moved backwards, do not use evidence beyond the boundary.
    const valid = captured && Number.isFinite(endedAt) && endedAt >= captured.startedAt
      && (captured.sampledAt === null || endedAt >= captured.sampledAt)
    const motionSamples = valid ? captured.motionSamples : 0
    return {
      qualifies: motionSamples >= settings.qualifyingSamples,
      motionSamples,
      comparedSamples: valid ? captured.comparedSamples : 0,
      peakChangedArea: valid ? captured.peakChangedArea : 0,
    }
  }

  return {
    beginClip,
    endClip,
    observe,
    reset() {
      clip = null
      previous = null
      warmUntil = 0
      resetEvidence()
    },
  }
}

export function createClipMotionSampler(video, {
  onError,
  settings,
  now = Date.now,
  timers = globalThis,
  createCanvas = () => document.createElement('canvas'),
} = {}) {
  const options = { ...CLIP_MOTION, ...settings }
  const detector = createClipMotionDetector(options)
  const canvas = createCanvas()
  canvas.width = options.width
  canvas.height = options.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Possible movement detection needs a working browser canvas.')

  let capture = null
  let lastVideoTime = null

  function clearCapture() {
    if (capture) timers.clearTimeout(capture.timer)
    capture = null
  }

  function stop() {
    clearCapture()
    detector.reset()
    lastVideoTime = null
  }

  function sample(current) {
    if (capture !== current) return
    try {
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight && video.currentTime !== lastVideoTime) {
        const capturedAt = now()
        lastVideoTime = video.currentTime
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        detector.observe(luma(context.getImageData(0, 0, canvas.width, canvas.height).data), capturedAt)
      }
    } catch (error) {
      stop()
      onError?.(error)
      return
    }

    current.timer = timers.setTimeout(() => sample(current), options.sampleIntervalMs)
  }

  return {
    beginClip(startedAt) {
      clearCapture()
      detector.beginClip(startedAt)
      capture = { timer: null }
      sample(capture)
    },
    endClip(endedAt) {
      clearCapture()
      return detector.endClip(endedAt)
    },
    stop,
  }
}
