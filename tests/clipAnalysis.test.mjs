import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createClipApp } from '../server/app.mjs'
import { readClipConfig } from '../server/gemini.mjs'
import { MAX_CLIP_BYTES } from '../server/video.mjs'

const description = {
  summary: 'A person picks up an object and sets it down.',
  observations: ['They lift the object off the table.', 'They return it to the table.'],
  uncertainty: ['The object is partly obscured.'],
}

function ebml(id, ...parts) {
  const data = Buffer.concat(parts)
  assert.ok(data.length < 127)
  return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x80 | data.length]), data])
}

// Synthetic container fragments with video track metadata. Tests never contact Google.
function webm(trackType = 1) {
  const header = ebml('1a45dfa3', ebml('4282', Buffer.from('webm')))
  const tracks = ebml('1654ae6b', ebml('ae', ebml('83', Buffer.from([trackType]))))
  const cluster = ebml('1f43b675', ebml('a3', Buffer.from([1, 2, 3])))
  return Buffer.concat([header, Buffer.from('1853806701ffffffffffffff', 'hex'), tracks, cluster])
}

function box(type, ...parts) {
  const data = Buffer.concat(parts)
  const header = Buffer.alloc(8)
  header.writeUInt32BE(header.length + data.length)
  header.write(type, 4, 'ascii')
  return Buffer.concat([header, data])
}

function mp4(trackType = 'vide') {
  const ftyp = box('ftyp', Buffer.from('isom'), Buffer.alloc(4))
  const handler = box('hdlr', Buffer.alloc(8), Buffer.from(trackType))
  return Buffer.concat([ftyp, box('moov', box('trak', box('mdia', handler))), box('mdat', Buffer.from([1, 2, 3]))])
}

async function start(t, options) {
  const server = createClipApp(options).listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/api/clip-analysis'
  const post = (body, mime = 'video/webm', signal) => fetch(url, {
    method: 'POST', body, headers: { 'Content-Type': mime }, signal,
  })
  const nextConnectionClosed = () => new Promise((resolve) => {
    server.prependOnceListener('request', (_request, response) => {
      response.once('close', () => resolve(response.writableEnded))
    })
  })
  return { url, post, nextConnectionClosed }
}

async function assertError(response, status, code) {
  assert.equal(response.status, status)
  const body = await response.json()
  assert.equal(body.code, code)
  assert.equal(typeof body.error, 'string')
  return body
}

test('reports missing local server configuration without calling a provider', async (t) => {
  const { url, post } = await start(t)
  const state = await fetch(url)
  assert.deepEqual(await state.json(), { configured: false })
  assert.equal(state.headers.get('cache-control'), 'no-store')
  const error = await assertError(await post(webm()), 503, 'not_configured')
  assert.equal(error.error, 'Clip analysis needs server configuration.')
})

test('rejects empty, oversized, mislabeled, truncated and audio-only uploads before analysis', async (t) => {
  let calls = 0
  const { post } = await start(t, { analyze: async () => { calls += 1; return description } })
  await assertError(await post(new Uint8Array()), 400, 'empty_clip')
  await assertError(await post(new Uint8Array(MAX_CLIP_BYTES + 1)), 413, 'too_large')
  await assertError(await post(webm(), 'image/png'), 415, 'unsupported_media')
  await assertError(await post(new Uint8Array([1, 2, 3])), 422, 'invalid_video')
  await assertError(await post(webm(), 'video/mp4'), 422, 'invalid_video')
  await assertError(await post(webm().subarray(0, -1)), 422, 'invalid_video')
  await assertError(await post(mp4('soun'), 'video/mp4'), 422, 'invalid_video')
  await assertError(await post(webm(2)), 422, 'invalid_video')
  assert.equal(calls, 0)
})

test('accepts WebM and MP4 data and returns only the validated contract', async (t) => {
  const clips = []
  const { url, post } = await start(t, { analyze: async ({ bytes, mime }) => {
    clips.push({ bytes, mime })
    return { ...description, unrelated: 'not returned' }
  } })
  assert.deepEqual(await (await fetch(url)).json(), { configured: true })
  const webmResponse = await post(webm(), 'video/webm;codecs=vp8')
  assert.equal(webmResponse.status, 200)
  assert.deepEqual(await webmResponse.json(), description)
  const mp4Response = await post(mp4(), 'video/mp4;codecs=avc1')
  assert.equal(mp4Response.status, 200)
  assert.deepEqual(await mp4Response.json(), description)
  assert.deepEqual(clips, [
    { bytes: webm(), mime: 'video/webm' },
    { bytes: mp4(), mime: 'video/mp4' },
  ])
})

