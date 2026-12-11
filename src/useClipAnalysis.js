import { useCallback, useEffect, useRef, useState } from 'react'
import { clipAnalysisEndpoint, createClipAnalysisRequest } from './clipAnalysisRequest.js'

const idle = { status: 'idle', result: null, error: '' }
const configurationTimeoutMs = 4000

export function useClipAnalysis() {
  const [configuration, setConfiguration] = useState('checking')
  const [analysis, setAnalysis] = useState(idle)
  const [transport] = useState(() => createClipAnalysisRequest())
  const configRef = useRef(null)
  const manualRef = useRef(null)

  const probeConfiguration = useCallback(async () => {
    configRef.current?.abort()
    const request = new AbortController()
    configRef.current = request
    const timeout = window.setTimeout(() => request.abort(), configurationTimeoutMs)
    try {
      const response = await fetch(clipAnalysisEndpoint, { signal: request.signal, cache: 'no-store' })
      const body = await response.json()
      if (configRef.current !== request) return
      if (!response.ok || typeof body?.configured !== 'boolean') throw new Error('Invalid server status')
      setConfiguration(body.configured ? 'configured' : 'unconfigured')
    } catch {
      if (configRef.current === request) setConfiguration('unavailable')
    } finally {
      window.clearTimeout(timeout)
      if (configRef.current === request) configRef.current = null
    }
  }, [])

  useEffect(() => {
    let mounted = true
    queueMicrotask(() => {
      if (mounted) probeConfiguration()
    })
    return () => {
      mounted = false
      configRef.current?.abort()
      configRef.current = null
      manualRef.current?.abort()
      manualRef.current = null
      transport.cancel()
    }
  }, [probeConfiguration, transport])

  const analyzeClip = useCallback(async (clip, options) => {
    try {
      return await transport.run(clip, options)
    } catch (error) {
      if (error.code === 'not_configured' && !options?.signal?.aborted) setConfiguration('unconfigured')
      throw error
    }
  }, [transport])

  const reset = useCallback(() => {
    const request = manualRef.current
    manualRef.current = null
    request?.abort()
    setAnalysis(idle)
  }, [])

  function checkConfiguration() {
    setConfiguration('checking')
    probeConfiguration()
  }

  async function describe(clip) {
    if (!clip || configuration !== 'configured' || manualRef.current || transport.isBusy()) return

    const request = new AbortController()
    manualRef.current = request
    setAnalysis({ status: 'loading', result: null, error: '' })
    try {
      const result = await analyzeClip(clip, { signal: request.signal })
      if (manualRef.current !== request) return
      setAnalysis({ status: 'success', result, error: '' })
      return result
    } catch (error) {
      if (manualRef.current === request) setAnalysis({ status: 'error', result: null, error: error.message })
    } finally {
      if (manualRef.current === request) manualRef.current = null
    }
  }

  return { configuration, analysis, describe, checkConfiguration, reset, analyzeClip, isBusy: transport.isBusy }
}
