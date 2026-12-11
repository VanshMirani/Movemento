import assert from 'node:assert/strict'
import test from 'node:test'

import { AUTO_DESCRIBE } from '../src/autoDescribeConfig.js'
import { createAutoDescribe } from '../src/autoDescribe.js'
import { createClipRecorder } from '../src/clipRecorder.js'

function fakeClock() {
  let time = 0
  let sequence = 0
  const jobs = new Map()
  const add = (callback, delay, interval = 0) => {
    jobs.set(++sequence, { callback, at: time + delay, interval })
    return sequence
  }
  return {
    now: () => time,
    jobs,
    timers: {
      setTimeout: (callback, delay) => add(callback, delay),
      setInterval: (callback, delay) => add(callback, delay, delay),
      clearTimeout: (id) => jobs.delete(id),
      clearInterval: (id) => jobs.delete(id),
    },
    advance(delay) {
      const target = time + delay
      while (jobs.size) {
        const [id, next] = [...jobs].sort(([, a], [, b]) => a.at - b.at)[0]
        if (next.at > target) break
        time = next.at
        if (next.interval) next.at += next.interval
        else jobs.delete(id)
        next.callback()
      }
      time = target
    },
  }
}

const description = { summary: 'A hand picks up a cup.', observations: ['The cup is lifted.'], uncertainty: [] }
const settle = () => Promise.resolve()
const epoch = 1_700_000_000_000

function harness({ settings, preflight, motion = () => false, sampleOnStart } = {}) {
  const clock = fakeClock()
  const instances = []
  const posts = []
  const spoken = []
  const stopped = []
  const revoked = []
  const samplers = []
  const video = {}
  let motionClipIndex = 0
  let urlsCreated = 0

  const track = new EventTarget()
  track.readyState = 'live'
  track.stop = () => { track.readyState = 'ended' }
  const stream = { getVideoTracks: () => [track] }

  class Recorder {
    static isTypeSupported(type) { return type === 'video/webm;codecs=vp8' }

    constructor(input) {
      this.tracks = input.tracks
      this.state = 'inactive'
      this.mimeType = 'video/webm;codecs=vp8'
      instances.push(this)
    }

    start() {
      this.startedAt = clock.now()
      this.state = 'recording'
    }

    stop() { this.state = 'inactive' }
    data(value) { this.ondataavailable?.({ data: new Blob([value]) }) }
    complete() { this.onstop?.() }
  }

  class Stream {
    constructor(tracks) { this.tracks = tracks }
  }

  const recorder = createClipRecorder({
    Recorder, Stream, now: clock.now, wallNow: () => epoch + clock.now(), timers: clock.timers,
    urlApi: {
      createObjectURL: () => `blob:selected-${++urlsCreated}`,
      revokeObjectURL: (url) => revoked.push(url),
    },
  })

  const auto = createAutoDescribe({
    recorder, now: clock.now, timers: clock.timers, settings,
    analyze(clip, options) {
      if (preflight) return Promise.reject(new Error(preflight))
      options.onSubmit()
      return new Promise((resolve, reject) => posts.push({ clip, ...options, resolve, reject, submittedAt: clock.now() }))
    },
    createMotionSampler(input, { onError }) {
      assert.equal(input, video)
      const intervals = []
      let startedAt = null
      let stops = 0
      const sampler = {
        intervals,
        fail: onError,
        get stops() { return stops },
        get recording() { return startedAt !== null },
        beginClip(time) {
          assert.equal(startedAt, null)
          startedAt = time
          sampleOnStart?.(onError)
        },
        endClip(endedAt) {
          assert.notEqual(startedAt, null)
          const summary = { qualifies: motion(motionClipIndex++), samples: 12 }
          intervals.push({ startedAt, endedAt, summary })
          startedAt = null
          return summary
        },
        stop() {
          startedAt = null
          stops += 1
        },
      }
      samplers.push(sampler)
      return sampler
    },
    onResult: (entry) => spoken.push(entry),
    onStop: (id) => stopped.push(id),
  })

  return { auto, track, stream, recorder, clock, instances, posts, spoken, stopped, revoked, samplers, video, countUrls: () => urlsCreated }
}

