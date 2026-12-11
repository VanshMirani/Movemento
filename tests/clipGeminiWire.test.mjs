import assert from 'node:assert/strict'
import test from 'node:test'
import { createGoogleAnalyzer } from '../server/gemini.mjs'

const model = 'gemini-3.5-flash-lite'
const config = { apiKey: 'test-key-used-only-with-mock-transport', model, fps: 4 }
const bytes = Buffer.from([1, 2, 3])
const mime = 'video/webm'
const description = { summary: 'A short mock description.', observations: [], uncertainty: [] }

function generated(text) {
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }],
  })
}

test('installed SDK serializes native video, configured frame sampling, JSON schema, and one cached metadata check', async () => {
  const requests = []
  const analyze = createGoogleAnalyzer(config, {
    fetch: async (url, options) => {
      const request = new Request(url, options)
      const body = request.method === 'POST' ? await request.json() : null
      requests.push({ path: new URL(request.url).pathname, body })
      if (request.method === 'GET') {
        return Response.json({ name: 'models/' + model, supportedGenerationMethods: ['generateContent'] })
      }
      return generated(JSON.stringify(description))
    },
  })
  const args = { bytes, mime, signal: new AbortController().signal }
  assert.deepEqual(await analyze(args), description)
  assert.deepEqual(await analyze(args), description)
  assert.deepEqual(requests.map(({ path }) => path), [
    '/v1beta/models/' + model,
    '/v1beta/models/' + model + ':generateContent',
    '/v1beta/models/' + model + ':generateContent',
  ])

  const { body } = requests[1]
  const video = body.contents[0].parts[0]
  assert.deepEqual(video.inlineData, { data: bytes.toString('base64'), mimeType: mime })
  assert.deepEqual(video.videoMetadata, { fps: 4, contentLayers: ['FRAMES'] })
  assert.deepEqual(body.generationConfig.responseJsonSchema.required, ['summary', 'observations', 'uncertainty'])
  assert.equal(body.generationConfig.responseMimeType, 'application/json')
  assert.equal(body.generationConfig.maxOutputTokens, 1024)
  assert.match(body.systemInstruction.parts[0].text, /chronological order/)
  assert.equal(body.tools, undefined)
  assert.equal(body.toolConfig, undefined)
})

test('installed SDK performs no retries on quota errors and the app rejects malformed text', async () => {
  let calls = 0
  const analyze = createGoogleAnalyzer(config, {
    retryOptions: { attempts: 2, initialDelay: 0 },
    fetch: async (url) => {
      const path = new URL(url).pathname
      if (!path.endsWith(':generateContent')) {
        return Response.json({ name: 'models/' + model, supportedGenerationMethods: ['generateContent'] })
      }
      calls += 1
      if (calls === 1) {
        return Response.json({ error: { code: 429, message: 'Mock quota', status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })
      }
      return generated('Malformed provider response')
    },
  })
  const args = { bytes, mime, signal: new AbortController().signal }
  await assert.rejects(analyze(args), { status: 429 })
  assert.equal(calls, 1)
  await assert.rejects(analyze(args), { code: 'invalid_provider_response' })
})

test('installed SDK submits only one generation when Google returns a continuation token', async () => {
  const paths = []
  const analyze = createGoogleAnalyzer(config, {
    fetch: async (url) => {
      const path = new URL(url).pathname
      paths.push(path)
      if (!path.endsWith(':generateContent')) {
        return Response.json({ name: 'models/' + model, supportedGenerationMethods: ['generateContent'] })
      }
      if (paths.length > 2) throw new Error('Unexpected automatic continuation')
      return Response.json({
        candidates: [{
          finishReason: 'CONTINUATION',
          continuationToken: 'bW9jaw==',
          content: { role: 'model', parts: [{ text: '{"summary":' }] },
        }],
      })
    },
  })
  const args = { bytes, mime, signal: new AbortController().signal }
  await assert.rejects(analyze(args), { code: 'invalid_provider_response' })
  assert.deepEqual(paths, ['/v1beta/models/' + model, '/v1beta/models/' + model + ':generateContent'])
})
