import { CLIP_DURATION_MS } from './clipLimits.js'

export const AUTO_DESCRIBE = Object.freeze({
  durationMs: CLIP_DURATION_MS,
  intervalMs: 20_000,
  maxSubmissions: 5,
  historyLimit: 10,
  candidateMaxAgeMs: 30_000,
  movementSpeechMaxAgeMs: 30_000,
  speechRateLimitMs: 12_000,
})
