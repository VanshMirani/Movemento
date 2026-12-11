export default function VoiceAnnouncements({ state, onToggle, onSelect, onTest, onStop }) {
  const { supported, enabled, voices, voiceUri, status, error, active } = state

  return (
    <section className="activity-panel voice-panel" aria-labelledby="voice-heading">
      <div className="activity-header">
        <h2 id="voice-heading">
          <label className="skeleton-toggle">
            <input type="checkbox" checked={enabled} onChange={onToggle} disabled={!supported} />
            Voice announcements
          </label>
        </h2>
        <span className="voice-status" role="status" aria-atomic="true" data-status={status}>{status}</span>
      </div>

      <label className="overlay-select voice-select">
        Voice
        <select value={voiceUri} onChange={(event) => onSelect(event.currentTarget.value)} disabled={!supported}>
          {!voiceUri && <option value="">Browser default</option>}
          {voices.map((voice) => (
            <option key={voice.voiceURI} value={voice.voiceURI}>
              {voice.name} ({voice.lang}{voice.localService ? ', local' : ', remote'})
            </option>
          ))}
        </select>
      </label>

      <div className="voice-actions">
        <button className="camera-button camera-button-stop" type="button" onClick={onTest} disabled={!supported}>
          Test voice
        </button>
        {active && (
          <button className="camera-button camera-button-stop" type="button" onClick={onStop}>
            Stop speaking
          </button>
        )}
      </div>

      <div role="alert">
        {error && <p className="voice-error">{error}</p>}
      </div>
    </section>
  )
}