function completeClip({ instances, clock }, header = 'start', tail = 'end') {
  const native = instances.at(-1)
  native.data(header)
  clock.advance(AUTO_DESCRIBE.durationMs)
  native.data(tail)
  native.complete()
  return native
}

test('one session owns one recorder and submits only its complete clip', async () => {
  const h = harness()
  const { auto, clock, stream, recorder, instances, posts, track } = h
  assert.equal(auto.getSnapshot().status, 'off')
  assert.equal(auto.start(stream), true)
  assert.equal(auto.start(stream), false)
  assert.equal(recorder.start(stream), false)
  assert.equal(instances.length, 1)
  assert.deepEqual(instances[0].tracks, [track])
  assert.equal(auto.getSnapshot().status, 'recording')
  assert.equal(auto.getSnapshot().capture.startedAt, epoch)

  instances[0].data('first')
  clock.advance(AUTO_DESCRIBE.durationMs)
  assert.equal(auto.getSnapshot().status, 'finalizing')
  assert.equal(posts.length, 0)
  assert.equal(auto.getSnapshot().submitted, 0)
  instances[0].data('last')
  instances[0].complete()

  assert.equal(auto.getSnapshot().status, 'analyzing')
  assert.equal(auto.getSnapshot().submitted, 1)
  assert.equal(posts.length, 1)
  assert.equal(await posts[0].clip.blob.text(), 'firstlast')
  assert.equal(posts[0].clip.mimeType, 'video/webm;codecs=vp8')
  assert.equal(posts[0].clip.durationMs, 6000)
  assert.equal(posts[0].clip.endedAt, epoch + 6000)
  assert.equal(Object.hasOwn(posts[0].clip, 'url'), false)
  assert.equal(h.countUrls(), 0)
  assert.equal(track.readyState, 'live')
  auto.stop()
})

test('slow analysis delays the next start without catch-up and spacing is monotonic', async () => {
  const h = harness()
  const { auto, clock, stream, instances, posts } = h
  auto.start(stream)
  completeClip(h)
  clock.advance(39_000)
  assert.equal(instances.length, 1)
  assert.equal(auto.getSnapshot().status, 'analyzing')
  posts[0].resolve(description)
  await settle()
  assert.equal(auto.getSnapshot().status, 'waiting')
  assert.equal(auto.getSnapshot().secondsRemaining, 0)
  clock.advance(0)
  assert.deepEqual(instances.map((native) => native.startedAt), [0, 45_000])
  completeClip(h)
  posts[1].resolve(description)
  await settle()
  assert.equal(auto.getSnapshot().secondsRemaining, 14)
  clock.advance(13_999)
  assert.equal(instances.length, 2)
  clock.advance(1)
  assert.deepEqual(instances.map((native) => native.startedAt), [0, 45_000, 65_000])
  auto.stop()
  assert.equal(clock.jobs.size, 0)
})

test('Stop during recording and finalizing discards exactly that capture without an upload', () => {
  for (const finalizing of [false, true]) {
    const h = harness()
    const { auto, clock, stream, instances, posts, stopped, track } = h
    auto.start(stream)
    const old = instances[0]
    const lateStop = old.onstop
    const lateData = old.ondataavailable
    clock.advance(finalizing ? AUTO_DESCRIBE.durationMs : 2_000)
    auto.stop()
    lateData({ data: new Blob(['discarded']) })
    lateStop()
    clock.advance(100_000)
    assert.equal(posts.length, 0)
    assert.equal(instances.length, 1)
    assert.equal(auto.getSnapshot().active, false)
    assert.deepEqual(stopped, [1])
    assert.equal(track.readyState, 'live')
    assert.equal(clock.jobs.size, 0)
  }
})

