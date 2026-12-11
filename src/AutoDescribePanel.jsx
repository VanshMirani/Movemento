import { AUTO_DESCRIBE } from './autoDescribeConfig.js'
import { DescriptionContents } from './ClipDescription'

const timedStatus = { off: 'Off', recording: 'Recording', finalizing: 'Finalizing', analyzing: 'Analyzing', waiting: 'Waiting' }
const movementStatus = {
  off: 'Off',
  buffering: 'Buffering locally',
  movement: 'Possible movement detected',
  analyzing: 'Analyzing a selected clip',
  waiting: 'Waiting for the next permitted request',
  finished: 'Session finished',
}
const captureClock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })

function CaptureRange({ startedAt, endedAt }) {
  return (
    <>
      <time dateTime={new Date(startedAt).toISOString()}>{captureClock.format(startedAt)}</time>
      {Number.isFinite(endedAt) && (
        <> to <time dateTime={new Date(endedAt).toISOString()}>{captureClock.format(endedAt)}</time></>
      )}
    </>
  )
}

function unavailableReason(cameraLive, recordingSupported, configuration, manualBusy) {
  if (!recordingSupported) return 'Webcam recording is unavailable in this browser.'
  if (!cameraLive) return 'Start the camera to use Auto Describe.'
  if (configuration !== 'configured') return 'Complete clip analysis setup in Describe this clip.'
  if (manualBusy) return 'Finish the manual recording or analysis before starting Auto Describe.'
  return ''
}

function nextStep({ active, secondsRemaining, status, submitted }, movement) {
  if (!active) return 'Unscheduled'
  if (movement && submitted === AUTO_DESCRIBE.maxSubmissions) return 'Session ends after analysis'
  if (movement && status === 'analyzing') {
    return secondsRemaining > 0 ? `At least ${secondsRemaining} s` : 'After analysis, if a clip is eligible'
  }
  if (Number.isFinite(secondsRemaining)) return `In ${secondsRemaining} s`
  return movement ? 'When a clip qualifies' : 'After this clip is analyzed'
}

export default function AutoDescribePanel({
  auto, onStart, cameraLive, recordingSupported, configuration, manualBusy, voiceSupported, voiceEnabled,
}) {
  const { active, status, submitted, capture, history, reason, skipped, pending, mode: sessionMode } = auto.state
  const selectedMovement = auto.mode === 'movement'
  const movementSession = sessionMode === 'movement'
  const name = (movementSession ? movementStatus[status] : undefined) ?? timedStatus[status]
  const blocked = active ? '' : unavailableReason(cameraLive, recordingSupported, configuration, manualBusy)
  const [latest, ...older] = history

  return (
    <section className="activity-panel auto-panel" aria-labelledby="auto-heading">
      <div className="activity-header">
        <h2 id="auto-heading">Auto Describe</h2>
        <span className="clip-format">{selectedMovement ? 'Movement-selected analysis' : 'Periodic analysis'}</span>
      </div>
      <label className="overlay-select auto-mode">
        Capture mode
        <select value={auto.mode} disabled={active} onChange={(event) => auto.changeMode(event.currentTarget.value)}>
          <option value="timed">Timed</option>
          <option value="movement">When movement happens</option>
        </select>
      </label>
      {active && <p className="auto-note">Stop Auto Describe to change capture mode.</p>}
      <p id="auto-upload-notice" className="auto-note">While enabled, Movemento records short clips and sends them to Google for analysis.</p>
      {selectedMovement && (
        <p id="auto-buffer-notice" className="auto-note">Recent clips are buffered locally. Selected clips containing possible movement are sent to Google within the session limits.</p>
      )}
      <p id="auto-request-limits" className="auto-note">
        {AUTO_DESCRIBE.durationMs / 1000}-second clips, at least {AUTO_DESCRIBE.intervalMs / 1000} seconds between {selectedMovement ? 'analysis submissions' : 'recording starts'},
        up to {AUTO_DESCRIBE.maxSubmissions} submitted analyses per session. Starting authorizes these uploads without individual review.
      </p>

      <div className="clip-actions">
        <button
          type="button"
          className="camera-button camera-button-start"
          onClick={onStart}
          disabled={active || Boolean(blocked)}
          aria-describedby={`auto-upload-notice auto-request-limits${selectedMovement ? ' auto-buffer-notice' : ''}`}
        >
          Start Auto Describe
        </button>
        <button type="button" className="camera-button camera-button-stop" onClick={() => auto.stop()} disabled={!active}>
          Stop Auto Describe
        </button>
        <label className="skeleton-toggle">
          <input
            type="checkbox"
            checked={auto.speakEnabled}
            disabled={!voiceSupported}
            onChange={(event) => auto.changeSpeech(event.currentTarget.checked)}
          />
          Speak new activities
        </label>
      </div>
      {auto.speakEnabled && !voiceEnabled && <p className="auto-note">Enable Voice announcements below to hear new activities.</p>}
      {blocked && <p className="auto-note">{blocked}</p>}
      {reason && <p className="auto-note" role="status">{reason}</p>}

      <dl className="auto-stats">
        <div><dt>Status</dt><dd role="status">{name}</dd></div>
        <div>
          <dt>{movementSession || (!active && selectedMovement) ? 'Next submission' : 'Next recording'}</dt>
          <dd>{nextStep(auto.state, movementSession)}</dd>
        </div>
        <div><dt>Submitted analyses</dt><dd>{submitted}/{AUTO_DESCRIBE.maxSubmissions}</dd></div>
        {(movementSession || selectedMovement) && <div><dt>Skipped candidates</dt><dd>{skipped}</dd></div>}
      </dl>
      {movementSession && pending && status === 'analyzing' && (
        <p className="auto-note">Possible movement detected in a later clip. One candidate is waiting.</p>
      )}
      {(movementSession || selectedMovement) && skipped > 0 && (
        <p className="auto-note">Skipped candidates are clips replaced or expired before submission.</p>
      )}

      {capture && (
        <p className="auto-note">
          {status === 'recording' ? 'Recording started ' : status === 'finalizing' ? 'Finalizing clip recorded ' : 'Analyzing clip recorded '}
          <CaptureRange {...capture} />
        </p>
      )}

      {latest && (
        <section className="clip-result" aria-labelledby="auto-latest-heading">
          <div className="activity-header">
            <h3 id="auto-latest-heading">Latest AI description</h3>
            <span className="auto-note">Recorded <CaptureRange {...latest} /></span>
          </div>
          <DescriptionContents result={latest.description} />
        </section>
      )}

      {older.length > 0 && (
        <section className="auto-history" aria-labelledby="auto-history-heading">
          <h3 id="auto-history-heading">Recent automatic descriptions</h3>
          {older.map((entry) => (
            <details key={entry.id}>
              <summary><CaptureRange {...entry} /> · {entry.description.summary}</summary>
              <DescriptionContents result={entry.description} />
            </details>
          ))}
        </section>
      )}
    </section>
  )
}
