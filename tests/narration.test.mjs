import assert from 'node:assert/strict'
import test from 'node:test'
import { createNarrator } from '../src/narration.js'

const wave = (id) => ({ id, action: 'wave', timestamp: '2026-12-05T00:00:00.000Z' })
const english = { voiceURI: 'local-en', name: 'English local', lang: 'en-GB', localService: true }
const defaultVoice = { voiceURI: 'remote', name: 'Browser default', lang: 'en-US', default: true }
const other = { voiceURI: 'local-fr', name: 'French local', lang: 'fr-CA', localService: true }
const waveText = 'Waving detected.'
const testText = 'Movemento voice announcements are ready.'

function setup(options = {}) {
  const states = []
  const spoken = []
  const listeners = new Map()
  const timers = new Map()
  let voices = options.voices ?? [defaultVoice, english, other]
  let cancellations = 0
  let getVoicesCalls = 0
  let time = 0
  let timerId = 0

  class Utterance {
    constructor(text) { this.text = text }
  }

  const synthesis = {
    getVoices() {
      getVoicesCalls += 1
      return voices
    },
    addEventListener(name, callback) { listeners.set(name, callback) },
    removeEventListener(name, callback) {
      if (listeners.get(name) === callback) listeners.delete(name)
    },
    speak(utterance) { spoken.push(utterance) },
    cancel() { cancellations += 1 },
  }

  const narrator = createNarrator({
    synthesis,
    Utterance,
    notify: (state) => states.push(state),
    now: () => time,
    maxPendingAgeMs: 100,
    startTimeoutMs: 500,
    setTimer(callback, delay) {
      timerId += 1
      timers.set(timerId, { callback, due: time + delay })
      return timerId
    },
    clearTimer(id) { timers.delete(id) },
    ...options.adapter,
  })

  return {
    narrator,
    synthesis,
    spoken,
    listeners,
    states,
    state: () => states.at(-1),
    cancellations: () => cancellations,
    getVoicesCalls: () => getVoicesCalls,
    changeVoices(next, fire = true) {
      voices = next
      if (fire) listeners.get('voiceschanged')?.()
    },
    advance(duration) {
      time += duration
      for (const [id, task] of timers) {
        if (task.due <= time) {
          timers.delete(id)
          task.callback()
        }
      }
    },
  }
}

test('permits the camera app to run when either speech API is unavailable', () => {
  for (const adapter of [{ synthesis: undefined }, { Utterance: undefined }]) {
    const { narrator, spoken, state, cancellations } = setup({ adapter })
    narrator.setEnabled(true)
    narrator.testVoice()
    narrator.announce(wave(1))
    narrator.stop()
    narrator.dispose()
    assert.equal(state().status, 'Unavailable')
    assert.equal(state().supported, false)
    assert.equal(state().enabled, false)
    assert.equal(spoken.length, 0)
    assert.equal(cancellations(), 0)
  }
})

test('off by default, consumes history watermarks and deduplicates across pauses and voice changes', () => {
  const { narrator, spoken, state } = setup()
  assert.equal(state().status, 'Off')
  narrator.announce(wave(1))
  assert.equal(spoken.length, 0)

  narrator.setEnabled(true, 3)
  narrator.announce(wave(1))
  narrator.announce(wave(3))
  assert.equal(spoken.length, 0)
  narrator.announce(wave(4))
  narrator.announce(wave(4))
  assert.deepEqual(spoken.map(({ text }) => text), [waveText])
  spoken[0].onend()

  narrator.selectVoice(other.voiceURI)
  narrator.setEnabled(false)
  narrator.setEnabled(true, 0)
  narrator.announce(wave(4))
  narrator.announce(wave(5))
  assert.deepEqual(spoken.map(({ text }) => text), [waveText, waveText])
  assert.equal(spoken[1].voice, other)
  narrator.dispose()
})

test('loads voices initially and on notification, preserving explicit voice URI across reorder', () => {
  const { narrator, spoken, state, changeVoices, getVoicesCalls } = setup({ voices: [] })
  assert.equal(getVoicesCalls(), 1)
  assert.equal(state().status, 'Off')
  assert.deepEqual(state().voices, [])

  narrator.testVoice()
  assert.equal(spoken[0].text, testText)
  assert.equal(Object.hasOwn(spoken[0], 'voice'), false)
  assert.equal(spoken[0].lang, 'en')
  assert.equal(state().enabled, false)
  spoken[0].onend()

  changeVoices([defaultVoice])
  assert.equal(state().voiceUri, defaultVoice.voiceURI)
  changeVoices([defaultVoice, other, english])
  assert.equal(state().voiceUri, english.voiceURI)
  const secondEnglish = { ...english, voiceURI: 'second-en' }
  changeVoices([secondEnglish, english, defaultVoice, other])
  assert.equal(state().voiceUri, english.voiceURI, 'keep equally preferred voice on reorder')
  narrator.selectVoice(other.voiceURI)
  changeVoices([english, defaultVoice, other])
  assert.equal(state().voiceUri, other.voiceURI)

  changeVoices([english, defaultVoice], false)
  narrator.testVoice()
  assert.equal(state().voiceUri, english.voiceURI)
  assert.equal(spoken[1].voice, english)
  assert.equal(spoken[1].lang, english.lang)
  narrator.dispose()
})

