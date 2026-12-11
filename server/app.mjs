import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import express from 'express'
import {
  ANALYSIS_TIMEOUT_MS,
  ClipAnalysisError,
  safeProviderError,
  validateDescription,
} from './gemini.mjs'
import { createRecapRouter } from './recapRoutes.mjs'
import { clipMimeType, isVideoContainer, MAX_CLIP_BYTES } from './video.mjs'

const route = '/api/clip-analysis'
const parseVideo = promisify(express.raw({ type: () => true, limit: MAX_CLIP_BYTES, inflate: false }))

function errorResponse(response, status, code, error) {
  if (!response.destroyed) response.status(status).json({ error, code })
}

function inputError(error) {
  if (error.type === 'entity.too.large') {
    return new ClipAnalysisError(413, 'too_large', 'The clip exceeds the 10 MiB size limit.')
  }
  if (error.type === 'encoding.unsupported') {
    return new ClipAnalysisError(415, 'unsupported_media', 'Send an uncompressed WebM or MP4 video.')
  }
  return new ClipAnalysisError(400, 'invalid_upload', 'The clip upload could not be read.')
}

async function runUntilAborted(analyze, input) {
  const { signal } = input
  signal.throwIfAborted()
  let rejectAbort
  const aborted = new Promise((_, reject) => {
    rejectAbort = () => reject(signal.reason)
    signal.addEventListener('abort', rejectAbort, { once: true })
  })
  try {
    return await Promise.race([analyze(input), aborted])
  } finally {
    signal.removeEventListener('abort', rejectAbort)
  }
}

export function createClipApp({ analyze, timeoutMs = ANALYSIS_TIMEOUT_MS, recapStore, sitePath } = {}) {
  const app = express()
  const configured = typeof analyze === 'function'
  let busy = false

  app.disable('x-powered-by')
  app.use(route, (request, response, next) => {
    response.set('Cache-Control', 'no-store')
    // Keep this local-only endpoint unavailable through rebinding hostnames.
    if (request.hostname !== 'localhost' && request.hostname !== '127.0.0.1') {
      return errorResponse(response, 403, 'local_only', 'Clip analysis is available on localhost.')
    }
    next()
  })

  app.get(route, (_request, response) => response.json({ configured }))

  app.post(route, async (request, response) => {
    if (!configured) {
      return errorResponse(response, 503, 'not_configured', 'Clip analysis needs server configuration.')
    }
    const mime = clipMimeType(request.get('content-type'))
    if (!mime) {
      return errorResponse(response, 415, 'unsupported_media', 'The clip must be a WebM or MP4 video.')
    }
    if (busy) {
      return errorResponse(response, 409, 'analysis_busy', 'A clip is already being analyzed. Try again when it finishes.')
    }

    busy = true
    let deadline

    try {
      try {
        await parseVideo(request, response)
      } catch (error) {
        throw inputError(error)
      }
      if (response.destroyed) return
      if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
        return errorResponse(response, 400, 'empty_clip', 'The clip is empty. Record another clip first.')
      }
      if (!isVideoContainer(request.body, mime)) {
        return errorResponse(response, 422, 'invalid_video', 'The recording is not a readable WebM or MP4 video. Try recording again.')
      }

      // A browser disconnect does not tell us that Google stopped processing.
      // Keep this slot until the provider operation settles or our deadline expires.
      deadline = AbortSignal.timeout(timeoutMs)
      const description = await runUntilAborted(analyze, { bytes: request.body, mime, signal: deadline })
      if (!response.destroyed) response.json(validateDescription(description))
    } catch (error) {
      if (response.destroyed) return
      const problem = deadline?.aborted ? safeProviderError(deadline.reason) : safeProviderError(error)
      errorResponse(response, problem.status, problem.code, problem.message)
    } finally {
      request.body = undefined
      busy = false
    }
  })

  if (recapStore) app.use('/api/sessions', createRecapRouter(recapStore))
  app.use('/api', (_request, response) => errorResponse(response, 404, 'unknown_endpoint', 'API route not found.'))

  if (sitePath) {
    app.use(express.static(sitePath, { index: false, redirect: false }))
    app.get(/.*/, (request, response, next) => {
      if (extname(request.path) || !request.accepts('html')) return next()
      response.set('Cache-Control', 'no-cache')
      response.sendFile(join(sitePath, 'index.html'))
    })
  }

  return app
}
