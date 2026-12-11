import { createHash, randomBytes } from 'node:crypto'
import express from 'express'

const cookieName = 'movemento_workspace'
const ownerCookie = { httpOnly: true, sameSite: 'strict', path: '/api/sessions', maxAge: 365 * 24 * 60 * 60 * 1_000 }
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const fields = ['title', 'notes', 'entries']
const localHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i
const entryKinds = new Set(['detector', 'marker', 'ai'])
const parseRecap = express.json({ limit: '512kb', inflate: false })

class InvalidRecap extends Error {}

function fail(message) {
  throw new InvalidRecap(message)
}

function error(response, status, message) {
  return response.status(status).json({ error: message })
}

const plainObject = (value) => value && typeof value === 'object' && !Array.isArray(value)

function readText(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string') fail(`${label} must be text.`)
  const trimmed = value.trim()
  if ((!allowEmpty && !trimmed) || trimmed.length > max) {
    fail(`${label} must be ${allowEmpty ? 'at most' : 'between 1 and'} ${max} characters.`)
  }
  return trimmed
}

function readTimestamp(value, label) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) fail(`${label} is invalid.`)
  return value
}

function readLines(value, label, maxItems) {
  if (!Array.isArray(value) || value.length > maxItems) fail(`${label} must contain at most ${maxItems} items.`)
  return value.map((line) => readText(line, label, 500))
}

function readEntry(value) {
  if (!plainObject(value) || !entryKinds.has(value.kind)) {
    fail('Timeline entries must be detector events, markers, or AI descriptions.')
  }

  const entry = {
    id: readText(value.id, 'Timeline entry ID', 120),
    kind: value.kind,
    text: readText(value.text, 'Timeline entry text', 1_200),
    startedAt: readTimestamp(value.startedAt, 'Timeline entry start time'),
  }
  if (value.endedAt != null) {
    entry.endedAt = readTimestamp(value.endedAt, 'Timeline entry end time')
    if (entry.endedAt < entry.startedAt) fail('A timeline entry ends before it starts.')
  }
  if (value.source != null) entry.source = readText(value.source, 'Timeline source', 100, true)
  if (value.observations != null) entry.observations = readLines(value.observations, 'AI observations', 5)
  if (value.uncertainty != null) entry.uncertainty = readLines(value.uncertainty, 'AI uncertainty', 3)
  if (value.correction != null) entry.correction = readText(value.correction, 'Correction', 1_200, true)
  return entry
}

function readEntries(value) {
  if (!Array.isArray(value) || value.length > 250) fail('A recap can include up to 250 timeline entries.')
  const entries = value.map(readEntry)
  if (new Set(entries.map(({ id }) => id)).size !== entries.length) fail('Timeline entry IDs must be unique.')
  return entries.sort((left, right) => left.startedAt - right.startedAt)
}

function readRecap(body, creating) {
  if (!plainObject(body)) fail('Send a recap as a JSON object.')
  if (!creating && !fields.some((field) => Object.hasOwn(body, field))) fail('No recap changes were provided.')

  const recap = {}
  if (creating || Object.hasOwn(body, 'title')) recap.title = readText(body.title, 'Title', 100)
  if (creating || Object.hasOwn(body, 'notes')) recap.notes = readText(creating ? body.notes ?? '' : body.notes, 'Notes', 2_000, true)
  if (creating || Object.hasOwn(body, 'entries')) recap.entries = readEntries(creating ? body.entries ?? [] : body.entries)
  if (creating) recap.startedAt = readTimestamp(body.startedAt, 'Session start time')
  return recap
}

function workspaceKey(request, response, issueCookie = false) {
  let token = (request.get('cookie') || '').match(/(?:^|;\s*)movemento_workspace=([^;]*)/)?.[1]
  if (!tokenPattern.test(token ?? '')) {
    if (!issueCookie) return null
    token = randomBytes(32).toString('base64url')
    response.cookie(cookieName, token, ownerCookie)
  }
  return createHash('sha256').update(token).digest('hex')
}

export function createRecapRouter(store) {
  const router = express.Router()
  const missing = (response) => error(response, 404, 'Saved session not found.')

  router.use((request, response, next) => {
    response.set('Cache-Control', 'no-store')
    const host = request.get('host')
    if (!localHost.test(host ?? '')) return error(response, 403, 'Saved sessions are available on localhost.')

    const site = request.get('sec-fetch-site')
    const origin = request.get('origin')
    const isRead = ['GET', 'HEAD'].includes(request.method)
    if ((site && site !== 'same-origin' && site !== 'none') || ((origin || !isRead) && origin !== `http://${host}`)) {
      return error(response, 403, 'Open Movemento in this browser before modifying a saved session.')
    }
    if (['POST', 'PATCH'].includes(request.method) && !request.is('application/json')) {
      return error(response, 415, 'Send the recap as JSON.')
    }
    next()
  })

  router.param('id', (_request, response, next, id) => {
    if (!uuidPattern.test(id)) return missing(response)
    next()
  })

  router.get('/', (request, response) => {
    const query = request.query.q === undefined ? '' : readText(request.query.q, 'Search', 100, true)
    response.json(store.list(workspaceKey(request, response, true), query))
  })

  router.post('/', parseRecap, (request, response) => {
    const recap = readRecap(request.body, true)
    const result = store.create(workspaceKey(request, response, true), recap)
    response.status(201).json(result)
  })

  router.get('/:id', (request, response) => {
    const result = store.read(workspaceKey(request, response), request.params.id)
    return result ? response.json(result) : missing(response)
  })

  router.patch('/:id', parseRecap, (request, response) => {
    const result = store.update(workspaceKey(request, response), request.params.id, readRecap(request.body, false))
    return result ? response.json(result) : missing(response)
  })

  router.delete('/:id', (request, response) => {
    const removed = store.remove(workspaceKey(request, response), request.params.id)
    return removed ? response.status(204).end() : missing(response)
  })

  router.use((_request, response) => missing(response))
  router.use((problem, _request, response, next) => {
    if (response.headersSent) return next(problem)
    if (problem instanceof InvalidRecap) return error(response, 400, problem.message)
    if (problem.type === 'entity.too.large') return error(response, 413, 'The recap is too large.')
    if (problem.type === 'entity.parse.failed') return error(response, 400, 'The recap contains invalid JSON.')
    if (problem.type === 'encoding.unsupported' || problem.type === 'charset.unsupported') {
      return error(response, 415, 'Send an uncompressed JSON recap.')
    }
    return error(response, 500, 'Saved sessions could not be accessed. Try again.')
  })
  return router
}