test('retains only the newest pending event and drops it if its age exceeds the cap', () => {
  const { narrator, spoken, state, advance } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announce(wave(2))
  advance(75)
  narrator.announce(wave(3))
  advance(75)
  assert.equal(spoken.length, 1)
  spoken[0].onend()
  assert.equal(spoken.length, 2, 'newest event was still fresh')
  spoken[1].onend()
  assert.equal(spoken.length, 2, 'older pending event was replaced')

  narrator.announce(wave(4))
  narrator.announce(wave(5))
  advance(101)
  spoken[2].onend()
  assert.equal(spoken.length, 3, 'stale pending event was dropped')
  assert.equal(state().status, 'Ready')
  narrator.dispose()
})

test('stopping clears submissions, drops pending speech and ignores retained callbacks', () => {
  const { narrator, spoken, state, cancellations } = setup()
  narrator.stop()
  assert.equal(cancellations(), 0, 'do not cancel the shared controller while idle')

  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announce(wave(2))
  const old = spoken[0]
  const { onstart, onend, onerror } = old
  narrator.stop()
  assert.equal(cancellations(), 1)
  assert.equal(old.onstart, null)
  assert.equal(old.onend, null)
  assert.equal(old.onerror, null)
  assert.equal(state().enabled, true)
  assert.equal(state().active, false)

  narrator.announce(wave(3))
  const next = spoken[1]
  next.onstart()
  onstart()
  onend()
  onerror({ error: 'network' })
  assert.equal(spoken.length, 2)
  assert.equal(state().status, 'Speaking')
  assert.equal(state().error, '')
  next.onend()
  assert.equal(spoken.length, 2)
  narrator.dispose()
})

test('Test voice submits directly, replaces owned speech and never enables announcements', () => {
  const { narrator, spoken, state, cancellations } = setup()
  narrator.testVoice()
  assert.equal(spoken[0].text, testText, 'submitted before returning from the button handler')
  assert.equal(state().active, true)
  assert.equal(state().enabled, false)
  narrator.announce(wave(1))
  assert.equal(spoken.length, 1)
  narrator.testVoice()
  assert.equal(cancellations(), 1)
  assert.equal(spoken[1].text, testText)
  spoken[1].onstart()
  assert.equal(state().status, 'Speaking')
  spoken[1].onend()
  assert.equal(state().status, 'Off')
  narrator.dispose()
})

test('a policy failure directs the user to Test voice and never replays the blocked event', () => {
  const { narrator, spoken, state } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  spoken[0].onerror({ error: 'not-allowed' })
  assert.match(state().error, /blocked speech.*Test voice/i)
  narrator.announce(wave(2))
  assert.equal(spoken.length, 1)
  narrator.testVoice()
  spoken[1].onstart()
  spoken[1].onend()
  assert.equal(state().error, '')
  narrator.announce(wave(2))
  assert.equal(spoken.length, 2)
  narrator.announce(wave(3))
  assert.equal(spoken[2].text, waveText)
  narrator.dispose()
})

test('unexpected speech failures discard pending work and expected interruptions stay quiet', () => {
  const { narrator, spoken, state } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announce(wave(2))
  spoken[0].onerror({ error: 'network' })
  assert.match(state().error, /playback failed/i)
  assert.equal(spoken.length, 1)

  narrator.announce(wave(3))
  spoken[1].onerror({ error: 'interrupted' })
  assert.equal(state().error, '')
  assert.equal(state().status, 'Ready')
  narrator.dispose()
})

test('disabling and disposing cancel active speech and detach the browser voice listener', () => {
  const { narrator, spoken, state, states, listeners, cancellations } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announce(wave(2))
  narrator.setEnabled(false)
  assert.equal(cancellations(), 1)
  assert.equal(state().status, 'Off')
  narrator.setEnabled(true, 2)
  narrator.announce(wave(2))
  assert.equal(spoken.length, 1)
  narrator.announce(wave(3))

  const lastCount = states.length
  const oldVoiceListener = listeners.get('voiceschanged')
  narrator.dispose()
  narrator.dispose()
  oldVoiceListener()
  narrator.testVoice()
  narrator.announce(wave(4))
  assert.equal(listeners.size, 0)
  assert.equal(cancellations(), 2)
  assert.equal(states.length, lastCount)
  assert.equal(spoken.length, 2)
})

test('a missing native start releases the submitted utterance and allows another attempt', () => {
  const { narrator, spoken, state, advance, cancellations } = setup()
  narrator.testVoice()
  advance(501)
  assert.equal(state().active, false)
  assert.match(state().error, /did not start.*Test voice/i)
  assert.equal(cancellations(), 1)

  narrator.testVoice()
  spoken[1].onstart()
  advance(501)
  assert.equal(state().status, 'Speaking', 'the start timer was removed')
  assert.equal(cancellations(), 1)
  narrator.dispose()
})

