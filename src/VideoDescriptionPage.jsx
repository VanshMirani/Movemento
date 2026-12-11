import { useEffect, useRef, useState } from 'react'
import { useClipAnalysis } from './useClipAnalysis.js'
import { useNarration } from './useNarration.js'
import { uploadVideoAccept, uploadVideoLimitMiB, validateUploadedVideo, videoDescriptionSpeech } from './uploadedVideo.js'
import './videoDescriptionPage.css'

const configurationMessages = {
  checking: 'Checking whether video analysis is available…',
  unconfigured: 'Video analysis needs Gemini to be configured on the server.',
  unavailable: 'The video analysis server is unavailable. Try checking the connection again.',
}

function DescriptionResult({ result, narration, videoRef }) {
  function read() {
    videoRef.current?.pause()
    narration.readAloud(videoDescriptionSpeech(result))
  }

  return (
    <>
      <p className="video-description-summary">{result.summary}</p>
      <div className="video-description-actions">
        <button type="button" className="site-button site-button-primary" onClick={read} disabled={!narration.state.supported}>
          Read description aloud
        </button>
        <button
          type="button" className="site-button" aria-disabled={!narration.state.active}
          onClick={() => { if (narration.state.active) narration.stop() }}
        >
          Stop reading description
        </button>
      </div>
      <p className="video-description-info">
        {narration.state.active ? 'Reading the description.' : null}
        {!narration.state.supported ? 'Browser speech is unavailable. Use VoiceOver or another screen reader to read the text.' : null}
      </p>
      {narration.state.error && (
        <p className="video-description-error" role="status">
          Speech could not start. Try the Read description aloud button or use your screen reader to read the text.
        </p>
      )}
      {result.observations.length > 0 && (
        <>
          <h3>Actions in order</h3>
          <ol>{result.observations.map((observation, index) => <li key={index}>{observation}</li>)}</ol>
        </>
      )}
      {result.uncertainty.length > 0 && (
        <>
          <h3>Details the model could not confirm</h3>
          <ul>{result.uncertainty.map((detail, index) => <li key={index}>{detail}</li>)}</ul>
        </>
      )}
    </>
  )
}

