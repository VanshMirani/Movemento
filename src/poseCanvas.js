const MIN_VISIBILITY = 0.5
const MAX_CANVAS_EDGE = 1280

export function observePoseVideo({ preview, media, video, canvas, redraw }) {
  function fit() {
    const { videoWidth, videoHeight } = video
    const { clientWidth, clientHeight } = preview
    if (!videoWidth || !videoHeight || !clientWidth || !clientHeight) return

    // Size the shared wrapper to the visible image, excluding the letterbox.
    const fitScale = Math.min(clientWidth / videoWidth, clientHeight / videoHeight)
    media.style.width = `${videoWidth * fitScale}px`
    media.style.height = `${videoHeight * fitScale}px`

    // Limit the backing buffer for large cameras and keep normalized coordinates.
    const bufferScale = Math.min(1, MAX_CANVAS_EDGE / Math.max(videoWidth, videoHeight))
    const width = Math.max(1, Math.round(videoWidth * bufferScale))
    const height = Math.max(1, Math.round(videoHeight * bufferScale))
    if (canvas.width === width && canvas.height === height) return

    canvas.width = width
    canvas.height = height
    redraw?.()
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null
  if (resizeObserver) {
    resizeObserver.observe(preview)
  } else {
    window.addEventListener('resize', fit)
  }
  video.addEventListener('loadedmetadata', fit)
  video.addEventListener('resize', fit)
  fit()

  return () => {
    if (resizeObserver) {
      resizeObserver.disconnect()
    } else {
      window.removeEventListener('resize', fit)
    }
    video.removeEventListener('loadedmetadata', fit)
    video.removeEventListener('resize', fit)
    media.style.removeProperty('width')
    media.style.removeProperty('height')
    canvas.width = 0
    canvas.height = 0
  }
}

export function clearPose(canvas) {
  canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
}

const poseStyle = {
  line: '#72f5d5',
  dot: '#f1fff9',
  outline: '#092525',
  lineWidth: 3,
  radius: 4,
}

const handStyle = {
  line: '#ffc77b',
  dot: '#fff1d7',
  outline: '#38250f',
  lineWidth: 2.25,
  radius: 2.75,
}

function isOnFrame(landmark) {
  return landmark && Number.isFinite(landmark.x) && Number.isFinite(landmark.y)
    && landmark.x >= 0 && landmark.x <= 1
    && landmark.y >= 0 && landmark.y <= 1
}

function isVisiblePoseLandmark(landmark, index) {
  // The dedicated face and hand models draw those details.
  return index > 10 && (index < 17 || index > 22) && isOnFrame(landmark)
    && landmark.visibility >= MIN_VISIBILITY
}

function traceConnections(context, landmarks, connections, isVisible) {
  const { width, height } = context.canvas
  context.beginPath()
  for (const { start, end } of connections ?? []) {
    const from = landmarks[start]
    const to = landmarks[end]
    if (!isVisible(from, start) || !isVisible(to, end)) continue
    context.moveTo(from.x * width, from.y * height)
    context.lineTo(to.x * width, to.y * height)
  }
}

function drawLandmarks(context, landmarks, connections, isVisible, style) {
  if (!landmarks?.length) return

  const { width, height } = context.canvas
  const scale = Math.min(width, height) / 480
  traceConnections(context, landmarks, connections, isVisible)
  context.strokeStyle = style.outline
  context.lineWidth = 2 * style.lineWidth * scale
  context.stroke()
  context.strokeStyle = style.line
  context.lineWidth = style.lineWidth * scale
  context.stroke()

  const radius = style.radius * scale
  context.beginPath()
  for (const [index, landmark] of landmarks.entries()) {
    if (!isVisible(landmark, index)) continue
    const x = landmark.x * width
    const y = landmark.y * height
    context.moveTo(x + radius, y)
    context.arc(x, y, radius, 0, Math.PI * 2)
  }
  context.fillStyle = style.dot
  context.fill()
  context.strokeStyle = style.outline
  context.lineWidth = 1.8 * scale
  context.stroke()
}

function drawFace(context, landmarks, connections, overlay) {
  if (!landmarks?.length || !connections || (overlay !== 'contours' && overlay !== 'mesh')) return

  const scale = Math.min(context.canvas.width, context.canvas.height) / 480
  if (overlay === 'mesh') {
    traceConnections(context, landmarks, connections.mesh, isOnFrame)
    context.strokeStyle = 'rgba(173, 164, 255, 0.28)'
    context.lineWidth = 0.9 * scale
    context.stroke()
  }

  traceConnections(context, landmarks, connections.contours, isOnFrame)
  context.strokeStyle = 'rgba(24, 19, 53, 0.72)'
  context.lineWidth = 2.6 * scale
  context.stroke()
  context.strokeStyle = '#c6bbff'
  context.lineWidth = 1.35 * scale
  context.stroke()
}

export function drawSkeletons(
  canvas, poseLandmarks, poseConnections, hands, handConnections,
  faceLandmarks, faceConnections, faceOverlay,
) {
  const context = canvas?.getContext('2d')
  if (!context) return

  const { width, height } = canvas
  context.clearRect(0, 0, width, height)
  if (!width || !height) return

  context.lineCap = 'round'
  context.lineJoin = 'round'
  drawLandmarks(context, poseLandmarks, poseConnections, isVisiblePoseLandmark, poseStyle)
  // The hand model can omit visibility, which the installed runtime reads as 0.
  for (const landmarks of hands ?? []) {
    drawLandmarks(context, landmarks, handConnections, isOnFrame, handStyle)
  }
  drawFace(context, faceLandmarks, faceConnections, faceOverlay)
}

export function runOverlayLoop(draw, onTick) {
  let dirty = true
  let callbackId
  let stopped = false

  function render() {
    onTick(performance.now())
    if (dirty) {
      dirty = false
      draw()
    }
    if (!stopped) callbackId = requestAnimationFrame(render)
  }

  callbackId = requestAnimationFrame(render)
  return {
    invalidate() { dirty = true },
    stop() {
      stopped = true
      cancelAnimationFrame(callbackId)
    },
  }
}
