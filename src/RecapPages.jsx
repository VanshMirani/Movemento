import { useEffect, useRef, useState } from 'react'
import {
  elapsedLabel,
  formatCapture,
  formatSessionDate,
  orderEntries,
  RECAP_NOTES_LIMIT,
  RECAP_TITLE_LIMIT,
  recapFileName,
  recapJSON,
  recapMarkdown,
  requestSession,
  sourceLabel,
} from './recapData.js'
import './recapPages.css'

const correctionLimit = 1000
const sessionPath = (id) => `/${encodeURIComponent(id)}`
const sessionHref = (id) => `/sessions${sessionPath(id)}`

function useRecapResource(path) {
  const [attempt, setAttempt] = useState(0)
  const requestKey = `${attempt}:${path}`
  const [response, setResponse] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    requestSession(path, { signal: controller.signal }).then(
      (value) => {
        if (!controller.signal.aborted) setResponse({ requestKey, value })
      },
      (error) => {
        if (!controller.signal.aborted) setResponse({ requestKey, error })
      },
    )
    return () => controller.abort()
  }, [path, requestKey])

  return {
    value: response?.requestKey === requestKey ? response.value : null,
    error: response?.requestKey === requestKey ? response.error : null,
    retry: () => setAttempt((value) => value + 1),
  }
}

function PageNotice({ children, heading, action, live = false }) {
  return (
    <div className="recap-notice" role={live ? 'status' : undefined}>
      <h2>{heading}</h2>
      {children}
      {action}
    </div>
  )
}

function ResourceNotice({ error, retry, detail = false }) {
  if (!error) return <PageNotice heading={detail ? 'Opening recap…' : 'Loading sessions…'} live />
  if (detail && error.status === 404) {
    return (
      <PageNotice heading="Recap unavailable" action={<a className="recap-button" href="/sessions">Back to sessions</a>}>
        <p>This recap may have been deleted or saved in a different browser profile.</p>
      </PageNotice>
    )
  }
  return (
    <PageNotice
      heading={detail ? 'Could not open this recap' : 'Could not load sessions'}
      action={<button className="recap-button" type="button" onClick={retry}>Try again</button>}
      live
    >
      <p>{error.message}</p>
    </PageNotice>
  )
}

function CaptureTime({ entry }) {
  return (
    <time dateTime={new Date(entry.startedAt).toISOString()}>
      {formatCapture(entry.startedAt, entry.endedAt)}
    </time>
  )
}

function CorrectionEditor({ entry, onSave, onClose }) {
  const [value, setValue] = useState(entry.correction ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      await onSave(entry.id, value.trim())
      onClose()
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
    } finally {
      busy.current = false
    }
  }

  return (
    <form className="recap-correction-form" onSubmit={submit}>
      <label>
        Presenter note or correction
        <textarea
          value={value}
          rows={3}
          maxLength={correctionLimit}
          autoFocus
          onChange={(event) => setValue(event.target.value)}
          placeholder="Clarify what happened in this clip"
        />
      </label>
      {error && <p className="recap-error" role="alert">{error}</p>}
      <div className="recap-actions">
        <button className="recap-button recap-button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save note'}</button>
        <button className="recap-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
      </div>
    </form>
  )
}

