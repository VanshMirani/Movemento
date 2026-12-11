import { actionLabels, postureLabels } from './observationLabels'

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })

export function CurrentAction({ status }) {
  return (
    <div className="activity-current">
      <h3>Current action</h3>
      <div className="action-status" data-state={status} role="status" aria-atomic="true">
        <span>{actionLabels[status]}</span>
        {status === 'insufficient' && <p>Show your shoulders, elbow, and wrist.</p>}
      </div>
    </div>
  )
}

export function PostureStatus({ status }) {
  return (
    <div className="activity-current">
      <h3>Posture</h3>
      <div className="posture-status" role="status" aria-label="Posture" aria-atomic="true">
        {postureLabels[status]}
      </div>
    </div>
  )
}

export default function Activity({ events, onClear }) {
  return (
    <section className="activity-panel" aria-labelledby="activity-heading">
      <div className="activity-header">
        <h2 id="activity-heading">Activity history</h2>
        <button className="camera-button camera-button-stop" type="button" onClick={onClear} disabled={!events.length}>
          Clear history
        </button>
      </div>
      {events.length ? (
        <ol className="activity-events" aria-label="Recognized activities">
          {events.map((event) => (
            <li key={event.id}>
              <span>{event.label}{event.action === 'wave' && event.side && <span className="activity-side"> · {event.side} arm</span>}</span>
              <time dateTime={event.timestamp}>{clock.format(new Date(event.timestamp))}</time>
            </li>
          ))}
        </ol>
      ) : <p className="activity-empty">No activities yet.</p>}
    </section>
  )
}
