import { useCallback, useEffect, useRef, useState } from 'react'
import { mergeRecapEntries } from './recapDraft.js'
import { requestSession } from './recapData.js'

export function useSessionRecap() {
  const [draft, setDraft] = useState(() => ({ title: '', notes: '', startedAt: Date.now(), entries: [] }))
  const [saved, setSaved] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const activeRequest = useRef(null)
  const nextMarkerId = useRef(0)

  useEffect(() => () => {
    activeRequest.current?.abort()
    activeRequest.current = null
  }, [])

  const add = useCallback((entries) => {
    if (!entries.length) return
    setDraft((previous) => ({ ...previous, entries: mergeRecapEntries(previous.entries, entries) }))
  }, [])

  function markMoment() {
    add([{
      id: `marker-${++nextMarkerId.current}`,
      kind: 'marker',
      source: 'marker',
      text: 'Marked moment',
      startedAt: Date.now(),
    }])
  }

  function updateText(field, text) {
    setDraft((previous) => ({ ...previous, [field]: text }))
  }

  function correctEntry(id, correction) {
    setDraft((previous) => ({
      ...previous,
      entries: previous.entries.map((entry) => entry.id === id ? { ...entry, correction } : entry),
    }))
  }

  async function save() {
    if (activeRequest.current || !draft.title.trim()) return

    const request = new AbortController()
    activeRequest.current = request
    setSaving(true)
    setError('')
    const { title, notes, entries, startedAt } = draft
    try {
      const result = await requestSession(saved ? `/${encodeURIComponent(saved.id)}` : '', {
        method: saved ? 'PATCH' : 'POST',
        body: saved ? { title, notes, entries } : { title, notes, entries, startedAt },
        signal: request.signal,
      })
      if (activeRequest.current === request) setSaved({ id: result.id, draft })
    } catch (failure) {
      if (activeRequest.current === request) {
        if (failure.status === 404 && saved) {
          setSaved(null)
          setError('The saved copy is unavailable. Select Save recap to create a new copy.')
        } else {
          setError(failure.message)
        }
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setSaving(false)
      }
    }
  }

  return {
    draft, savedId: saved?.id, savedCurrent: saved?.draft === draft, saving, error,
    add, markMoment, updateText, correctEntry, save,
  }
}
