const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const clockFormatter = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })

export const RECAP_TITLE_LIMIT = 100
export const RECAP_NOTES_LIMIT = 2000

const sources = {
  detector: 'Local tracking',
  marker: 'User marker',
  manual: 'Manual clip',
  timed: 'Timed Auto Describe',
  movement: 'Movement Auto Describe',
  sample: 'Sample clip',
}

export function sourceLabel({ source, kind }) {
  if (Object.hasOwn(sources, source)) return sources[source]
  if (typeof source === 'string' && source) return source
  return Object.hasOwn(sources, kind) ? sources[kind] : 'AI clip'
}

export function formatSessionDate(timestamp) {
  return Number.isFinite(timestamp) ? dateFormatter.format(timestamp) : ''
}

export function formatCapture(startedAt, endedAt) {
  if (!Number.isFinite(startedAt)) return ''
  const start = clockFormatter.format(startedAt)
  return Number.isFinite(endedAt) && endedAt !== startedAt
    ? `${start}–${clockFormatter.format(endedAt)}`
    : start
}

export function elapsedLabel(startedAt, timestamp) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(timestamp)) return '00:00'
  const seconds = Math.max(0, Math.floor((timestamp - startedAt) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')
  const remainder = String(seconds % 60).padStart(2, '0')
  return hours ? `${hours}:${minutes}:${remainder}` : `${minutes}:${remainder}`
}

export function orderEntries(entries) {
  return [...entries].sort((a, b) => a.startedAt - b.startedAt)
}

export async function requestSession(path = '', options = {}) {
  const { body, ...fetchOptions } = options
  const unavailable = 'The session service is unavailable. Make sure the Movemento API is running and try again.'
  let response
  try {
    response = await fetch(`/api/sessions${path}`, {
      ...fetchOptions,
      credentials: 'same-origin',
      ...(body === undefined ? {} : {
        headers: { ...fetchOptions.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error(unavailable, { cause: error })
  }
  if (response.status === 204) return null
  const isJSON = response.headers.get('Content-Type')?.includes('application/json')
  const result = isJSON ? await response.json().catch(() => null) : null
  if (!response.ok || result === null) {
    const error = new Error(result?.error || unavailable)
    error.status = response.status
    throw error
  }
  return result
}

function escapeMarkdown(value) {
  return value.replace(/[\\`*_{}[\]<>#~|!]/g, '\\$&')
}

function isoTime(timestamp) {
  return new Date(timestamp).toISOString()
}

export function recapMarkdown(recap) {
  const lines = [
    `# ${escapeMarkdown(recap.title)}`,
    '',
    `Started ${isoTime(recap.startedAt)}`,
  ]
  if (recap.notes) lines.push('', '## Session notes', '', escapeMarkdown(recap.notes))
  lines.push('', '## Timeline', '')

  for (const entry of orderEntries(recap.entries)) {
    const label = entry.kind === 'ai' ? 'AI description · ' : ''
    const captureTime = !Number.isFinite(entry.endedAt)
      ? isoTime(entry.startedAt)
      : `${isoTime(entry.startedAt)} to ${isoTime(entry.endedAt)}`
    lines.push(
      `### ${elapsedLabel(recap.startedAt, entry.startedAt)} · ${label}${escapeMarkdown(sourceLabel(entry))}`,
      '',
      `Captured ${captureTime}`,
      '',
      escapeMarkdown(entry.text),
    )
    if (entry.correction) {
      lines.push('', '**Presenter note or correction**', '', escapeMarkdown(entry.correction))
    }
    if (entry.observations?.length) {
      lines.push('', '**Observations**', '', ...entry.observations.map((value) => `- ${escapeMarkdown(value)}`))
    }
    if (entry.uncertainty?.length) {
      lines.push('', '**Uncertainty**', '', ...entry.uncertainty.map((value) => `- ${escapeMarkdown(value)}`))
    }
    lines.push('')
  }
  return `${lines.join('\n')}\n`
}

export function recapJSON(recap) {
  return `${JSON.stringify({ ...recap, entries: orderEntries(recap.entries) }, null, 2)}\n`
}

export function recapFileName(title, extension) {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 72)
  return `${slug || 'movemento-recap'}.${extension}`
}