export default function VideoDescriptionPage() {
  const { analysis, configuration, describe, reset, checkConfiguration } = useClipAnalysis()
  const narration = useNarration()
  const [selection, setSelection] = useState(null)
  const [fileError, setFileError] = useState('')
  const [notice, setNotice] = useState('')
  const [previewFailed, setPreviewFailed] = useState(false)
  const selectionRef = useRef(null)
  const inputRef = useRef(null)
  const describeRef = useRef(null)
  const cancelRef = useRef(null)
  const resultHeadingRef = useRef(null)
  const automaticReadRef = useRef(null)
  const videoRef = useRef(null)
  const loading = analysis.status === 'loading'
  const result = analysis.result
  const canDescribe = Boolean(selection) && configuration === 'configured' && !loading

  useEffect(() => () => {
    const url = selectionRef.current?.url
    if (url) URL.revokeObjectURL(url)
    selectionRef.current = null
  }, [])

  function replaceSelection(next) {
    reset()
    narration.stop()
    const url = selectionRef.current?.url
    if (url) URL.revokeObjectURL(url)
    selectionRef.current = next
    setSelection(next)
    setPreviewFailed(false)
    setFileError('')
    setNotice('')
  }

  function chooseVideo(event) {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return

    const { mimeType, error } = validateUploadedVideo(file)
    if (error) {
      replaceSelection(null)
      input.value = ''
      setFileError(error)
      return
    }

    let url = ''
    try {
      url = URL.createObjectURL(file)
    } catch {
      // Local playback is optional. The file can still be described.
    }
    replaceSelection({ blob: file, mimeType, url })
  }

  function removeVideo() {
    replaceSelection(null)
    if (inputRef.current) {
      inputRef.current.value = ''
      inputRef.current.focus()
    }
    setNotice('Video selection removed.')
  }

  function cancelDescription() {
    reset()
    setNotice('Analysis canceled. You can describe this video again.')
    describeRef.current?.focus()
  }

  async function submitVideo(event) {
    event.preventDefault()
    if (!canDescribe) return

    narration.stop()
    videoRef.current?.pause()
    setNotice('')
    const requested = selection
    const description = await describe(requested)
    if (selectionRef.current !== requested) return

    const focus = document.activeElement
    const wasOnCancel = focus === cancelRef.current
    if (description && automaticReadRef.current?.checked) {
      if (wasOnCancel) describeRef.current?.focus()
      videoRef.current?.pause()
      narration.readAloud(videoDescriptionSpeech(description))
    } else if (description && (focus === describeRef.current || wasOnCancel)) {
      resultHeadingRef.current?.focus()
    } else if (!description && wasOnCancel) {
      describeRef.current?.focus()
    }
  }

  const status = loading ? 'Describing your video. Please wait.' : result ? 'Video description ready.' : notice
  return (
    <main className="video-description-page product-width">
      <header className="video-description-intro">
        <p className="site-kicker">Audio description</p>
        <h1>Describe your video</h1>
        <p>Choose a short video and get a description of the visible actions in the order they happen. Read it as text or listen aloud.</p>
      </header>

      <div className="video-description-layout">
        <section className="video-description-panel" aria-labelledby="selected-video-heading">
          <h2 id="selected-video-heading">Choose and describe</h2>
          <form onSubmit={submitVideo}>
            <label className="video-description-file-label" htmlFor="upload-video-file">Choose a video</label>
            <p id="upload-video-limits" className="video-description-info">MP4 or WebM, up to {uploadVideoLimitMiB} MiB.</p>
            <input
              ref={inputRef} id="upload-video-file" type="file" accept={uploadVideoAccept} onChange={chooseVideo}
              aria-describedby={fileError ? 'upload-video-limits upload-video-file-error' : 'upload-video-limits'}
              aria-invalid={fileError ? true : undefined}
            />
            <p role="status" className="video-description-filename">
              {selection ? `Selected video: ${selection.blob.name}` : ''}
            </p>
            {fileError && <p id="upload-video-file-error" className="video-description-error" role="alert">{fileError}</p>}

            <p id="upload-video-consent" className="video-description-info">
              Selecting a video keeps it in your browser. Describe video sends the file, including any audio, to Google Gemini for visual analysis.
            </p>
            <label className="video-description-checkbox">
              <input type="checkbox" ref={automaticReadRef} disabled={!narration.state.supported} />
              Read description automatically when ready
            </label>
            <div className="video-description-actions">
              <button
                ref={describeRef}
                type="submit"
                className="site-button site-button-primary"
                aria-describedby="upload-video-consent"
                aria-disabled={!canDescribe}
              >
                Describe video
              </button>
              {loading && <button ref={cancelRef} type="button" className="site-button" onClick={cancelDescription}>Cancel analysis</button>}
              {selection && <button type="button" className="site-button" onClick={removeVideo}>Remove video</button>}
            </div>
          </form>
          {configuration !== 'configured' && (
            <div className="video-description-configuration">
              <p className="video-description-info" role="status">{configurationMessages[configuration]}</p>
              {configuration !== 'checking' && <button className="site-button" type="button" onClick={checkConfiguration}>Check connection</button>}
            </div>
          )}
          {selection?.url && (
            <details className="video-description-preview">
              <summary>Preview selected video</summary>
              <video
                key={selection.url}
                ref={videoRef}
                controls
                playsInline
                preload="none"
                src={selection.url}
                aria-label="Selected video preview"
                onPlay={narration.stop}
                onError={() => setPreviewFailed(true)}
              />
              {previewFailed && <p role="status">Local playback is unavailable. You can still request a description.</p>}
            </details>
          )}
        </section>

        <section className="video-description-panel" aria-labelledby="video-description-heading">
          <h2 id="video-description-heading" ref={resultHeadingRef} tabIndex={-1}>Video description</h2>
          <p className="video-description-info" role="status">{status}</p>
          {analysis.error && <p className="video-description-error" role="alert">{analysis.error}</p>}
          {result && <DescriptionResult result={result} narration={narration} videoRef={videoRef} />}
          {!status && !result && !analysis.error && (
            <p className="video-description-info">Choose a video and select Describe video to get a description.</p>
          )}
        </section>
      </div>
    </main>
  )
}