test('a cancellation failure is surfaced without throwing from the camera or toggle handler', () => {
  const { narrator, state, synthesis } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  synthesis.cancel = () => { throw new Error('A native engine failed to cancel') }
  assert.doesNotThrow(() => narrator.setEnabled(false))
  assert.equal(state().enabled, false)
  assert.equal(state().active, false)
  assert.match(state().error, /could not be stopped/i)
  narrator.dispose()
})

test('uses the confirmed posture and anatomical side when selecting speech', () => {
  const { narrator, spoken } = setup()
  narrator.setEnabled(true)
  const cases = [
    { action: 'hands_raised', side: 'left', text: 'Left hand is raised.' },
    { action: 'hands_raised', side: 'right', text: 'Right hand is raised.' },
    { action: 'hands_raised', side: 'both', text: 'Both hands are raised.' },
    { action: 'arms_extended', text: 'Arms are extended sideways.' },
  ]
  for (const [index, { text, ...event }] of cases.entries()) {
    narrator.announce({ id: index + 1, ...event })
    assert.equal(spoken[index].text, text)
    spoken[index].onend()
  }
  narrator.announce({ id: 5, action: 'hands_raised' })
  assert.equal(spoken.length, cases.length, 'an unknown side has no phrase')
  narrator.dispose()
})

test('manual reading uses the same speech owner, clears its old queue, and stays independent of the action toggle', () => {
  const { narrator, spoken, cancellations, state } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announce(wave(2))
  const oldEnd = spoken[0].onend

  narrator.readAloud('The person picks up a cup.')
  oldEnd()
  assert.deepEqual(spoken.map(({ text }) => text), [waveText, 'The person picks up a cup.'])
  assert.equal(cancellations(), 1)
  spoken[1].onend()

  narrator.setEnabled(false)
  narrator.readAloud('The person puts down the cup.')
  spoken[2].onend()
  assert.equal(state().enabled, false)
  assert.equal(spoken[2].text, 'The person puts down the cup.')
  assert.equal(state().status, 'Off')
  narrator.dispose()
})

test('stopping automatic speech leaves submitted local speech alone and removes queued AI speech', () => {
  const { narrator, spoken, cancellations } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  assert.equal(narrator.announceAutomatic('A person opens a drawer.', 'auto:1'), true)
  narrator.stopScope('auto:1')
  assert.equal(cancellations(), 0)
  spoken[0].onend()
  assert.deepEqual(spoken.map(({ text }) => text), [waveText])
})

test('stopping active AI speech preserves a recent local announcement and rejects obsolete callbacks', () => {
  const { narrator, spoken, cancellations } = setup()
  assert.equal(narrator.announceAutomatic('A person lifts a cup.', 'auto:1'), false)
  narrator.setEnabled(true)
  narrator.announceAutomatic('A person lifts a cup.', 'auto:1')
  narrator.announce(wave(1))
  assert.equal(narrator.announceAutomatic('A person sets a cup down.', 'auto:1'), false)

  const lateEnd = spoken[0].onend
  narrator.stopScope('auto:1')
  lateEnd()
  assert.equal(cancellations(), 1)
  assert.deepEqual(spoken.map(({ text }) => text), ['A person lifts a cup.', waveText])
  spoken[1].onend()
  narrator.announceAutomatic('A person walks away.', 'auto:2')
  narrator.stopScope('auto:1')
  assert.equal(cancellations(), 1)
  assert.equal(spoken[2].text, 'A person walks away.')
})

test('AI speech expires in the same bounded queue as local announcements', () => {
  const { narrator, spoken, advance } = setup()
  narrator.setEnabled(true)
  narrator.announce(wave(1))
  narrator.announceAutomatic('A person lifts a cup.', 'auto:1')
  advance(101)
  spoken[0].onend()
  assert.equal(spoken.length, 1)
})

test('optional narration callbacks settle once and ignore canceled utterances', () => {
  const { narrator, spoken } = setup()
  const result = []
  const settle = (status) => result.push(status)
  assert.equal(narrator.readAloud('First step', settle), true)
  const lateEnd = spoken[0].onend
  narrator.stop()
  lateEnd()
  assert.deepEqual(result, [])
  narrator.readAloud('Second step', settle)
  const secondEnd = spoken[1].onend
  secondEnd()
  secondEnd()
  assert.deepEqual(result, ['ended'])
  narrator.dispose()
})

test('a narrated step with no start or finish reports an error to the playback controller', () => {
  const { narrator, spoken, advance, state } = setup({ adapter: { stepTimeoutMs: 1000 } })
  const result = []
  const settle = (status) => result.push(status)
  narrator.readAloud('First step', settle)
  advance(501)
  assert.deepEqual(result, ['error'])
  narrator.readAloud('Second step', settle)
  spoken[1].onstart()
  advance(1001)
  assert.deepEqual(result, ['error', 'error'])
  assert.match(state().error, /did not finish/)
  narrator.dispose()
})