export function RecapTimeline({ entries, startedAt, onCorrection, emptyMessage = 'No moments have been added yet.' }) {
  const [editingId, setEditingId] = useState(null)
  const returnFocus = useRef(null)
  useEffect(() => {
    if (editingId === null && returnFocus.current) {
      returnFocus.current.focus()
      returnFocus.current = null
    }
  }, [editingId])
  if (entries.length === 0) return <p className="recap-timeline-empty">{emptyMessage}</p>

  return (
    <ol className="recap-timeline">
      {orderEntries(entries).map((entry) => (
        <li className={`recap-moment recap-moment-${entry.kind}`} key={entry.id}>
          <span className="recap-elapsed" aria-label={`Elapsed time ${elapsedLabel(startedAt, entry.startedAt)}`}>
            {elapsedLabel(startedAt, entry.startedAt)}
          </span>
          <div className="recap-moment-content">
            <div className="recap-moment-meta">
              <span className={`recap-source recap-source-${entry.kind}`}>{entry.kind === 'ai' ? 'AI · ' : ''}{sourceLabel(entry)}</span>
              <CaptureTime entry={entry} />
            </div>
            <p className="recap-moment-text">{entry.text}</p>
            {entry.observations?.length > 0 && (
              <ul className="recap-observations">
                {entry.observations.map((value, index) => <li key={index}>{value}</li>)}
              </ul>
            )}
            {entry.uncertainty?.length > 0 && (
              <div className="recap-uncertainty">
                <strong>Uncertainty</strong>
                <ul>{entry.uncertainty.map((value, index) => <li key={index}>{value}</li>)}</ul>
              </div>
            )}
            {entry.correction && (
              <div className="recap-correction"><strong>Presenter note or correction</strong><p>{entry.correction}</p></div>
            )}
            {entry.kind === 'ai' && onCorrection && (
              <>
                <button
                  hidden={editingId === entry.id}
                  className="recap-text-button"
                  type="button"
                  onClick={(event) => {
                    returnFocus.current = event.currentTarget
                    setEditingId(entry.id)
                  }}
                >
                  {entry.correction ? 'Edit note' : 'Add note or correction'}
                </button>
                {editingId === entry.id && <CorrectionEditor entry={entry} onSave={onCorrection} onClose={() => setEditingId(null)} />}
              </>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

function SessionCard({ recap }) {
  return (
    <li className="recap-session-card">
      <a href={sessionHref(recap.id)}>
        <div className="recap-card-top">
          <time dateTime={new Date(recap.startedAt).toISOString()}>{formatSessionDate(recap.startedAt)}</time>
          <span aria-hidden="true">↗</span>
        </div>
        <h2>{recap.title}</h2>
        <p>{recap.entryCount === 1 ? '1 captured moment' : `${recap.entryCount} captured moments`}</p>
      </a>
    </li>
  )
}

export function SessionsPage() {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const resource = useRecapResource(search ? `?q=${encodeURIComponent(search)}` : '')
  const sessions = resource.value

  function searchSessions(event) {
    event.preventDefault()
    setSearch(query.trim())
  }

  function clearSearch() {
    setQuery('')
    setSearch('')
  }

  return (
    <main id="main-content" className="recap-page" aria-labelledby="sessions-heading">
      <div className="recap-page-intro">
        <div>
          <h1 id="sessions-heading">Saved recaps<span>.</span></h1>
          <p>Find and revisit the moments you saved from a demonstration. <a href="/tutorial">Watch the video tutorial</a> to see how a recap helps someone follow a task.</p>
        </div>
        <a className="recap-button recap-button-primary" href="/workspace">Open workspace <span aria-hidden="true">↗</span></a>
      </div>
      <form className="recap-search" role="search" aria-label="Search saved recaps" onSubmit={searchSessions}>
        <label htmlFor="recap-title-search">Search by title</label>
        <div>
          <input id="recap-title-search" type="search" maxLength={RECAP_TITLE_LIMIT} placeholder="Find a session…" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button className="recap-button" type="submit">Search</button>
        </div>
      </form>
      {sessions === null ? <ResourceNotice error={resource.error} retry={resource.retry} /> : sessions.length > 0 ? (
        <>
          <p className="recap-result-count" role="status">{sessions.length === 1 ? '1 recap' : `${sessions.length} recaps`}{search && ` matching “${search}”`}</p>
          <ul className="recap-card-grid">{sessions.map((recap) => <SessionCard key={recap.id} recap={recap} />)}</ul>
        </>
      ) : search ? (
        <PageNotice heading="No matching recaps" action={<button className="recap-button" type="button" onClick={clearSearch}>Clear search</button>}>
          <p>Try a different session title.</p>
        </PageNotice>
      ) : (
        <PageNotice heading="Your first recap starts in the workspace" action={<a className="recap-button" href="/sample">Explore a sample recap</a>}>
          <p>Mark a moment in a demonstration and save it here to review or share later.</p>
        </PageNotice>
      )}
    </main>
  )
}

function exportRecap(recap, extension) {
  const markdown = extension === 'md'
  const data = markdown ? recapMarkdown(recap) : recapJSON(recap)
  const mimeType = markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8'
  const url = URL.createObjectURL(new Blob([data], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = recapFileName(recap.title, extension)
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function RecapEditor({ recap, onSave, onClose }) {
  const [title, setTitle] = useState(recap.title)
  const [notes, setNotes] = useState(recap.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (busy.current || !title.trim()) return
    setSaving(true)
    setError('')
    busy.current = true
    try {
      await onSave({ title: title.trim(), notes: notes.trim() })
      onClose()
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
    } finally {
      busy.current = false
    }
  }

  return (
    <form className="recap-editor" onSubmit={submit}>
      <label>
        Session title
        <input value={title} autoFocus onChange={(event) => setTitle(event.target.value)} maxLength={RECAP_TITLE_LIMIT} required />
      </label>
      <label>
        Session notes
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={4} maxLength={RECAP_NOTES_LIMIT} />
      </label>
      {error && <p className="recap-error" role="alert">{error}</p>}
      <div className="recap-actions">
        <button className="recap-button recap-button-primary" type="submit" disabled={!title.trim() || saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        <button className="recap-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
      </div>
    </form>
  )
}

function DeleteRecap({ recap }) {
  const dialog = useRef(null)
  const busy = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  async function removeRecap(event) {
    event.preventDefault()
    if (busy.current) return
    busy.current = true
    setDeleting(true)
    setError('')
    try {
      await requestSession(sessionPath(recap.id), { method: 'DELETE' })
      window.location.assign('/sessions')
    } catch (failure) {
      busy.current = false
      setDeleting(false)
      setError(failure.message)
    }
  }

  return (
    <>
      <button className="recap-text-button recap-delete-control" type="button" onClick={() => { setError(''); dialog.current?.showModal() }}>
        Delete recap
      </button>
      <dialog
        className="recap-dialog"
        ref={dialog}
        aria-labelledby="delete-recap-title"
        aria-describedby="delete-recap-description"
        onCancel={(event) => { if (busy.current) event.preventDefault() }}
      >
        <h2 id="delete-recap-title">Delete this recap?</h2>
        <p id="delete-recap-description">“{recap.title}” and its saved timeline will be removed from this workspace.</p>
        {error && <p className="recap-error" role="alert">{error}</p>}
        <form className="recap-actions" onSubmit={removeRecap}>
          <button className="recap-button" type="button" disabled={deleting} onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="recap-button recap-button-danger" type="submit" disabled={deleting}>{deleting ? 'Deleting…' : 'Delete recap'}</button>
        </form>
      </dialog>
    </>
  )
}

function RecapSheet({ recap, print, sample = false, onCorrection }) {
  const momentCount = recap.entries.length
  return (
    <article className={`recap-sheet${print ? ' recap-print-sheet' : ''}`}>
      <div className="recap-sheet-heading">
        <div>
          {sample && <p className="recap-sample-label">Sample demonstration</p>}
          <h1>{recap.title}<span>.</span></h1>
          <p><time dateTime={new Date(recap.startedAt).toISOString()}>{formatSessionDate(recap.startedAt)}</time> · {momentCount} {momentCount === 1 ? 'moment' : 'moments'}</p>
        </div>
        {sample && <a className="recap-button recap-button-primary" href="/workspace">Open workspace <span aria-hidden="true">↗</span></a>}
      </div>
      {sample && <p className="recap-sample-intro">Explore a prepared workshop recap. Each example shows where the text came from and when it was captured.</p>}
      {recap.notes && <div className="recap-sheet-notes"><h2>Session notes</h2><p>{recap.notes}</p></div>}
      <section className="recap-sheet-timeline" aria-labelledby="recap-timeline-title">
        <h2 id="recap-timeline-title">Timeline</h2>
        <RecapTimeline entries={recap.entries} startedAt={recap.startedAt} onCorrection={onCorrection} />
      </section>
    </article>
  )
}

function SavedRecap({ value, print }) {
  const [recap, setRecap] = useState(value)
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState('')
  const updating = useRef(false)
  const editButton = useRef(null)

  function closeEditor() {
    setEditing(false)
    editButton.current?.focus()
  }

  async function updateRecap(changes, message) {
    if (updating.current) throw new Error('A change is being saved. Try again in a moment.')
    updating.current = true
    try {
      const next = await requestSession(sessionPath(recap.id), { method: 'PATCH', body: changes })
      setRecap(next)
      setStatus(message)
    } finally {
      updating.current = false
    }
  }

  function updateCorrection(id, correction) {
    const entries = recap.entries.map((entry) => entry.id === id ? { ...entry, correction } : entry)
    return updateRecap({ entries }, 'Timeline note saved.')
  }

  return (
    <>
      <div className="recap-detail-toolbar">
        <a className="recap-back" href={print ? sessionHref(recap.id) : '/sessions'}>← {print ? 'Back to recap' : 'Saved recaps'}</a>
        <div className="recap-actions">
          {print ? (
            <button className="recap-button recap-button-primary" type="button" onClick={() => window.print()}>Print recap</button>
          ) : (
            <>
              <a className="recap-button" href={`${sessionHref(recap.id)}/print`}>Print view</a>
              <button className="recap-button" type="button" onClick={() => exportRecap(recap, 'md')}>Export Markdown</button>
              <button className="recap-button" type="button" onClick={() => exportRecap(recap, 'json')}>Export JSON</button>
            </>
          )}
        </div>
      </div>
      {!print && (
        <div className="recap-detail-tools">
          <button ref={editButton} className="recap-text-button" type="button" onClick={() => setEditing((open) => !open)} aria-expanded={editing}>Edit title and notes</button>
          <DeleteRecap recap={recap} />
        </div>
      )}
      {status && <p className="recap-status" role="status">{status}</p>}
      {!print && editing && (
        <RecapEditor recap={recap} onSave={(fields) => updateRecap(fields, 'Session details saved.')} onClose={closeEditor} />
      )}
      <RecapSheet recap={recap} print={print} onCorrection={print ? undefined : updateCorrection} />
    </>
  )
}

export function SessionDetailPage({ id, print = false }) {
  const resource = useRecapResource(sessionPath(id))
  return (
    <main id="main-content" className={`recap-page recap-detail-page${print ? ' recap-print-page' : ''}`}>
      {resource.value
        ? <SavedRecap key={id} value={resource.value} print={print} />
        : <ResourceNotice error={resource.error} retry={resource.retry} detail />}
    </main>
  )
}

const sampleTime = Date.UTC(2026, 10, 24, 10, 30)
const sampleRecap = {
  title: 'Assembling a tabletop stand',
  startedAt: sampleTime,
  notes: 'The presenter assembles a small stand in three steps. Follow the order of the parts and use the markers to revisit each step.',
  entries: [
    {
      id: 'sample-marker',
      kind: 'marker',
      source: 'marker',
      text: 'Parts laid out on the table',
      startedAt: sampleTime + 6000,
    },
    {
      id: 'sample-clip-one',
      kind: 'ai',
      source: 'sample',
      text: 'The presenter slides the upright into the opening in the base and steadies it with one hand.',
      observations: ['The base stays flat on the table.', 'The upright is held briefly before the presenter reaches for the next part.'],
      uncertainty: ['The connection is partly hidden behind the presenter’s hand.'],
      startedAt: sampleTime + 18000,
      endedAt: sampleTime + 24000,
    },
    {
      id: 'sample-clip-two',
      kind: 'ai',
      source: 'sample',
      text: 'The presenter rests the top plate on the support and presses it into position.',
      correction: 'The plate is held by two tabs underneath.',
      startedAt: sampleTime + 42000,
      endedAt: sampleTime + 48000,
    },
    {
      id: 'sample-detector',
      kind: 'detector',
      source: 'detector',
      text: 'Right hand raised',
      startedAt: sampleTime + 57000,
    },
  ],
}

export function SamplePage() {
  return (
    <main id="main-content" className="recap-page recap-detail-page">
      <div className="recap-detail-toolbar">
        <a className="recap-back" href="/">← Movemento home</a>
      </div>
      <RecapSheet recap={sampleRecap} sample />
    </main>
  )
}
