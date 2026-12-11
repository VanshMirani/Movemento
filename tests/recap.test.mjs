import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { get as httpGet } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createServer } from 'vite'
import viteConfig from '../vite.config.js'
import { createClipApp } from '../server/app.mjs'
import { openRecapStore } from '../server/recapStore.mjs'

const startedAt = 1_765_000_000_000
const marker = { id: 'marker-1', kind: 'marker', startedAt: startedAt + 1_200, text: 'Mark moment' }
const ai = {
  id: 'ai-1', kind: 'ai', startedAt: startedAt + 2_000, endedAt: startedAt + 8_000,
  text: 'The presenter lifts an object.', correction: 'They lift the blue block.',
  source: 'Gemini clip', observations: ['They reach across the mat.'], uncertainty: ['The object is partly hidden.'],
}
const example = { title: 'Éléments — workshop 25%', notes: 'Review the start.', startedAt, entries: [ai, marker] }

function testDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'movemento-recap-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function start(t, options) {
  const server = createClipApp(options).listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const send = (path, init) => fetch(origin + '/api/sessions' + path, init)

  function client(existingCookie) {
    let cookie = existingCookie
    return {
      getCookie: () => cookie,
      async send(path = '', { method = 'GET', body, headers = {} } = {}) {
        const response = await send(path, {
          method,
          headers: {
            ...(method !== 'GET' && { Origin: origin }),
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
            ...(cookie && { Cookie: cookie }),
            ...headers,
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        })
        cookie = response.headers.get('set-cookie')?.split(';', 1)[0] ?? cookie
        return response
      },
    }
  }

  return { origin, send, client }
}

test('saves only validated recap text, searches literal titles, patches metadata, and deletes', async (t) => {
  const store = openRecapStore()
  t.after(() => store.close())
  const { client } = await start(t, { recapStore: store })
  const browser = client()

  const empty = await browser.send()
  assert.deepEqual(await empty.json(), [])
  assert.match(empty.headers.get('set-cookie'), /Path=\/api\/sessions;.*HttpOnly; SameSite=Strict/)
  assert.equal(empty.headers.get('cache-control'), 'no-store')

  const saved = await browser.send('', { method: 'POST', body: { ...example, video: 'unused' } })
  assert.equal(saved.status, 201)
  assert.equal(saved.headers.get('set-cookie'), null)
  const recap = await saved.json()
  assert.match(recap.id, /^[-0-9a-f]{36}$/)
  assert.deepEqual(recap.entries, [marker, ai])
  assert.equal(recap.video, undefined)
  assert.equal(recap.entryCount, 2)
  assert.equal(recap.startedAt, startedAt)
  assert.ok(Number.isSafeInteger(recap.createdAt))
  assert.ok(Number.isSafeInteger(recap.updatedAt))

  const list = await (await browser.send('?q=' + encodeURIComponent('E\u0301LÉMENTS — WORKSHOP 25%'))).json()
  assert.deepEqual(list.map(({ id, entryCount }) => ({ id, entryCount })), [{ id: recap.id, entryCount: 2 }])
  assert.equal(list[0].entries, undefined)
  assert.deepEqual(await (await browser.send('?q=' + encodeURIComponent('x%'))).json(), [])

  const changes = { title: 'Revised workshop', notes: 'Read the correction.', entries: [{ ...ai, correction: 'A blue cube.' }] }
  const patched = await browser.send('/' + recap.id, { method: 'PATCH', body: changes })
  assert.equal(patched.status, 200)
  const updated = await patched.json()
  assert.equal(updated.title, changes.title)
  assert.equal(updated.notes, changes.notes)
  assert.deepEqual(updated.entries, changes.entries)
  assert.equal(updated.startedAt, recap.startedAt)

  assert.deepEqual(await (await browser.send('/' + recap.id)).json(), updated)
  assert.equal((await browser.send('/' + recap.id, { method: 'DELETE' })).status, 204)
  assert.equal((await browser.send('/' + recap.id)).status, 404)
  assert.deepEqual(await (await browser.send()).json(), [])
})

test('directly saving without opening the list creates a workspace, isolated from other browsers', async (t) => {
  const store = openRecapStore()
  t.after(() => store.close())
  const { client } = await start(t, { recapStore: store })
  const owner = client()
  const stranger = client()

  const saved = await owner.send('', { method: 'POST', body: example })
  assert.equal(saved.status, 201)
  assert.ok(owner.getCookie())
  const path = '/' + (await saved.json()).id

  await stranger.send()
  assert.notEqual(owner.getCookie(), stranger.getCookie())
  assert.equal((await stranger.send(path)).status, 404)
  assert.equal((await stranger.send(path, { method: 'PATCH', body: { title: 'Intruder' } })).status, 404)
  assert.equal((await stranger.send(path, { method: 'DELETE' })).status, 404)
  assert.deepEqual(await (await stranger.send()).json(), [])
  assert.equal((await owner.send(path)).status, 200)
})

