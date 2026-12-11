export const RECAP_ENTRY_LIMIT = 200

export function mergeRecapEntries(previous, additions) {
  const byId = new Map(previous.map((entry) => [entry.id, entry]))
  for (const entry of additions) {
    const correction = byId.get(entry.id)?.correction
    byId.set(entry.id, correction ? { ...entry, correction } : entry)
  }
  return [...byId.values()]
    .sort((left, right) => left.startedAt - right.startedAt)
    .slice(-RECAP_ENTRY_LIMIT)
}

export function detectorRecapEntry(event) {
  return {
    id: `detector-${event.id}`,
    kind: 'detector',
    source: 'detector',
    text: event.action === 'wave' && event.side ? `${event.label} · ${event.side} arm` : event.label,
    startedAt: Date.parse(event.timestamp),
  }
}

export function descriptionRecapEntry(id, source, { startedAt, endedAt }, description) {
  return {
    id: `${source}-${id}`,
    kind: 'ai',
    source,
    text: description.summary,
    startedAt,
    endedAt,
    observations: description.observations,
    uncertainty: description.uncertainty,
  }
}
