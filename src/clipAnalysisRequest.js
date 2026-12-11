export const clipAnalysisEndpoint = '/api/clip-analysis'
const browserTimeoutMs = 40_000

class ClipAnalysisError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

function isDescription(value) {
  return typeof value?.summary === 'string' && value.summary.trim().length > 0
    && Array.isArray(value.observations) && value.observations.every((item) => typeof item === 'string')
    && Array.isArray(value.uncertainty) && value.uncertainty.every((item) => typeof item === 'string')
}

export function createClipAnalysisRequest({ request = fetch, timers = globalThis, timeoutMs = browserTimeoutMs } = {}) {
  let controller = null

  async function run(clip, { signal: callerSignal, onSubmit } = {}) {
    callerSignal?.throwIfAborted()
    if (controller) throw new ClipAnalysisError('A clip is already being analyzed. Try again when it finishes.', 'analysis_busy')

    const owned = new AbortController()
    controller = owned
    const { signal } = owned
    const abortFromCaller = () => owned.abort(callerSignal.reason)
    callerSignal?.addEventListener('abort', abortFromCaller, { once: true })
    const timeout = timers.setTimeout(() => {
      owned.abort(new ClipAnalysisError('Clip analysis timed out. Try again.', 'timeout'))
    }, timeoutMs)

    let rejectAbort
    const aborted = new Promise((_, reject) => {
      rejectAbort = () => reject(signal.reason)
      signal.addEventListener('abort', rejectAbort, { once: true })
    })

    async function send() {
      let response
      try {
        const sent = request(clipAnalysisEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': clip.mimeType },
          body: clip.blob,
          signal,
        })
        onSubmit?.()
        response = await sent
      } catch {
        signal.throwIfAborted()
        throw new ClipAnalysisError(
          'Could not reach the clip analysis server. Check that npm run api is running and try again.',
          'server_unavailable',
        )
      }

      const body = await response.json().catch(() => null)
      signal.throwIfAborted()
      if (!response.ok) {
        const error = typeof body?.error === 'string' && body.error
          ? body.error : 'The analysis server could not process this clip. Try again.'
        throw new ClipAnalysisError(error, body?.code)
      }
      if (!isDescription(body)) {
        throw new ClipAnalysisError('The server returned an invalid clip description. Try again.', 'invalid_response')
      }
      return body
    }

    try {
      return await Promise.race([aborted, send()])
    } finally {
      timers.clearTimeout(timeout)
      callerSignal?.removeEventListener('abort', abortFromCaller)
      signal.removeEventListener('abort', rejectAbort)
      if (controller === owned) controller = null
    }
  }

  return {
    run,
    isBusy: () => controller !== null,
    cancel() { controller?.abort() },
  }
}