test('refuses cross-origin writes and cross-site reads even with the correct owner cookie', async (t) => {
  const store = openRecapStore()
  t.after(() => store.close())
  const { origin, send, client } = await start(t, { recapStore: store })
  const owner = client()
  const recap = await (await owner.send('', { method: 'POST', body: example })).json()
  const cookie = owner.getCookie()

  for (const originHeader of ['https://external.example', 'http://127.0.0.1:5174', 'null']) {
    const result = await owner.send('/' + recap.id, { method: 'DELETE', headers: { Origin: originHeader } })
    assert.equal(result.status, 403)
  }
  assert.equal((await send('/' + recap.id, { method: 'DELETE', headers: { Cookie: cookie } })).status, 403)
  assert.equal((await send('', { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 403)
  assert.equal((await send('', { headers: { Cookie: cookie, Origin: 'http://127.0.0.1:5174' } })).status, 403)
  const hostStatus = await new Promise((resolve, reject) => {
    httpGet(origin + '/api/sessions', { headers: { Host: 'other.example' } }, (response) => {
      response.resume()
      resolve(response.statusCode)
    }).on('error', reject)
  })
  assert.equal(hostStatus, 403)
  assert.equal((await send('/' + recap.id, { headers: { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' } })).status, 200)
})

test('enforces size, content type, bounds, unique IDs, and ordered capture times', async (t) => {
  const store = openRecapStore()
  t.after(() => store.close())
  const { origin, send, client } = await start(t, { recapStore: store })
  const browser = client()

  for (const invalid of [
    { ...example, title: ' ' },
    { ...example, notes: 'x'.repeat(2_001) },
    { ...example, startedAt: 42.5 },
    { ...example, entries: [marker, marker] },
    { ...example, entries: [{ ...ai, endedAt: ai.startedAt - 1 }] },
    { ...example, entries: [{ ...ai, kind: 'clip' }] },
    { ...example, entries: new Array(251).fill(marker) },
  ]) {
    const response = await browser.send('', { method: 'POST', body: invalid })
    assert.equal(response.status, 400)
    assert.equal(typeof (await response.json()).error, 'string')
  }

  assert.equal((await browser.send('', { method: 'POST', body: { ...example, notes: 'x'.repeat(550_000) } })).status, 413)
  assert.equal((await send('', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'video/webm' }, body: 'video content' })).status, 415)
  assert.equal((await send('', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{' })).status, 400)
  assert.deepEqual(await (await browser.send()).json(), [])
})

test('keeps ownership and text across database reopen and rerunning migrations', (t) => {
  const path = join(testDir(t), 'nested', 'sessions.sqlite')
  const first = openRecapStore(path)
  const saved = first.create('owner-a', example)
  first.close()

  const second = openRecapStore(path)
  t.after(() => second.close())
  assert.deepEqual(second.read('owner-a', saved.id), saved)
  assert.equal(second.read('owner-b', saved.id), null)
  assert.equal(second.list('owner-a', 'éléments').length, 1)
})

test('serves the built frontend on recap routes while preserving JSON API responses', async (t) => {
  const dir = testDir(t)
  writeFileSync(join(dir, 'index.html'), '<!doctype html><main>Movemento workspace</main>')
  writeFileSync(join(dir, 'site.css'), 'body {margin: 0}')
  const { origin } = await start(t, { sitePath: dir })

  for (const path of ['/', '/workspace', '/sessions/example', '/privacy']) {
    const response = await fetch(origin + path, { headers: { Accept: 'text/html' } })
    assert.equal(response.status, 200)
    assert.match(await response.text(), /Movemento workspace/)
  }
  assert.equal((await fetch(origin + '/site.css')).status, 200)
  assert.equal((await fetch(origin + '/missing.css')).status, 404)
  const api = await fetch(origin + '/api/not-a-route', { headers: { Accept: 'text/html' } })
  assert.equal(api.status, 404)
  assert.equal((await api.json()).code, 'unknown_endpoint')
  const clip = await fetch(origin + '/api/clip-analysis')
  assert.deepEqual(await clip.json(), { configured: false })
})

test('retains same-origin mutation and ownership checks through the real Vite proxy configuration', async (t) => {
  const root = testDir(t)
  const store = openRecapStore()
  t.after(() => store.close())
  const backend = await start(t, { recapStore: store })
  const apiProxy = viteConfig.server.proxy['/api']
  assert.equal(apiProxy.changeOrigin, false)
  const vite = await createServer({
    configFile: false,
    root,
    cacheDir: join(root, 'vite-cache'),
    optimizeDeps: { noDiscovery: true },
    server: {
      host: '127.0.0.1',
      port: 0,
      proxy: { '/api': { ...apiProxy, target: backend.origin } },
      ws: false,
    },
  })
  t.after(() => vite.close())
  await vite.listen()
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port
  const endpoint = origin + '/api/sessions'
  const post = await fetch(endpoint, {
    method: 'POST',
    headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
    body: JSON.stringify(example),
  })
  assert.equal(post.status, 201, await post.clone().text())
  const cookie = post.headers.get('set-cookie').split(';', 1)[0]
  const saved = await post.json()
  const list = await fetch(endpoint, { headers: { Cookie: cookie } })
  assert.equal(list.status, 200)
  assert.equal((await list.json())[0].id, saved.id)
})