test('aborted and late analysis cannot change a restarted session', async () => {
  const h = harness()
  const { auto, clock, stream, instances, posts, spoken, stopped } = h
  auto.start(stream)
  completeClip(h)
  const old = posts[0]

  auto.stop('Page hidden.')
  assert.equal(old.signal.aborted, true)
  assert.match(auto.getSnapshot().reason, /hidden/)
  assert.equal(auto.start(stream), true)
  assert.equal(auto.getSnapshot().submitted, 0)
  assert.throws(() => old.onSubmit(), { name: 'AbortError' })
  old.resolve({ ...description, summary: 'old result' })
  await settle()
  assert.equal(spoken.length, 0)
  assert.equal(auto.getSnapshot().history.length, 0)
  assert.equal(auto.getSnapshot().status, 'recording')
  assert.equal(auto.getSnapshot().sessionId, 2)

  completeClip(h)
  posts[1].resolve(description)
  await settle()
  const [entry] = auto.getSnapshot().history
  assert.deepEqual([entry.id, entry.sessionId], [2, 2])
  assert.equal(entry.description, description)
  assert.equal(auto.getSnapshot().submitted, 1)
  auto.stop()
  assert.equal(instances.length, 2)
  assert.deepEqual(stopped, [1, 2])
  assert.equal(clock.jobs.size, 0)
})

test('five sent clips end the session and independently finalize the second and third clips', async () => {
  const h = harness()
  const { auto, clock, stream, posts, stopped, spoken, instances } = h
  auto.start(stream)
  for (let i = 0; i < AUTO_DESCRIBE.maxSubmissions; i += 1) {
    completeClip(h, `header-${i}`, `final-${i}`)
    assert.equal(auto.getSnapshot().submitted, i + 1)
    posts[i].resolve(description)
    await settle()
    clock.advance(AUTO_DESCRIBE.intervalMs - AUTO_DESCRIBE.durationMs)
  }

  assert.equal(await posts[1].clip.blob.text(), 'header-1final-1')
  assert.equal(await posts[2].clip.blob.text(), 'header-2final-2')
  assert.equal(instances.length, 5)
  assert.equal(spoken.length, 5)
  assert.deepEqual(stopped, [], 'the completed session may finish speaking its last result')
  assert.equal(auto.getSnapshot().status, 'off')
  assert.equal(auto.getSnapshot().submitted, 5)
  assert.match(auto.getSnapshot().reason, /limit reached/i)
  assert.equal(auto.getSnapshot().history.length, 5)
  assert.ok(auto.getSnapshot().history.every((entry) => !Object.hasOwn(entry, 'blob')))
  assert.equal(clock.jobs.size, 0)
})

test('failure counts a sent POST, stops the loop, and requires restart', async () => {
  const h = harness()
  const { auto, clock, stream, posts, stopped, instances } = h
  auto.start(stream)
  completeClip(h)
  posts[0].reject(new Error('The clip analysis took too long.'))
  await settle()
  clock.advance(100_000)
  assert.equal(auto.getSnapshot().status, 'off')
  assert.equal(auto.getSnapshot().submitted, 1)
  assert.match(auto.getSnapshot().reason, /took too long/)
  assert.equal(instances.length, 1)
  assert.deepEqual(stopped, [1])

  assert.equal(auto.start(stream), true)
  assert.equal(auto.getSnapshot().submitted, 0)
  auto.stop()
})

test('failed preflight makes no submission and unexpected camera loss cancels recording', async () => {
  const h = harness({ preflight: 'The clip analysis server is unavailable.' })
  h.auto.start(h.stream)
  completeClip(h)
  await settle()
  assert.equal(h.auto.getSnapshot().submitted, 0)
  assert.match(h.auto.getSnapshot().reason, /server is unavailable/)
  assert.equal(h.auto.getSnapshot().active, false)

  h.auto.start(h.stream)
  h.track.readyState = 'ended'
  h.track.dispatchEvent(new Event('ended'))
  assert.match(h.auto.getSnapshot().reason, /camera stopped/i)
  assert.equal(h.auto.getSnapshot().active, false)
  assert.equal(h.posts.length, 0)
  assert.equal(h.clock.jobs.size, 0)
})

