const configurationLabels = {
  checking: 'Checking clip analysis setup…',
  unconfigured: 'Clip analysis needs server configuration.',
  unavailable: 'The clip analysis server is unavailable. Start it with npm run api.',
}

export function DescriptionContents({ result }) {
  return (
    <>
      <p>{result.summary}</p>
      {result.observations.length > 0 && (
        <ul className="clip-observations">
          {result.observations.map((item, index) => <li key={index}>{item}</li>)}
        </ul>
      )}
      {result.uncertainty.length > 0 && (
        <div className="clip-uncertainty">
          <h4>Uncertainty</h4>
          <ul>{result.uncertainty.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      )}
    </>
  )
}

export default function ClipDescription({
  cameraLive, recorder, cloud, autoActive, canReadAloud, onRecord, onDelete, onReadAloud, onDescribe,
}) {
  const { supported, state, clip, secondsRemaining, error } = recorder
  const { configuration, analysis, checkConfiguration } = cloud
  const recording = state === 'recording'
  const finalizing = state === 'finalizing'
  const loading = analysis.status === 'loading'
  const result = analysis.result

  return (
    <section className="activity-panel clip-panel" aria-labelledby="clip-heading">
      <div className="activity-header">
        <h2 id="clip-heading">Describe this clip</h2>
        <span className="clip-format">{clip ? `${(clip.durationMs / 1000).toFixed(1)} s clip` : 'Up to 6 seconds'}</span>
      </div>

      <div className="clip-actions">
        {recording ? (
          <button className="camera-button camera-button-stop" type="button" onClick={recorder.stop}>
            Stop recording
          </button>
        ) : (
          <button className="camera-button camera-button-stop" type="button" onClick={onRecord} disabled={!cameraLive || !supported || finalizing || autoActive}>
            {clip ? 'Record again' : 'Record clip'}
          </button>
        )}
        {clip && (
          <button className="camera-button camera-button-stop" type="button" onClick={onDelete}>
            Delete clip
          </button>
        )}
        <span className="clip-hint" role="status">
          {recording && `Recording · ${secondsRemaining} s remaining`}
          {finalizing && 'Preparing the recording…'}
          {!cameraLive && !clip && supported && !recording && !finalizing && 'Start the camera to record a clip.'}
          {!supported && 'Webcam recording is unavailable in this browser.'}
        </span>
      </div>

      {autoActive && <p className="clip-hint auto-note">Stop Auto Describe to record or analyze a clip manually.</p>}
      {error && <p className="clip-error" role="alert">{error}</p>}
      {clip && (
        <video className="clip-playback" key={clip.url} src={clip.url} controls playsInline preload="metadata" aria-label="Recorded clip playback" />
      )}

      <div className="clip-cloud">
        <p id="clip-upload-note">Selecting Describe this clip sends the recording to Google Gemini for analysis.</p>
        {configuration !== 'configured' && <p role="status">{configurationLabels[configuration]}</p>}
        <div className="clip-actions">
          <button
            className="camera-button camera-button-start"
            type="button"
            aria-describedby="clip-upload-note"
            onClick={() => onDescribe(clip)}
            disabled={!clip || configuration !== 'configured' || loading || autoActive}
          >
            Describe this clip
          </button>
          {(configuration === 'unconfigured' || configuration === 'unavailable') && (
            <button className="camera-button camera-button-stop" type="button" onClick={checkConfiguration}>
              Check setup
            </button>
          )}
          <span role="status">{loading ? 'Analyzing clip…' : result ? 'Description ready' : ''}</span>
        </div>

        {analysis.error && <p className="clip-error" role="alert">{analysis.error}</p>}
        {result && (
          <section className="clip-result" aria-labelledby="description-heading">
            <div className="activity-header">
              <h3 id="description-heading">AI clip description</h3>
              <button className="camera-button camera-button-stop" type="button" onClick={() => onReadAloud(result)} disabled={!canReadAloud}>
                Read aloud
              </button>
            </div>
            <DescriptionContents result={result} />
          </section>
        )}
      </div>
    </section>
  )
}
