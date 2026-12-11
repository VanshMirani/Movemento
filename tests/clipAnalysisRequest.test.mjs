import assert from 'node:assert/strict'
import test from 'node:test'
import { createClipAnalysisRequest } from '../src/clipAnalysisRequest.js'

const clip = { mimeType: 'video/webm', blob: new Blob(['video']) }
const description = { summary: 'A person lifts a book.', observations: ['They lift the book.'], uncertainty: [] }

test('a shared transport counts the sent request and rejects overlapping manual or automatic work', async () => {
  let finish
  const sent = []
  const transport = createClipAnalysisRequest({
    request(url, options) {
      sent.push({ url, options })
      return new Promise((resolve) => { finish = resolve })
    },
  })
  let submissions = 0

  const first = transport.run(clip, { onSubmit: () => { submissions += 1 } })
  assert.equal(transport.isBusy(), true)
  await assert.rejects(transport.run(clip, { onSubmit: () => { submissions += 1 } }), { code: 'analysis_busy' })
  assert.equal(submissions, 1)
  assert.equal(sent[0].url, '/api/clip-analysis')
  assert.equal(sent[0].options.body, clip.blob)

  finish(Response.json(description))
  assert.deepEqual(await first, description)
  assert.equal(transport.isBusy(), false)
})

test('cancellation drops a late result and cannot free or affect a newer transport request', async () => {
  const replies = []
  const transport = createClipAnalysisRequest({
    request(url, { signal }) {
      return new Promise((resolve) => { replies.push({ signal, resolve }) })
    },
  })
  const session = new AbortController()
  const obsolete = transport.run(clip, { signal: session.signal })
  session.abort()
  await assert.rejects(obsolete, { name: 'AbortError' })
  assert.equal(replies[0].signal.aborted, true)

  const current = transport.run(clip)
  replies[0].resolve(Response.json(description))
  await Promise.resolve()
  assert.equal(transport.isBusy(), true)
  replies[1].resolve(Response.json({ summary: 'invalid' }))
  await assert.rejects(current, { code: 'invalid_response' })
  assert.equal(transport.isBusy(), false)
})

test('the browser deadline settles even when the request ignores its abort signal', async () => {
  let expire
  let signal
  const transport = createClipAnalysisRequest({
    request(url, options) {
      signal = options.signal
      return new Promise(() => {})
    },
    timers: { setTimeout(callback) { expire = callback }, clearTimeout() {} },
  })
  const response = transport.run(clip)
  expire()
  await assert.rejects(response, { code: 'timeout' })
  assert.equal(signal.aborted, true)
  assert.equal(transport.isBusy(), false)
})