test('the existing manual clip survives automatic capture and history stays bounded across sessions', async () => {
  const h = harness({ settings: { maxSubmissions: 1, historyLimit: 2 } })
  const { auto, recorder, clock, stream, instances, posts } = h
  recorder.start(stream)
  assert.equal(auto.start(stream), false)
  clock.advance(500)
  recorder.stop()
  instances[0].data('manual')
  instances[0].complete()
  const manual = recorder.getSnapshot().clip

  for (let i = 0; i < 3; i += 1) {
    assert.equal(auto.start(stream), true)
    assert.equal(recorder.getSnapshot().clip, manual)
    recorder.stop()
    assert.equal(instances.at(-1).state, 'recording', 'manual Stop cannot stop an automatic capture')
    completeClip(h)
    posts[i].resolve(description)
    await settle()
  }
  assert.equal(recorder.getSnapshot().clip, manual)
  assert.deepEqual(h.revoked, [])
  assert.equal(h.countUrls(), 1)
  assert.deepEqual(auto.getSnapshot().history.map(({ sessionId }) => sessionId), [3, 2])
})

test('movement captures consecutive complete clips and samples only between capture timestamps', async () => {
  const h = harness({ motion: (index) => index === 1 })
  const { auto, stream, clock, instances, video, samplers, posts } = h
  assert.equal(auto.start(stream, { mode: 'movement', video }), true)
  assert.equal(auto.getSnapshot().status, 'buffering')
  assert.equal(auto.start(stream, { mode: 'timed' }), false)

  const first = instances[0]
  first.data('quiet start')
  clock.advance(6000)
  assert.deepEqual(samplers[0].intervals, [
    { startedAt: epoch, endedAt: epoch + 6000, summary: { qualifies: false, samples: 12 } },
  ])
  assert.equal(instances.length, 1, 'the next recorder waits for final data')
  assert.equal(samplers[0].recording, false)
  clock.advance(500)
  first.data('quiet end')
  first.complete()

  assert.equal(posts.length, 0, 'the stationary clip stays local')
  assert.equal(auto.getSnapshot().bufferedClips, 1)
  assert.equal(instances[1].startedAt, 6500)
  completeClip(h, 'move start', 'move end')

  assert.equal(instances[2].startedAt, 12_500, 'capture continues while the provider is busy')
  assert.equal(auto.getSnapshot().status, 'analyzing')
  assert.equal(auto.getSnapshot().bufferedClips, 0)
  assert.equal(posts[0].clip.id, 2)
  assert.equal(posts[0].clip.byteSize, 18)
  assert.equal(posts[0].clip.startedAt, epoch + 6500)
  assert.equal(posts[0].clip.endedAt, epoch + 12_500)
  assert.equal(posts[0].clip.mimeType, 'video/webm;codecs=vp8')
  assert.deepEqual(posts[0].clip.motion, samplers[0].intervals[1].summary)
  assert.equal(await posts[0].clip.blob.text(), 'move startmove end')
  assert.equal(h.countUrls(), 0)

  clock.advance(4_000)
  posts[0].resolve(description)
  await settle()
  const [entry] = auto.getSnapshot().history
  assert.equal(entry.mode, 'movement')
  assert.equal(entry.captureAgeMs, 4000)
  assert.equal(Object.hasOwn(entry, 'blob'), false)
  auto.stop()
})

