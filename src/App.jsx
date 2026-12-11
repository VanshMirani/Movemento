import { useCallback, useEffect, useRef, useState } from 'react'
import AutoDescribePanel from './AutoDescribePanel'
import ClipDescription from './ClipDescription'
import Activity, { CurrentAction, PostureStatus } from './Activity'
import { createLandmarkSmoother } from './landmarkSmoothing'
import { activityLabel } from './observationLabels'
import { clearPose, drawSkeletons, observePoseVideo, runOverlayLoop } from './poseCanvas'
import { closeLandmarker, createLandmarker, fetchLandmarkerAsset, runLandmarkLoop } from './poseLandmarker'
import { LANDMARK_STALE_MS } from './trackingConfig'
import { useAutoDescribe } from './useAutoDescribe'
import { useClipAnalysis } from './useClipAnalysis'
import { useClipRecorder } from './useClipRecorder'
import { useNarration } from './useNarration'
import VoiceAnnouncements from './VoiceAnnouncements'
import { createRecognition } from './recognition'
import { detectorRecapEntry, descriptionRecapEntry } from './recapDraft.js'
import { useSessionRecap } from './useSessionRecap.js'
import WorkspaceRecap from './WorkspaceRecap.jsx'
import './App.css'
import './workspace.css'

const HISTORY_LIMIT = 50
const reportRecognition = import.meta.env.DEV
  && new URLSearchParams(window.location.search).get('recognitionDebug') === '1'
  ? (snapshot) => console.debug('[Movemento recognition]', snapshot)
  : undefined
const observationsIdle = { actionStatus: 'idle', postureStatus: 'idle' }
const observationsUnknown = { actionStatus: 'insufficient', postureStatus: 'unknown' }
const cameraOff = { status: 'off', message: '' }
const idleModel = { status: 'idle', message: '', count: null }
const trackingIdle = { pose: idleModel, hand: idleModel, face: idleModel }
const trackingLabels = { pose: 'Pose', hand: 'Hand', face: 'Face' }
const statusLabels = {
  off: 'Camera off',
  connecting: 'Connecting',
  live: 'Live preview',
  error: 'Camera error',
}
const placeholderText = {
  off: 'Start your camera to see a preview.',
  connecting: 'Allow camera access if your browser asks.',
  error: 'Preview unavailable',
}

const noCamera = 'No camera was found. Connect a camera, then select Start Camera.'
const disconnected = 'The camera disconnected or access was revoked. Reconnect it or restore access, then select Start Camera.'
const playbackFailed = 'The camera opened but the preview could not play. Select Start Camera to try again, or reload the page.'

function cameraAccessError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Check Chrome’s camera permission for localhost and macOS System Settings → Privacy & Security → Camera. Allow access for your browser, then select Start Camera.'
    case 'NotFoundError':
      return noCamera
    default:
      return 'The camera could not start. Close other apps or tabs using it, check its connection, then select Start Camera.'
  }
}

function stopTracks(stream) {
  for (const track of stream.getTracks()) {
    track.stop()
  }
}

function releaseCamera(sessionRef, stopAnnouncements, cancelRecording, stopAutoDescribe) {
  const session = sessionRef.current
  sessionRef.current = null
  stopAutoDescribe('Auto Describe stopped because the camera is no longer live.')
  cancelRecording('Recording was interrupted because the camera stopped.')
  stopAnnouncements()
  session?.release?.()
  return Boolean(session)
}

function releaseTracker(session, kind) {
  const tracker = session.trackers[kind]
  if (!tracker) return

  session.trackers[kind] = null
  tracker.controller.abort()
  closeLandmarker(tracker.model)
}

