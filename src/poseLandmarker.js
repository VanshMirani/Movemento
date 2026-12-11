import { MODEL_RATE_HZ } from './trackingConfig.js'

const MODELS = {
  pose: {
    label: 'body pose',
    file: 'pose_landmarker_lite.task',
    bytes: 5777746,
    options: { numPoses: 1, outputSegmentationMasks: false },
  },
  hand: {
    label: 'hand',
    file: 'hand_landmarker.task',
    bytes: 7819105,
    options: { numHands: 2 },
  },
  face: {
    label: 'face',
    file: 'face_landmarker.task',
    bytes: 3758596,
    options: {
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    },
  },
}
const trackerKinds = Object.keys(MODELS)

function assetDirectory() {
  return new URL(`${import.meta.env.BASE_URL}mediapipe/`, document.baseURI)
}

export async function fetchLandmarkerAsset(kind, signal) {
  const { label, file, bytes } = MODELS[kind]
  try {
    const response = await fetch(new URL(file, assetDirectory()), { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.length !== bytes) throw new Error('Unexpected model file size')
    return buffer
  } catch (cause) {
    signal.throwIfAborted()
    throw new Error(`The local ${label} model could not load. Run npm run prepare:pose, then retry.`, { cause })
  }
}

function getConnections(kind, Landmarker) {
  if (kind === 'pose') return Landmarker.POSE_CONNECTIONS
  if (kind === 'hand') return Landmarker.HAND_CONNECTIONS

  return {
    contours: [
      ...Landmarker.FACE_LANDMARKS_CONTOURS,
      ...Landmarker.FACE_LANDMARKS_LEFT_IRIS,
      ...Landmarker.FACE_LANDMARKS_RIGHT_IRIS,
    ],
    mesh: Landmarker.FACE_LANDMARKS_TESSELATION,
  }
}

export async function createLandmarker(kind, modelAssetBuffer, signal) {
  try {
    const { FilesetResolver, PoseLandmarker, HandLandmarker, FaceLandmarker } = await import('@mediapipe/tasks-vision')
    // MediaPipe 1.3.0 inserts its browser WASM loader as a classic script.
    const files = await FilesetResolver.forVisionTasks(new URL('wasm', assetDirectory()).href)
    const Landmarker = { pose: PoseLandmarker, hand: HandLandmarker, face: FaceLandmarker }[kind]
    const connections = getConnections(kind, Landmarker)

    function create(delegate) {
      return Landmarker.createFromOptions(files, {
        ...MODELS[kind].options,
        baseOptions: { modelAssetBuffer, delegate },
        runningMode: 'VIDEO',
      })
    }

    signal.throwIfAborted()
    let landmarker
    try {
      landmarker = await create('GPU')
    } catch {
      signal.throwIfAborted()
      landmarker = await create('CPU')
    }
    return { landmarker, connections }
  } catch (cause) {
    signal.throwIfAborted()
    throw new Error(`MediaPipe could not start the ${MODELS[kind].label} model. Run npm run prepare:pose to check the local assets, then retry.`, { cause })
  }
}

export function closeLandmarker(model) {
  try {
    model?.landmarker.close()
  } catch (error) {
    console.warn('Movemento could not close a landmark model.', error)
  }
}

export function runLandmarkLoop(video, trackers, { onFrame, onError }) {
  let callbackId
  let taskId
  let stopped = false

  function getVideoFrame() {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      || !video.videoWidth || !video.videoHeight) return null
    return video.getVideoPlaybackQuality?.().totalVideoFrames ?? video.currentTime
  }

  function getDueTracker(frame, now) {
    if (frame === null) return null

    let selected = null
    for (const kind of trackerKinds) {
      const tracker = trackers[kind]
      if (!tracker?.model || !tracker.enabled || tracker.lastFrame === frame) continue

      const overdue = now - tracker.lastTimestamp - 1000 / MODEL_RATE_HZ[kind]
      // Choose the most overdue graph so the lower-rate face task still gets time.
      // In a tie, model order prioritizes pose, then hands.
      if (overdue >= 0 && (!selected || overdue > selected.overdue)) {
        selected = { kind, tracker, overdue }
      }
    }
    return selected
  }

  function schedule() {
    if (!stopped) callbackId = requestAnimationFrame(dispatch)
  }

  function dispatch() {
    // Keep the animation callback small. There is only one pending inference task.
    if (getDueTracker(getVideoFrame(), performance.now())) {
      taskId = window.setTimeout(inferLatest, 0)
    } else {
      schedule()
    }
  }

  function inferLatest() {
    // Read the current frame after yielding to the browser. No old frames are queued.
    const frame = getVideoFrame()
    const timestamp = performance.now()
    const next = getDueTracker(frame, timestamp)
    if (next) {
      const { kind, tracker } = next
      tracker.lastFrame = frame
      tracker.lastTimestamp = timestamp
      try {
        const result = tracker.model.landmarker.detectForVideo(video, timestamp)
        const landmarks = kind === 'face' ? result.faceLandmarks : result.landmarks
        onFrame(kind, { timestamp, landmarks, handedness: result.handedness })
      } catch (error) {
        onError(kind, error)
      }
    }
    schedule()
  }

  schedule()
  return () => {
    stopped = true
    cancelAnimationFrame(callbackId)
    window.clearTimeout(taskId)
  }
}
