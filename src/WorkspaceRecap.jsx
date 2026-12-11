import { RecapTimeline } from './RecapPages.jsx'
import { RECAP_NOTES_LIMIT, RECAP_TITLE_LIMIT } from './recapData.js'

export default function WorkspaceRecap({ recap }) {
  const { draft, savedId, savedCurrent, saving, error } = recap

  return (
    <aside className="workspace-recap" aria-labelledby="workspace-recap-heading">
      <div className="workspace-recap-top">
        <h2 id="workspace-recap-heading">Session timeline</h2>
        <span className="workspace-recap-count" aria-live="polite">{draft.entries.length} {draft.entries.length === 1 ? 'entry' : 'entries'}</span>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void recap.save() }}>
        <label htmlFor="workspace-session-title">Session title</label>
        <input
          id="workspace-session-title" required maxLength={RECAP_TITLE_LIMIT} placeholder="e.g. Setting up a tripod"
          value={draft.title} onChange={(event) => recap.updateText('title', event.currentTarget.value)}
        />
        <div className="workspace-recap-actions">
          <button className="site-button" type="button" onClick={recap.markMoment}>
            <span className="workspace-marker-icon" aria-hidden="true">+</span> Mark moment
          </button>
          <button className="site-button site-button-primary" type="submit" disabled={saving || savedCurrent || !draft.title.trim()}>
            {saving ? 'Saving…' : 'Save recap'}
          </button>
        </div>

        {error && <p className="workspace-recap-error" role="alert">Could not save recap. {error}</p>}
        {savedId && (
          <div className="workspace-recap-saved">
            <span role="status">{savedCurrent ? 'Recap saved.' : 'Unsaved changes.'}</span>
            <a href={`/sessions/${encodeURIComponent(savedId)}`}>Open saved recap <span aria-hidden="true">↗</span></a>
          </div>
        )}

        <label htmlFor="workspace-session-notes">Notes</label>
        <textarea
          id="workspace-session-notes" rows={2} maxLength={RECAP_NOTES_LIMIT} placeholder="Add context for someone following along"
          value={draft.notes} onChange={(event) => recap.updateText('notes', event.currentTarget.value)}
        />
      </form>

      <div className="workspace-recap-entries" role="region" aria-label="Timeline entries" tabIndex={draft.entries.length ? 0 : undefined}>
        <RecapTimeline
          entries={draft.entries}
          startedAt={draft.startedAt}
          onCorrection={recap.correctEntry}
          emptyMessage="Mark a moment to begin. Local activity and clip descriptions appear here as they happen."
        />
      </div>
    </aside>
  )
}