function App() {
  const [camera, setCamera] = useState(cameraOff)
  const [tracking, setTracking] = useState(trackingIdle)
  const [showSkeleton, setShowSkeleton] = useState(true)
  const [faceTracking, setFaceTracking] = useState(true)
  const [faceOverlay, setFaceOverlay] = useState('contours')
  const [smoothing, setSmoothing] = useState('low')
  const [observations, setObservations] = useState(observationsIdle)
  const [history, setHistory] = useState([])
  const narration = useNarration()
  const { announce, stop: stopAnnouncements } = narration
  const recorder = useClipRecorder()
  const { cancel: cancelRecording } = recorder
  const clipAnalysis = useClipAnalysis()
  const { reset: resetClipAnalysis } = clipAnalysis
  const recap = useSessionRecap()
  const { add: addRecapEntries } = recap
  const appendAutomaticDescription = useCallback((entry) => {
    addRecapEntries([descriptionRecapEntry(entry.id, entry.mode || 'timed', entry, entry.description)])
  }, [addRecapEntries])
  const autoDescribe = useAutoDescribe(
    recorder, clipAnalysis.analyzeClip, narration.announceAutomatic, narration.stopScope, appendAutomaticDescription,
  )
  const { stop: stopAutoDescribe } = autoDescribe
  const eventIdRef = useRef(0)
  const smoothingRef = useRef('low')
  const showSkeletonRef = useRef(true)
  const faceTrackingRef = useRef(true)
  const faceOverlayRef = useRef('contours')
  const videoRef = useRef(null)
  const previewRef = useRef(null)
  const mediaRef = useRef(null)
  const canvasRef = useRef(null)
  const sessionRef = useRef(null)
  const initializationRef = useRef(null)

  useEffect(() => {
    const hot = import.meta.hot
    // Fast Refresh can preserve the mounted component when this module changes.
    function releasePageCamera() {
      resetClipAnalysis()
      if (releaseCamera(sessionRef, stopAnnouncements, cancelRecording, stopAutoDescribe)) {
        setCamera(cameraOff)
        setTracking(trackingIdle)
        setObservations(observationsIdle)
      }
    }

    hot?.dispose(() => {
      stopAutoDescribe('Auto Describe stopped because the app reloaded.')
      releasePageCamera()
    })
    window.addEventListener('pagehide', releasePageCamera)

    return () => {
      hot?.dispose(() => {})
      window.removeEventListener('pagehide', releasePageCamera)
      releaseCamera(sessionRef, stopAnnouncements, cancelRecording, stopAutoDescribe)
    }
  }, [stopAnnouncements, cancelRecording, resetClipAnalysis, stopAutoDescribe])

  function redrawSkeletons(session) {
    const { pose, hand, face } = session.trackers
    const skeletonVisible = showSkeletonRef.current
    drawSkeletons(
      canvasRef.current,
      skeletonVisible ? pose?.displayLandmarks?.[0] : undefined,
      pose?.model?.connections,
      skeletonVisible ? hand?.displayLandmarks : undefined,
      hand?.model?.connections,
      face?.displayLandmarks?.[0],
      face?.model?.connections,
      faceOverlayRef.current,
    )
  }

  function updateTracking(kind, fields) {
    setTracking((current) => ({ ...current, [kind]: { ...current[kind], ...fields } }))
  }

  function createActivityEvent(event) {
    return {
      id: ++eventIdRef.current,
      action: event.action,
      label: activityLabel(event),
      side: event.side,
      timestamp: new Date(performance.timeOrigin + event.timestampMs).toISOString(),
    }
  }

  function updateObservations(session, { actionStatus, postureStatus, events, announcements }) {
    if (actionStatus !== session.observations.actionStatus || postureStatus !== session.observations.postureStatus) {
      session.observations = { actionStatus, postureStatus }
      setObservations(session.observations)
    }

    if (events.length) {
      setHistory((previous) => [...events, ...previous].slice(0, HISTORY_LIMIT))
      addRecapEntries(events.map(detectorRecapEntry))
    }
    for (const event of announcements) announce(event)
  }

  function updateFrame(session, kind, frame) {
    const tracker = session.trackers[kind]
    if (!tracker) return

    tracker.frame = frame
    if (frame?.landmarks.length) {
      tracker.displayLandmarks = session.smoother.update(
        kind, frame.timestamp, frame.landmarks, smoothingRef.current, frame.handedness,
      )
    } else {
      session.smoother.reset(kind)
      tracker.displayLandmarks = null
    }

    if (kind === 'pose' && frame) {
      const { videoWidth, videoHeight } = videoRef.current
      updateObservations(session, session.recognition.observe(
        frame.timestamp, frame.landmarks[0], videoHeight ? videoWidth / videoHeight : 1,
      ))
    }

    const count = frame?.landmarks.length ?? 0
    if (count !== tracker.count) {
      tracker.count = count
      updateTracking(kind, { count })
    }
    session.render?.invalidate()
  }

  function checkExpiry(session, now) {
    for (const [kind, tracker] of Object.entries(session.trackers)) {
      if (tracker?.frame && now - tracker.frame.timestamp >= LANDMARK_STALE_MS) {
        updateFrame(session, kind, null)
      }
    }
    updateObservations(session, session.recognition.expire(now))
  }

  function failTracking(session, kind, message, error) {
    releaseTracker(session, kind)
    session.smoother.reset(kind)
    if (kind === 'pose') {
      session.recognition = createRecognition(createActivityEvent, reportRecognition)
      updateObservations(session, { ...observationsUnknown, events: [], announcements: [] })
    }
    session.render?.invalidate()
    console.warn(`Movemento ${kind} tracking is unavailable.`, error)
    updateTracking(kind, { status: 'unavailable', message, count: null })
  }

  async function startTracking(session, kind) {
    if (!session || sessionRef.current !== session || session.trackers[kind]) return
    if (kind === 'face' && !faceTrackingRef.current) return

    const tracker = {
      controller: new AbortController(),
      model: null,
      frame: null,
      displayLandmarks: null,
      enabled: true,
      lastFrame: -1,
      lastTimestamp: -Infinity,
      count: null,
    }
    session.trackers[kind] = tracker
    updateTracking(kind, { status: 'loading', message: '', count: null })

    const isCurrent = () => sessionRef.current === session && session.trackers[kind] === tracker
    const signal = tracker.controller.signal

    try {
      const buffer = await fetchLandmarkerAsset(kind, signal)
      if (!isCurrent()) return

      // Model downloads are independent. Serialize native creation, which cannot be aborted.
      const previous = initializationRef.current
      const initialization = (async () => {
        await previous
        if (!isCurrent()) return

        const model = await createLandmarker(kind, buffer, signal)
        if (!isCurrent()) {
          closeLandmarker(model)
          return
        }

        tracker.model = model
        updateTracking(kind, { status: 'ready' })
      })()
      initializationRef.current = initialization.catch(() => {})
      await initialization
    } catch (error) {
      if (isCurrent()) failTracking(session, kind, error.message, error)
    }
  }

  function retryTracking(event) {
    startTracking(sessionRef.current, event.currentTarget.dataset.tracker)
  }

  function toggleSkeleton(event) {
    const enabled = event.target.checked
    showSkeletonRef.current = enabled
    setShowSkeleton(enabled)

    sessionRef.current?.render?.invalidate()
  }

  function toggleFaceTracking(event) {
    const enabled = event.target.checked
    faceTrackingRef.current = enabled
    setFaceTracking(enabled)

    const session = sessionRef.current
    if (!session?.cancelLoop) return

    const face = session.trackers.face
    if (!enabled) {
      if (face?.model) {
        // Keep a loaded task idle for a quick resume within this camera session.
        face.enabled = false
        face.frame = null
        face.displayLandmarks = null
        face.count = null
      } else {
        releaseTracker(session, 'face')
      }
      updateTracking('face', idleModel)
      session.render?.invalidate()
    } else if (face?.model) {
      face.enabled = true
      updateTracking('face', { status: 'ready' })
    } else {
      startTracking(session, 'face')
    }
  }

  function changeFaceOverlay(event) {
    const mode = event.target.value
    faceOverlayRef.current = mode
    setFaceOverlay(mode)
    sessionRef.current?.render?.invalidate()
  }

  function changeSmoothing(event) {
    const mode = event.target.value
    smoothingRef.current = mode
    setSmoothing(mode)

    const session = sessionRef.current
    if (!session) return

    for (const kind of ['pose', 'hand']) {
      session.smoother.reset(kind)
      const tracker = session.trackers[kind]
      if (tracker?.frame) tracker.displayLandmarks = tracker.frame.landmarks
    }
    session.render?.invalidate()
  }

  function toggleVoiceAnnouncements(event) {
    narration.setEnabled(event.currentTarget.checked, eventIdRef.current)
  }

  async function startCamera() {
    if (sessionRef.current) return

    if (window.isSecureContext === false) {
      setCamera({ status: 'error', message: 'Camera access needs a secure page. Open Movemento at http://localhost:5173 or use HTTPS.' })
      return
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCamera({ status: 'error', message: 'This browser does not support camera access. Open Movemento in a current version of Chrome or Safari.' })
      return
    }

    const session = {
      release: null,
      trackers: { pose: null, hand: null, face: null },
      stopObserving: null,
      cancelLoop: null,
      render: null,
      smoother: createLandmarkSmoother(),
      recognition: createRecognition(createActivityEvent, reportRecognition),
      observations: observationsUnknown,
    }
    const video = videoRef.current
    sessionRef.current = session
    setCamera({ status: 'connecting', message: '' })

    function fail(message) {
      if (sessionRef.current !== session) return
      releaseCamera(sessionRef, stopAnnouncements, cancelRecording, stopAutoDescribe)
      setCamera({ status: 'error', message })
      setTracking(trackingIdle)
      setObservations(observationsIdle)
    }

    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
    } catch (error) {
      fail(cameraAccessError(error))
      return
    }

    if (sessionRef.current !== session) {
      stopTracks(stream)
      return
    }

    const videoTracks = stream.getVideoTracks()
    const handleEnded = () => fail(disconnected)
    const handlePlaybackError = () => {
      // A queued event for the previous source can reach this listener.
      if (video.srcObject === stream && video.error) {
        fail(playbackFailed)
      }
    }

    session.release = () => {
      session.cancelLoop?.()
      session.render?.stop()
      clearPose(canvasRef.current)
      session.stopObserving?.()
      releaseTracker(session, 'pose')
      releaseTracker(session, 'hand')
      releaseTracker(session, 'face')
      for (const track of videoTracks) {
        track.removeEventListener('ended', handleEnded)
      }
      video.removeEventListener('error', handlePlaybackError)

      if (video.srcObject === stream) {
        video.pause()
        video.srcObject = null
      }
      stopTracks(stream)
    }

    if (videoTracks.length === 0) {
      fail(noCamera)
      return
    }

    for (const track of videoTracks) {
      track.addEventListener('ended', handleEnded)
    }
    if (videoTracks.some((track) => track.readyState === 'ended')) {
      handleEnded()
      return
    }

    video.addEventListener('error', handlePlaybackError)
    try {
      video.srcObject = stream
      await video.play()
    } catch {
      fail(playbackFailed)
      return
    }

    if (sessionRef.current !== session) return
    if (videoTracks.some((track) => track.readyState === 'ended')) {
      handleEnded()
      return
    }

    session.stopObserving = observePoseVideo({
      preview: previewRef.current,
      media: mediaRef.current,
      video,
      canvas: canvasRef.current,
      redraw: () => session.render?.invalidate(),
    })
    session.render = runOverlayLoop(
      () => redrawSkeletons(session),
      (now) => checkExpiry(session, now),
    )
    session.cancelLoop = runLandmarkLoop(video, session.trackers, {
      onFrame: (kind, frame) => updateFrame(session, kind, frame),
      onError: (kind, error) => failTracking(
        session, kind, `${trackingLabels[kind]} tracking stopped. Select Retry ${trackingLabels[kind]} Model to start it again.`, error,
      ),
    })
    setCamera({ status: 'live', message: '' })
    setObservations(session.observations)
    startTracking(session, 'pose')
    startTracking(session, 'hand')
    startTracking(session, 'face')
  }

  function stopCamera() {
    const permissionPending = sessionRef.current?.release === null
    releaseCamera(sessionRef, stopAnnouncements, cancelRecording, stopAutoDescribe)
    setTracking(trackingIdle)
    setObservations(observationsIdle)
    setCamera(permissionPending
      ? { status: 'off', message: 'Your browser may still show the permission prompt.' }
      : cameraOff)
  }

  function recordClip() {
    if (camera.status !== 'live' || autoDescribe.isActive()) return
    if (recorder.start(videoRef.current?.srcObject)) resetClipAnalysis()
  }

  async function describeManualClip(clip) {
    if (autoDescribe.isActive()) return
    const result = await clipAnalysis.describe(clip)
    if (result) addRecapEntries([descriptionRecapEntry(clip.startedAt, 'manual', clip, result)])
  }

  function startAutoDescribe() {
    if (camera.status !== 'live' || clipAnalysis.configuration !== 'configured'
      || clipAnalysis.isBusy() || recorder.isBusy()) return
    autoDescribe.start(videoRef.current)
  }

  function deleteClip() {
    resetClipAnalysis()
    recorder.deleteClip()
  }

  function readClipDescription({ summary, observations, uncertainty }) {
    narration.readAloud([summary, ...observations, ...uncertainty].join(' '))
  }

  const { pose, hand, face } = tracking
  const handDetection = hand.count === 1 ? '1 hand detected' : `${hand.count || 'No'} hands detected`
  const isLive = camera.status === 'live'
  const isActive = isLive || camera.status === 'connecting'

  return (
    <main className="workspace">
      <div className="workspace-title">
        <p className="site-kicker">Live demonstration</p>
        <h1>Camera Workspace</h1>
        <p className="workspace-intro">Follow the live view, mark important moments, and save a recap.</p>
      </div>
      <div className="workspace-layout">
        <section className="camera-panel workspace-tools workspace-camera" aria-labelledby="preview-heading">
          <div className="panel-header">
            <h2 id="preview-heading">Camera preview</h2>
            <div className="preview-observations">
              <CurrentAction status={observations.actionStatus} />
              <PostureStatus status={observations.postureStatus} />
            </div>
            <div className="camera-status" data-state={camera.status} role="status" aria-atomic="true">
              <span className="status-dot" aria-hidden="true" />
              {statusLabels[camera.status]}
            </div>
          </div>

          <div className="preview" ref={previewRef}>
            <div className="preview-media" ref={mediaRef}>
              <video
                ref={videoRef}
                className="preview-video"
                aria-label="Mirrored webcam preview"
                aria-hidden={!isLive}
                autoPlay
                muted
                playsInline
              />
              <canvas ref={canvasRef} className="pose-canvas" aria-hidden="true" width={0} height={0} />
            </div>
            {!isLive && (
              <div className="preview-placeholder">
                <span className="placeholder-icon" aria-hidden="true">
                  <span className="camera-icon" />
                </span>
                <p>{placeholderText[camera.status]}</p>
                {camera.status === 'off' && camera.message && <p className="permission-note">{camera.message}</p>}
              </div>
            )}
          </div>

          <div role="alert">
            {camera.status === 'error' && <p className="camera-error">{camera.message}</p>}
          </div>

          <div className="pose-tools">
            <div className="tracking-statuses">
              <div className="pose-status" role="status" aria-atomic="true">
                <span>Pose model {pose.status}</span>
                {pose.count !== null && (
                  <span className="pose-detection">{pose.count ? 'Pose detected' : 'No pose detected'}</span>
                )}
              </div>
              <div className="pose-status" role="status" aria-atomic="true">
                <span>Hand model {hand.status}</span>
                {hand.count !== null && <span className="pose-detection">{handDetection}</span>}
              </div>
              <div className="pose-status" role="status" aria-atomic="true">
                <span>{faceTracking ? `Face model ${face.status}` : 'Face tracking off'}</span>
                {face.count !== null && (
                  <span className="pose-detection">{face.count ? 'Face detected' : 'No face detected'}</span>
                )}
              </div>
            </div>
            <div className="overlay-controls">
              <label className="skeleton-toggle">
                <input type="checkbox" checked={showSkeleton} onChange={toggleSkeleton} />
                Show Skeleton
              </label>
              <label className="skeleton-toggle">
                <input type="checkbox" checked={faceTracking} onChange={toggleFaceTracking} />
                Face tracking
              </label>
              <label className="overlay-select">
                Smoothing
                <select value={smoothing} onChange={changeSmoothing}>
                  <option value="off">Off</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                </select>
              </label>
              <label className="overlay-select">
                Face overlay
                <select value={faceOverlay} onChange={changeFaceOverlay} disabled={!faceTracking}>
                  <option value="contours">Contours</option>
                  <option value="mesh">Mesh</option>
                </select>
              </label>
            </div>
          </div>

          <div role="alert">
            {pose.message && <p className="camera-error">{pose.message}</p>}
            {hand.message && <p className="camera-error">{hand.message}</p>}
            {face.message && <p className="camera-error">{face.message}</p>}
          </div>

          <div className="panel-footer">
            <div className="camera-controls">
              <button className="camera-button camera-button-start" type="button" onClick={startCamera} disabled={isActive}>
                <span className="play-icon" aria-hidden="true" />
                Start Camera
              </button>
              <button className="camera-button camera-button-stop" type="button" onClick={stopCamera} disabled={!isActive}>
                <span className="stop-icon" aria-hidden="true" />
                Stop Camera
              </button>
              {isLive && Object.entries(tracking).map(([kind, model]) => model.status === 'unavailable' && (
                <button
                  key={kind}
                  className="camera-button camera-button-stop"
                  type="button"
                  data-tracker={kind}
                  onClick={retryTracking}
                >
                  Retry {trackingLabels[kind]} Model
                </button>
              ))}
            </div>
            <p className="privacy-note">Live landmark tracking runs locally in your browser.</p>
          </div>
        </section>
        <WorkspaceRecap recap={recap} />

        <div className="workspace-tools workspace-clip-tools">
          <ClipDescription
            cameraLive={isLive}
            recorder={recorder}
            cloud={clipAnalysis}
            autoActive={autoDescribe.state.active}
            canReadAloud={narration.state.supported}
            onRecord={recordClip}
            onDelete={deleteClip}
            onReadAloud={readClipDescription}
            onDescribe={describeManualClip}
          />
          <AutoDescribePanel
            auto={autoDescribe}
            onStart={startAutoDescribe}
            cameraLive={isLive}
            recordingSupported={recorder.supported}
            configuration={clipAnalysis.configuration}
            manualBusy={recorder.state === 'recording' || recorder.state === 'finalizing' || clipAnalysis.analysis.status === 'loading'}
            voiceSupported={narration.state.supported}
            voiceEnabled={narration.state.enabled}
          />

          <div className="session-tools">
            <Activity events={history} onClear={() => setHistory([])} />
            <VoiceAnnouncements
              state={narration.state}
              onToggle={toggleVoiceAnnouncements}
              onSelect={narration.selectVoice}
              onTest={narration.testVoice}
              onStop={stopAnnouncements}
            />
          </div>
        </div>
      </div>
    </main>
  )
}

export default App