test('holds a single analysis slot and rejects a concurrent request', async (t) => {
  let began
  const started = new Promise((resolve) => { began = resolve })
  let complete
  const pending = new Promise((resolve) => { complete = resolve })
  const { post } = await start(t, { analyze: () => { began(); return pending } })
  const first = post(webm())
  await started
  await assertError(await post(webm()), 409, 'analysis_busy')
  complete(description)
  assert.equal((await first).status, 200)
})

test('a disconnected browser leaves the provider slot occupied until the operation settles', async (t) => {
  const { promise: started, resolve: begin } = Promise.withResolvers()
  const { promise: pending, resolve: complete } = Promise.withResolvers()
  let calls = 0
  const { post, nextConnectionClosed } = await start(t, { analyze: ({ signal }) => {
    calls += 1
    if (calls === 1) {
      begin(signal)
      return pending
    }
    return description
  } })
  const closed = nextConnectionClosed()
  const controller = new AbortController()
  const first = post(webm(), 'video/webm', controller.signal)
  const providerSignal = await started
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(await closed, false, 'server observed the browser disconnect')
  assert.equal(providerSignal.aborted, false)
  await assertError(await post(webm()), 409, 'analysis_busy')
  assert.equal(calls, 1)

  complete(description)
  // Let the original request finish its finally block before trying again.
  await Promise.resolve()
  assert.equal((await post(webm())).status, 200)
  assert.equal(calls, 2)
})

test('a disconnected request releases the slot at the deadline even when the analyzer ignores it', async (t) => {
  const { promise: started, resolve: begin } = Promise.withResolvers()
  let calls = 0
  const { post, nextConnectionClosed } = await start(t, { timeoutMs: 500, analyze: ({ signal }) => {
    calls += 1
    if (calls === 1) {
      begin(signal)
      return new Promise(() => {})
    }
    return description
  } })
  const closed = nextConnectionClosed()
  const controller = new AbortController()
  const first = post(webm(), 'video/webm', controller.signal)
  const providerSignal = await started
  const deadline = once(providerSignal, 'abort')
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(await closed, false, 'server observed the browser disconnect')
  assert.equal(providerSignal.aborted, false)
  await assertError(await post(webm()), 409, 'analysis_busy')
  assert.equal(calls, 1)

  await deadline
  assert.equal(providerSignal.reason.name, 'TimeoutError')
  assert.equal((await post(webm())).status, 200)
  assert.equal(calls, 2)
})

test('maps a timed-out mock provider to a bounded response and releases the slot', async (t) => {
  let signal
  let calls = 0
  const { post } = await start(t, { timeoutMs: 20, analyze: (input) => {
    signal = input.signal
    calls += 1
    return calls === 1 ? new Promise(() => {}) : description
  } })
  await assertError(await post(webm()), 504, 'timeout')
  assert.ok(signal.aborted)
  assert.equal((await post(webm())).status, 200)
})

test('sanitizes credential, model and rate-limit failures and rejects malformed provider data', async (t) => {
  const outcomes = [
    Object.assign(new Error('API key not valid: SECRET_PROVIDER_DETAIL'), { status: 400 }),
    Object.assign(new Error('SECRET_PROVIDER_DETAIL'), { status: 404 }),
    Object.assign(new Error('SECRET_PROVIDER_DETAIL'), { status: 429 }),
    { summary: '', observations: ['Invalid because summary is empty'], uncertainty: [] },
  ]
  const { post } = await start(t, { analyze: async () => {
    const outcome = outcomes.shift()
    if (outcome instanceof Error) throw outcome
    return outcome
  } })
  for (const [status, code] of [
    [503, 'invalid_credentials'], [503, 'model_unavailable'], [429, 'rate_limited'], [502, 'invalid_provider_response'],
  ]) {
    const body = await assertError(await post(webm()), status, code)
    assert.doesNotMatch(JSON.stringify(body), /SECRET_PROVIDER_DETAIL/)
  }
})

test('checks server-side key, model and documented frame sampling range', () => {
  assert.equal(readClipConfig({ GEMINI_API_KEY: '  ' }).configured, false)
  const base = { GEMINI_API_KEY: 'key', GEMINI_MODEL: 'documented-video-model' }
  assert.equal(readClipConfig(base).configured, true)
  assert.equal(readClipConfig(base).fps, 4)
  assert.equal(readClipConfig({ ...base, GEMINI_VIDEO_FPS: '0.5' }).fps, 0.5)
  assert.equal(readClipConfig({ ...base, GEMINI_VIDEO_FPS: '30' }).configured, false)
})
