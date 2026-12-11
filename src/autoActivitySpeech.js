import { AUTO_DESCRIBE } from './autoDescribeConfig.js'

const fillerWords = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'person', 'someone', 'individual', 'subject',
  'he', 'she', 'they', 'it', 'their', 'his', 'her', 'then', 'and', 'of', 'this', 'that',
])

function activityWords(text) {
  const phrases = text.toLowerCase().normalize('NFKC')
    .replace(/\b(?:picks?|picked|picking) up\b/g, 'lift')
    .replace(/\b(?:puts?|putting|sets?|setting) (?:it )?down\b/g, 'place down')
  return (phrases.match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !fillerWords.has(word))
    .map((word) => {
      if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3).replace(/(.)\1$/, '$1')
      if (word.length > 4 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
      return word
    })
    .join(' ')
}

function signature(description) {
  const observations = description.observations.map(activityWords).filter(Boolean)
  return (observations.length ? observations : [activityWords(description.summary)]).join(' | ')
}

function shorten(text, limit) {
  const value = text.trim()
  if (value.length <= limit) return value
  const end = value.lastIndexOf(' ', limit)
  return `${value.slice(0, end > 0 ? end : limit)}…`
}

function briefDescription({ summary, uncertainty }) {
  const brief = shorten(summary, 230)
  return uncertainty.length ? `${brief} Uncertainty: ${shorten(uncertainty[0], 135)}` : brief
}

export function createAutoActivitySpeech(speak, {
  now = () => performance.now(),
  minimumIntervalMs = AUTO_DESCRIBE.speechRateLimitMs,
  movementMaxAgeMs = AUTO_DESCRIBE.movementSpeechMaxAgeMs,
} = {}) {
  let lastSession = null
  let lastSignature = ''
  let lastOfferedAt = -Infinity

  return (entry, scope) => {
    if (entry.sessionId !== lastSession) {
      lastSession = entry.sessionId
      lastSignature = ''
      lastOfferedAt = -Infinity
    }

    const isMovement = entry.mode === 'movement'
    if (isMovement && (!Number.isFinite(entry.captureAgeMs) || entry.captureAgeMs > movementMaxAgeMs)) return false

    const current = signature(entry.description)
    const time = now()
    if (!current || current === lastSignature || time - lastOfferedAt < minimumIntervalMs) return false

    const text = briefDescription(entry.description)
    if (!speak(isMovement ? `Here is what the selected clip shows. ${text}` : text, scope)) return false

    lastSignature = current
    lastOfferedAt = time
    return true
  }
}