test('a busy request pins the newest eligible candidate; a quiet clip cannot replace it', async () => {
  const h = harness({ motion: (index) => index < 3 })
  const { auto, stream, video, clock, posts } = h
  auto.start(stream, { mode: 'movement', video })
  completeClip(h, 'first', ' ending')
  completeClip(h, 'replaced', ' ending')
  assert.equal(auto.getSnapshot().pending, true)
  assert.equal(auto.getSnapshot().skipped, 0)
  completeClip(h, 'pending', ' ending')
  assert.equal(auto.getSnapshot().skipped, 1)
  assert.equal(auto.getSnapshot().bufferedClips, 1, 'the candidate references the latest retained blob')
  completeClip(h, 'quiet', ' ending')
  assert.equal(auto.getSnapshot().bufferedClips, 2, 'one latest local clip and one pending blob')
  assert.equal(posts.length, 1)
  assert.equal(await posts[0].clip.blob.text(), 'first ending', 'the in-flight clip stays unchanged')

  posts[0].resolve(description)
  await settle()
  assert.equal(auto.getSnapshot().status, 'waiting')
  assert.equal(auto.getSnapshot().secondsRemaining, 2)
  clock.advance(1999)
  assert.equal(posts.length, 1)
  clock.advance(1)
  assert.equal(posts[1].submittedAt - posts[0].submittedAt, AUTO_DESCRIBE.intervalMs)
  assert.equal(await posts[1].clip.blob.text(), 'pending ending')
  assert.equal(auto.getSnapshot().pending, false)
  assert.equal(auto.getSnapshot().bufferedClips, 1)
  assert.equal(auto.getSnapshot().skipped, 1)
  auto.stop()
  assert.equal(auto.getSnapshot().bufferedClips, 0)
  assert.equal(clock.jobs.size, 0)
})

test('pending candidates expire from capture end even if an analysis is still outstanding', async () => {
  const h = harness({ motion: (index) => index < 2 })
  const { auto, stream, video, clock, posts } = h
  auto.start(stream, { mode: 'movement', video })
  completeClip(h)
  completeClip(h)
  assert.equal(auto.getSnapshot().pending, true)
  for (let index = 0; index < 4; index += 1) completeClip(h)
  assert.equal(clock.now(), 36_000)
  assert.equal(auto.getSnapshot().bufferedClips, 2)
  clock.advance(5999)
  assert.equal(auto.getSnapshot().pending, true)
  clock.advance(1)
  assert.equal(auto.getSnapshot().pending, false)
  assert.equal(auto.getSnapshot().skipped, 1)
  assert.equal(auto.getSnapshot().bufferedClips, 1)
  assert.equal(posts.length, 1)
  posts[0].resolve(description)
  await settle()
  assert.equal(posts.length, 1)
  assert.equal(auto.getSnapshot().status, 'buffering')
  auto.stop()
})

test('five movement submissions end capture, release blobs immediately, and show the final result', async () => {
  const h = harness({ motion: () => true })
  const { auto, stream, video, recorder, clock, posts, samplers } = h
  auto.start(stream, { mode: 'movement', video })
  let answered = 0
  for (let index = 0; index < 15 && posts.length < 5; index += 1) {
    completeClip(h, `start-${index}`, `final-${index}`)
    assert.ok(auto.getSnapshot().bufferedClips <= 2)
    if (posts.length > answered && posts.length < 5) {
      posts[answered++].resolve(description)
      await settle()
    }
  }

  assert.deepEqual(posts.map(({ submittedAt }) => submittedAt), [6000, 26_000, 46_000, 66_000, 86_000])
  assert.equal(auto.getSnapshot().status, 'analyzing')
  assert.equal(auto.getSnapshot().submitted, 5)
  assert.equal(auto.getSnapshot().pending, false)
  assert.equal(auto.getSnapshot().bufferedClips, 0)
  assert.equal(recorder.isBusy(), false)
  assert.equal(samplers[0].stops, 1)
  assert.equal(clock.jobs.size, 0)
  assert.equal(await posts[1].clip.blob.text(), 'start-3final-3')
  assert.equal(await posts[2].clip.blob.text(), 'start-6final-6')

  posts[4].resolve(description)
  await settle()
  assert.equal(auto.getSnapshot().status, 'finished')
  assert.equal(auto.getSnapshot().history.length, 5)
  assert.ok(auto.getSnapshot().history.every((item) => !Object.hasOwn(item, 'blob')))
  assert.equal(auto.isActive(), false)
  assert.equal(samplers[0].stops, 1)
  assert.equal(clock.jobs.size, 0)
})

