import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutoActivitySpeech } from '../src/autoActivitySpeech.js'

function entry(sessionId, observations, uncertainty = [], summary = observations.join(' ')) {
  return { sessionId, description: { summary, observations, uncertainty } }
}

test('similar observations are quiet while changed objects or action order can be spoken', () => {
  const speech = []
  let time = 0
  const offer = createAutoActivitySpeech((text, scope) => speech.push({ text, scope }), { now: () => time })
  const clip = (observations) => entry(1, observations)

  assert.equal(offer(clip(['The person picks up a mug.', 'They open a drawer.']), 'auto:1'), true)
  time += 20_000
  assert.equal(offer(clip(['Someone lifts the mug.', 'Someone opens the drawer.']), 'auto:1'), false)
  assert.equal(offer(clip(['Someone lifts a book.', 'Someone opens the drawer.']), 'auto:1'), true)
  time += 20_000
  assert.equal(offer(clip(['Someone opens the drawer.', 'Someone lifts a book.']), 'auto:1'), true)
  assert.equal(speech.length, 3)
  assert.equal(speech[2].scope, 'auto:1')
})

test('automated speech preserves uncertainty, rate-limits changes, and starts fresh in a new session', () => {
  const speech = []
  let time = 0
  const offer = createAutoActivitySpeech((text) => speech.push(text), {
    now: () => time,
    minimumIntervalMs: 12_000,
  })
  const uncertain = entry(1, ['Someone moves an object.'], ['The object is partly obscured.'])
  const distinct = entry(1, ['Someone picks up a book.'])

  assert.equal(offer(uncertain), true)
  assert.match(speech[0], /Uncertainty: The object is partly obscured\./)
  time = 11_999
  assert.equal(offer(distinct), false)
  time = 12_000
  assert.equal(offer(distinct), true)
  assert.equal(offer({ ...distinct, sessionId: 2 }), true)
})

test('an announcement rejected by the speech coordinator can be offered on a later clip', () => {
  let accepted = false
  const offer = createAutoActivitySpeech(() => accepted)
  const first = entry(1, [], [], 'The room is still.')
  assert.equal(offer(first), false)
  accepted = true
  assert.equal(offer(first), true)
})

test('movement narration describes the selected clip and skips stale capture results', () => {
  const speech = []
  const offer = createAutoActivitySpeech((text) => speech.push(text), { movementMaxAgeMs: 30_000 })
  const result = {
    ...entry(1, ['Someone lifts a book.'], ['The cover is partly obscured.']),
    mode: 'movement',
  }

  assert.equal(offer({ ...result, captureAgeMs: 30_001 }), false)
  assert.equal(offer(result), false)
  assert.equal(speech.length, 0)
  assert.equal(offer({ ...result, captureAgeMs: 29_000 }), true)
  assert.match(speech[0], /^Here is what the selected clip shows\./)
  assert.match(speech[0], /The cover is partly obscured\./)
})
