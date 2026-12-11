import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIP_DURATION_MS, CLIP_MAX_BYTES } from '../src/clipLimits.js'
import { createClipRecorder } from '../src/clipRecorder.js'

function fakeClock() {
  let time = 0
  let nextId = 0
  const jobs = new Map()

  function add(callback, delay, repeat) {
    const id = nextId += 1
    jobs.set(id, { callback, at: time + delay, interval: repeat ? delay : 0 })
    return id
  }

  return {
    jobs,
    now: () => time,
    timers: {
      setTimeout: (callback, delay) => add(callback, delay, false),
      setInterval: (callback, delay) => add(callback, delay, true),
      clearTimeout: (id) => jobs.delete(id),
      clearInterval: (id) => jobs.delete(id),
    },
    advance(duration) {
      const target = time + duration
      while (jobs.size) {
        const next = [...jobs].sort(([, a], [, b]) => a.at - b.at)[0]
        const [id, job] = next
        if (job.at > target) break
        time = job.at
        if (job.interval) job.at += job.interval
        else jobs.delete(id)
        job.callback()
      }
      time = target
    },
  }
}

class Track extends EventTarget {
  readyState = 'live'
  stops = 0

  stop() {
    this.stops += 1
    this.readyState = 'ended'
  }

  disconnect() {
    this.readyState = 'ended'
    this.dispatchEvent(new Event('ended'))
  }
}

function harness() {
  const clock = fakeClock()
  const instances = []
  const revoked = []
  const created = []
  const video = new Track()
  const audio = new Track()
  const stream = { getVideoTracks: () => [video], getAudioTracks: () => [audio] }

  class Recorder {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8' }

    state = 'inactive'
    mimeType = 'video/webm;codecs=vp9'
    stops = 0

    constructor(input, options) {
      this.input = input
      this.options = options
      instances.push(this)
    }

    start(slice) {
      this.slice = slice
      this.state = 'recording'
    }

    stop() {
      this.stops += 1
      this.state = 'inactive'
    }

    data(contents = 'sample') {
      this.ondataavailable?.({ data: contents instanceof Blob ? contents : new Blob([contents]) })
    }

    complete() { this.onstop?.() }
  }

  class Stream {
    constructor(tracks) { this.tracks = tracks }
  }

  const urlApi = {
    createObjectURL(blob) {
      created.push(blob)
      return `blob:clip-${created.length}`
    },
    revokeObjectURL(url) { revoked.push(url) },
  }
  const options = { Recorder, Stream, urlApi, now: clock.now, timers: clock.timers }
  const app = createClipRecorder(options)

  function recordSample(ms = 700) {
    assert.equal(app.start(stream), true)
    const recorder = instances.at(-1)
    clock.advance(ms)
    app.stop()
    recorder.data()
    recorder.complete()
    return app.getSnapshot().clip
  }

  return { options, Recorder, app, clock, instances, revoked, created, video, audio, stream, recordSample }
}

test('video-only recording auto-stops at six seconds and keeps the actual MIME', async () => {
  const { app, clock, stream, instances, video, audio } = harness()
  assert.equal(app.start(stream), true)
  const [recorder] = instances
  assert.deepEqual(recorder.input.tracks, [video])
  assert.equal(recorder.options.mimeType, 'video/webm;codecs=vp8')
  assert.equal(app.getSnapshot().secondsRemaining, 6)

  clock.advance(2_000)
  assert.equal(app.getSnapshot().secondsRemaining, 4)
  recorder.data('first')
  clock.advance(CLIP_DURATION_MS - 2_000)
  assert.equal(app.getSnapshot().state, 'finalizing')
  assert.equal(recorder.stops, 1)
  recorder.data('last')
  recorder.complete()

  const { state, clip } = app.getSnapshot()
  assert.equal(state, 'ready')
  assert.equal(clip.mimeType, 'video/webm;codecs=vp9')
  assert.equal(clip.blob.type, clip.mimeType)
  assert.equal(clip.durationMs, 6_000)
  assert.equal(await clip.blob.text(), 'firstlast')
  assert.equal(video.stops, 0)
  assert.equal(audio.stops, 0)
  assert.equal(clock.jobs.size, 0)
})

test('Stop recording measures the capture until Stop, excluding delayed finalization', () => {
  const { app, clock, stream, instances, video } = harness()
  app.start(stream)
  clock.advance(1834)
  app.stop()
  app.stop()
  clock.advance(500)
  instances[0].data()
  instances[0].complete()
  assert.equal(instances[0].stops, 1)
  assert.equal(app.getSnapshot().clip.durationMs, 1834)
  assert.equal(video.readyState, 'live')
  assert.equal(clock.jobs.size, 0)
})

test('Record again and Delete revoke selected URLs while retaining at most one clip', () => {
  const { app, stream, instances, revoked, created, clock, recordSample } = harness()
  const first = recordSample()
  assert.equal(first.url, 'blob:clip-1')
  app.start(stream)
  assert.equal(app.getSnapshot().clip, null)
  assert.deepEqual(revoked, [first.url])
  clock.advance(900)
  app.stop()
  instances[1].data()
  instances[1].complete()
  const second = app.getSnapshot().clip
  assert.equal(created.length, 2)
  assert.equal(second.url, 'blob:clip-2')
  app.deleteClip()
  app.deleteClip()
  assert.equal(app.getSnapshot().state, 'idle')
  assert.equal(app.getSnapshot().clip, null)
  assert.deepEqual(revoked, [first.url, second.url])
})