test('Stop clears candidates, aborts current work, and prevents stale work after switching modes', async () => {
  const h = harness({ motion: () => true })
  const { auto, stream, video, instances, clock, posts, samplers, stopped } = h
  auto.start(stream, { mode: 'movement', video })
  completeClip(h)
  completeClip(h)
  assert.equal(auto.getSnapshot().pending, true)
  const old = posts[0]
  const lateStop = instances.at(-1).onstop
  const lateData = instances.at(-1).ondataavailable

  auto.stop()
  assert.equal(old.signal.aborted, true)
  assert.equal(samplers[0].stops, 1)
  assert.equal(auto.getSnapshot().bufferedClips, 0)
  assert.equal(clock.jobs.size, 0)
  assert.deepEqual(stopped, [1])
  assert.equal(auto.start(stream, { mode: 'timed' }), true)
  lateData({ data: new Blob(['late']) })
  lateStop()
  samplers[0].fail('stale sampling error')
  old.resolve(description)
  await settle()
  assert.equal(auto.getSnapshot().history.length, 0)
  assert.equal(auto.getSnapshot().mode, 'timed')
  assert.equal(auto.getSnapshot().status, 'recording')
  assert.equal(posts.length, 1)
  auto.stop()
})

test('restarting movement mode cannot bypass the previous submission cooldown', async () => {
  const h = harness({ motion: () => true })
  const { auto, stream, video, clock, posts } = h
  auto.start(stream, { mode: 'movement', video })
  completeClip(h)
  auto.stop()
  auto.start(stream, { mode: 'movement', video })
  completeClip(h)
  completeClip(h)
  completeClip(h)
  assert.equal(posts.length, 1)
  assert.equal(auto.getSnapshot().pending, true)
  clock.advance(1999)
  assert.equal(posts.length, 1)
  clock.advance(1)
  assert.equal(posts.length, 2)
  assert.equal(posts[1].submittedAt - posts[0].submittedAt, AUTO_DESCRIBE.intervalMs)
  auto.stop()
})

test('fatal movement analysis and camera loss stop sampling and release all retained clips', async () => {
  const h = harness({ motion: () => true })
  const { auto, stream, video, posts, samplers, track, clock } = h
  auto.start(stream, { mode: 'movement', video })
  completeClip(h)
  completeClip(h)
  posts[0].reject(new Error('Google timed out.'))
  await settle()
  assert.equal(auto.getSnapshot().submitted, 1)
  assert.equal(auto.getSnapshot().bufferedClips, 0)
  assert.match(auto.getSnapshot().reason, /timed out/)
  assert.equal(samplers[0].stops, 1)
  assert.equal(clock.jobs.size, 0)
  assert.equal(track.readyState, 'live')

  auto.start(stream, { mode: 'movement', video })
  track.readyState = 'ended'
  track.dispatchEvent(new Event('ended'))
  assert.equal(auto.isActive(), false)
  assert.equal(clock.jobs.size, 0)
  assert.equal(samplers[1].stops, 1)
})

test('a synchronous first-frame sampling failure releases the newly acquired recorder', () => {
  const h = harness({ sampleOnStart: (fail) => fail(new Error('Failed to read video')) })
  const { auto, stream, video, recorder, clock, track, posts, samplers } = h

  assert.equal(auto.start(stream, { mode: 'movement', video }), false)
  assert.equal(recorder.isBusy(), false)
  assert.equal(auto.isActive(), false)
  assert.match(auto.getSnapshot().reason, /could not sample camera movement/i)
  assert.equal(track.readyState, 'live')
  assert.equal(posts.length, 0)
  assert.equal(clock.jobs.size, 0)
  assert.equal(samplers[0].stops, 1)
})
