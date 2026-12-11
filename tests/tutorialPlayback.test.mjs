import assert from 'node:assert/strict'
import test from 'node:test'
import { createTutorialPlayback, tutorialPlaybackInitial } from '../src/tutorialPlayback.js'
import { tutorialSteps } from '../src/tutorialSteps.js'

class Video extends EventTarget {
  currentTime = 0
  readyState = 4
  paused = true
  seeking = false
  ended = false

  play() {
    if (this.paused) {
      this.paused = false
      this.emit('play')
    }
    return Promise.resolve()
  }

  pause() {
    if (!this.paused) {
      this.paused = true
      this.emit('pause')
    }
  }

  tick(time) {
    this.currentTime = time
    this.emit('timeupdate')
  }

  emit(name) {
    this.dispatchEvent(new Event(name))
  }
}

function fixture() {
  const video = new Video()
  const messages = []
  let state = tutorialPlaybackInitial
  let stops = 0
  const playback = createTutorialPlayback(video, {
    readAloud(text, complete) {
      messages.push({ text, complete })
      return true
    },
    stopSpeech() { stops += 1 },
    onChange(next) { state = next },
  })
  return { video, playback, messages, state: () => state, stops: () => stops }
}

test('describes each step only once and pauses until each description ends', () => {
  const { playback, video, messages, state } = fixture()
  assert.equal(messages.length, 0)
  playback.togglePlayback()
  for (const [index, step] of tutorialSteps.entries()) {
    video.tick(step.at)
    assert.equal(state().index, index)
    assert.equal(state().phase, 'describing')
    assert.equal(video.paused, true)
    assert.equal(messages.length, index + 1)
    assert.match(messages[index].text, new RegExp(step.title))
    messages[index].complete('ended')
    assert.equal(video.paused, false)
    assert.equal(state().phase, 'playing')
    video.tick(step.at + 0.3)
    assert.equal(messages.length, index + 1)
  }
  video.ended = true
  video.pause()
  video.emit('ended')
  assert.equal(state().phase, 'finished')
  playback.togglePlayback()
  assert.equal(video.currentTime, 0)
  assert.equal(messages.length, 6)
  playback.dispose()
})

test('Pause and choosing a different step cancel speech without a late automatic resume', () => {
  const { playback, video, messages, state, stops } = fixture()
  playback.togglePlayback()
  playback.togglePlayback()
  assert.equal(stops(), 2)
  messages[0].complete('ended')
  assert.equal(video.paused, true)
  playback.seek(3)
  assert.equal(state().index, 3)
  assert.equal(video.currentTime, 10)
  playback.readCurrent()
  assert.match(messages[1].text, /through the loop/i)
  messages[1].complete('ended')
  assert.equal(video.paused, true)
  assert.equal(state().phase, 'paused')
  playback.dispose()
})

test('pauses after speech failure, retries on demand, and resumes without speech when narration is turned off', () => {
  const { playback, video, messages, state } = fixture()
  playback.togglePlayback()
  messages[0].complete('error')
  assert.equal(state().phase, 'paused')
  assert.equal(video.paused, true)
  playback.togglePlayback()
  assert.equal(messages.length, 2)
  playback.setGuided(false)
  assert.equal(video.paused, false)
  messages[1].complete('ended')
  video.tick(2)
  assert.equal(messages.length, 2)
  playback.setGuided(true)
  assert.equal(messages.length, 3)
  assert.equal(video.paused, true)
  playback.dispose()
  messages[2].complete('ended')
  assert.equal(video.paused, true)
})

test('remembering a step before metadata loads applies the seek when the video becomes ready', () => {
  const { playback, video, state } = fixture()
  video.readyState = 0
  playback.seek(2)
  assert.equal(state().index, 2)
  assert.equal(video.currentTime, 0)
  video.readyState = 1
  video.emit('loadedmetadata')
  assert.equal(video.currentTime, 6)
  playback.dispose()
})