test('camera interruption cancels recording and stale handlers cannot replace a newer clip', () => {
  const { app, clock, stream, instances, created, video } = harness()
  app.start(stream)
  const first = instances[0]
  const lateData = first.ondataavailable
  const lateStop = first.onstop
  const lateError = first.onerror
  clock.advance(400)
  video.disconnect()
  assert.equal(app.getSnapshot().state, 'idle')
  assert.match(app.getSnapshot().error, /camera stopped/i)
  assert.equal(clock.jobs.size, 0)
  assert.equal(first.ondataavailable, null)
  assert.equal(first.onstop, null)
  assert.equal(first.onerror, null)

  const newVideo = new Track()
  app.start({ getVideoTracks: () => [newVideo] })
  clock.advance(900)
  app.stop()
  instances[1].data('replacement')
  instances[1].complete()
  const second = app.getSnapshot().clip
  lateData({ data: new Blob(['old']) })
  lateStop()
  lateError()
  assert.equal(created.length, 1)
  assert.equal(app.getSnapshot().clip, second)
  assert.equal(app.getSnapshot().error, '')
  assert.equal(clock.jobs.size, 0)
  assert.equal(newVideo.stops, 0)
})

test('explicit cancellation while finalizing discards partial data and leaves camera tracks running', () => {
  const { app, clock, stream, instances, created, video } = harness()
  app.start(stream)
  clock.advance(400)
  instances[0].data()
  app.stop()
  const late = instances[0].onstop
  app.cancel('Canceled by camera control.')
  late()
  assert.equal(app.getSnapshot().clip, null)
  assert.equal(app.getSnapshot().state, 'idle')
  assert.equal(app.getSnapshot().error, 'Canceled by camera control.')
  assert.equal(created.length, 0)
  assert.equal(video.stops, 0)
  assert.equal(clock.jobs.size, 0)
})

test('empty, unknown-format and oversized clips fail before a playback URL is created', () => {
  const { app, clock, stream, instances, created, video } = harness()
  app.start(stream)
  clock.advance(800)
  app.stop()
  instances[0].complete()
  assert.match(app.getSnapshot().error, /empty/i)

  app.start(stream)
  clock.advance(750)
  app.stop()
  instances[1].mimeType = 'video/unknown'
  instances[1].data()
  instances[1].complete()
  assert.match(app.getSnapshot().error, /unsupported video format/i)

  app.start(stream)
  clock.advance(500)
  instances[2].data(new Blob([new Uint8Array(CLIP_MAX_BYTES)]))
  assert.equal(app.getSnapshot().state, 'recording')
  instances[2].data('extra')
  assert.match(app.getSnapshot().error, /10 MB/i)
  assert.equal(app.getSnapshot().state, 'idle')
  assert.equal(created.length, 0)
  assert.equal(video.stops, 0)
  assert.equal(clock.jobs.size, 0)
})

test('supports browser-selected MIME from an actual chunk if recorder MIME is empty', () => {
  const { app, clock, stream, instances } = harness()
  app.start(stream)
  clock.advance(800)
  app.stop()
  instances[0].mimeType = ''
  instances[0].data(new Blob(['mp4 recording'], { type: 'video/mp4' }))
  instances[0].complete()
  assert.equal(app.getSnapshot().clip.mimeType, 'video/mp4')
})

test('unsupported recording capabilities, encoder errors and finalization timeout recover locally', () => {
  const { app, Recorder, options, stream, instances, clock } = harness()
  const unavailable = createClipRecorder({ ...options, Recorder: undefined })
  assert.equal(unavailable.getSnapshot().supported, false)
  assert.equal(unavailable.start(stream), false)
  assert.match(unavailable.getSnapshot().error, /not support/i)

  const noFormat = createClipRecorder({
    ...options,
    Recorder: class extends Recorder { static isTypeSupported() { return false } },
  })
  assert.equal(noFormat.start(stream), false)
  assert.match(noFormat.getSnapshot().error, /WebM or MP4/)

  app.start(stream)
  instances[0].onerror()
  assert.match(app.getSnapshot().error, /recording failed/i)
  assert.equal(clock.jobs.size, 0)

  app.start(stream)
  clock.advance(800)
  app.stop()
  clock.advance(3_000)
  assert.equal(app.getSnapshot().state, 'idle')
  assert.match(app.getSnapshot().error, /could not finish/i)
  assert.equal(clock.jobs.size, 0)
})

test('failed replacement preserves the selected clip; release clears playback and can be reused', () => {
  const { app, Recorder, stream, recordSample, revoked, video } = harness()
  const first = recordSample()
  const original = Recorder.prototype.start
  Recorder.prototype.start = () => { throw new Error('encoder unavailable') }
  assert.equal(app.start(stream), false)
  assert.equal(app.getSnapshot().clip, first)
  assert.deepEqual(revoked, [])
  Recorder.prototype.start = original
  app.release()
  assert.deepEqual(revoked, [first.url])
  assert.equal(app.getSnapshot().clip, null)
  assert.equal(video.stops, 0)
  assert.equal(recordSample().url, 'blob:clip-2')
})
