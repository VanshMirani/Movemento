import { useEffect, useRef } from 'react'

const stillTime = 3.85
const cycleSeconds = 9
const TAU = Math.PI * 2

function ease(edgeA, edgeB, value) {
  const fraction = Math.max(0, Math.min(1, (value - edgeA) / (edgeB - edgeA)))
  return fraction * fraction * (3 - 2 * fraction)
}

function makeProjector(width, height, seconds) {
  const yaw = -.34 + Math.sin(seconds * TAU / cycleSeconds) * .19
  const pitch = .20
  const yawSin = Math.sin(yaw)
  const yawCos = Math.cos(yaw)
  const pitchSin = Math.sin(pitch)
  const pitchCos = Math.cos(pitch)
  const unit = Math.min(width / 3.45, height / 3.51)
  return ([x, y, z]) => {
    const lateral = x * yawCos - z * yawSin
    const forward = x * yawSin + z * yawCos
    const vertical = y - 1.23
    const depth = forward * pitchCos + vertical * pitchSin
    const scale = unit * 5.8 / (5.8 - depth)
    return {
      x: width * .50 + lateral * scale,
      y: height * .473 - (vertical * pitchCos - forward * pitchSin) * scale,
      depth,
      scale,
    }
  }
}

function connect(context, points) {
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  for (const point of points.slice(1)) context.lineTo(point.x, point.y)
}

function drawGround(context, project) {
  context.lineWidth = 1
  for (let index = -7; index <= 7; index += 1) {
    const grid = index * .36
    context.strokeStyle = index === 0 ? '#9ee9be39' : '#82cbb52c'
    connect(context, [project([grid, 0, -2.6]), project([grid, 0, 1.9])])
    context.stroke()
    connect(context, [project([-2.6, 0, grid]), project([2.6, 0, grid])])
    context.stroke()
  }

  for (const [x, z, radius] of [[-.62, 0, .65], [.77, .03, .59]]) {
    const point = project([x, .006, z])
    const shadowRadius = point.scale * radius
    context.save()
    context.translate(point.x, point.y)
    context.scale(1, .25)
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, shadowRadius)
    gradient.addColorStop(0, '#04120fbc')
    gradient.addColorStop(1, '#04120f00')
    context.fillStyle = gradient
    context.beginPath()
    context.arc(0, 0, shadowRadius, 0, TAU)
    context.fill()
    context.restore()
  }
}

function renderScene(context, width, height, time) {
  context.clearRect(0, 0, width, height)
  const project = makeProjector(width, height, time)
  const draws = []
  drawGround(context, project)

  function face(vertices, fill, outline) {
    const points = vertices.map(project)
    const depth = points.reduce((sum, point) => sum + point.depth, 0) / points.length
    draws.push({ depth, paint() {
      connect(context, points)
      context.closePath()
      context.fillStyle = fill
      context.fill()
      if (outline) {
        context.lineWidth = .8
        context.strokeStyle = outline
        context.stroke()
      }
    } })
  }

  function box([x, y, z], [width, height, depth], colors, outline, rotation = 0) {
    const theta = Math.cos(rotation)
    const phi = Math.sin(rotation)
    const vertex = ([a, b, c]) => [x + a * width * theta - c * depth * phi, y + b * height, z + a * width * phi + c * depth * theta]
    const boxFaces = [
      [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, .5, -.5], [-.5, .5, -.5]],
      [[.5, -.5, -.5], [.5, -.5, .5], [.5, .5, .5], [.5, .5, -.5]],
      [[-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]],
      [[-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]],
      [[-.5, .5, -.5], [.5, .5, -.5], [.5, .5, .5], [-.5, .5, .5]],
    ]
    boxFaces.forEach((corners, index) => face(corners.map(vertex), colors[index], outline))
  }

  function member(start, end, radius, shade = 'bone') {
    const a = project(start)
    const b = project(end)
    const colors = {
      bone: ['#467a69', '#d5edcf', '#7ab29b'],
      shadow: ['#244f45', '#91b9a2', '#4e7f70'],
      rail: ['#12352d', '#557c66', '#30594b'],
    }[shade]
    const thickness = radius * (a.scale + b.scale) / 2
    draws.push({ depth: (a.depth + b.depth) / 2, paint() {
      context.lineCap = 'round'
      context.lineWidth = thickness
      context.strokeStyle = colors[0]
      connect(context, [a, b])
      context.stroke()
      context.lineWidth = thickness * .76
      context.strokeStyle = colors[1]
      connect(context, [{ x: a.x - .9, y: a.y - 1 }, { x: b.x - .9, y: b.y - 1 }])
      context.stroke()
      context.lineWidth = Math.max(1, thickness * .23)
      context.strokeStyle = colors[2]
      connect(context, [{ x: a.x + .7, y: a.y + .7 }, { x: b.x + .7, y: b.y + .7 }])
      context.stroke()
    } })
  }

  function joint(position, size, shape = 1, faceMask = false) {
    const point = project(position)
    const radius = size * point.scale
    draws.push({ depth: point.depth + .004, paint() {
      context.save()
      context.translate(point.x, point.y)
      context.scale(1, shape)
      const glow = context.createRadialGradient(-radius * .35, -radius * .32, 0, 0, 0, radius)
      glow.addColorStop(0, '#ecf9db')
      glow.addColorStop(.51, '#8bc4aa')
      glow.addColorStop(.92, '#2a6153')
      glow.addColorStop(1, '#18483b')
      context.fillStyle = glow
      context.beginPath()
      context.arc(0, 0, radius, 0, TAU)
      context.fill()
      if (faceMask) {
        context.fillStyle = '#163c34'
        context.beginPath()
        context.ellipse(radius * .48, -radius * .035, radius * .46, radius * .15, -.08, 0, TAU)
        context.fill()
        context.fillStyle = '#d9f17c'
        context.beginPath()
        context.arc(radius * .66, -radius * .06, radius * .054, 0, TAU)
        context.fill()
      }
      context.restore()
    } })
  }

  const reach = ease(.55, 2.3, time) - ease(6.7, 8.45, time)
  const lift = ease(2.4, 3.6, time) - ease(5.6, 6.6, time)
  const lean = reach * .11
  const blockX = .57 - lift * .19
  const blockHeight = 1.235 + lift * .55
  const hand = [-.35 + (.74 * reach - .19 * lift), 1.24 + .55 * lift + .03 * reach, .18]
  const shoulders = [[-.59 + lean, 2.05, -.195], [-.57 + lean, 2.03, .265]]
  const hips = [[-.70, 1.34, -.145], [-.69, 1.34, .18]]
  const elbows = [[-.61 + lean, 1.68, -.28], [-.52 + .30 * reach, 1.61 + .10 * lift, .39]]
  const knees = [[-.91, .73, -.17], [-.53, .69, .215]]
  const ankles = [[-.97, .12, -.21], [-.41, .12, .25]]
  const shoes = [[-.89, .095, -.21], [-.326, .095, .25]]

  for (const x of [.23, 1.38]) {
    for (const z of [-.41, .44]) member([x, .08, z], [x, 1.045, z], .035, 'rail')
  }
  member([.23, .77, -.41], [1.38, .77, -.41], .025, 'rail')
  box([.805, 1.066, .015], [1.33, .086, 1.03], ['#24483d', '#23453b', '#315b49', '#305747', '#4d7963'], '#9bca9d64')

  for (let side = 0; side < 2; side += 1) {
    const shade = side ? 'bone' : 'shadow'
    const wrist = side ? hand : [-.30 + lean * 1.3, 1.51, -.42]
    member(hips[side], knees[side], .124, shade)
    member(knees[side], ankles[side], .094, shade)
    member(ankles[side], shoes[side], .091, shade)
    member(shoulders[side], elbows[side], .094, shade)
    member(elbows[side], wrist, .074, shade)
    joint(shoulders[side], .091)
    joint(elbows[side], .064)
    joint(knees[side], .068)
    joint(wrist, side ? .057 : .042)
  }

  const bodyCenter = [-.68 + lean * .47, 1.55, .025]
  const sternum = [-.60 + lean, 1.98, .02]
  member([-.7, 1.35, .02], bodyCenter, .226)
  member(bodyCenter, sternum, .248)
  member(shoulders[0], shoulders[1], .154)
  member(hips[0], hips[1], .124, 'shadow')
  member(sternum, [-.54 + lean * 1.2, 2.17, .025], .102)
  joint([-.50 + lean * 1.2, 2.33 + .02 * lift, .023], .164, 1.12, true)

  const path = []
  for (let index = 0; index <= 15; index += 1) {
    const step = index / 15
    path.push(project([.58 - step * .19, 1.235 + Math.sin(step * Math.PI / 2) * .57, .106]))
  }
  draws.push({ depth: .03, paint() {
    context.strokeStyle = '#dcf89390'
    context.lineWidth = 1.2
    context.setLineDash([3, 5])
    connect(context, path)
    context.stroke()
    context.setLineDash([])
  } })

  box([blockX, blockHeight, .105], [.254, .254, .254], ['#28896c', '#3fac83', '#6fd5a6', '#359e7a', '#c6ed94'], '#dff5b1a1', lift * .18)
  draws.sort((a, b) => a.depth - b.depth).forEach(({ paint }) => paint())
}

export default function DemonstrationScene({ paused, onMotionSupport }) {
  const canvasRef = useRef(null)
  const elapsedRef = useRef(stillTime)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas.getContext('2d')
    if (!context) return undefined

    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    let active = true
    let visible = false
    let frame = 0
    let prev = null
    let size = { width: 0, height: 0 }

    function paint() {
      if (size.width && size.height) {
        renderScene(context, size.width, size.height, preference.matches ? stillTime : elapsedRef.current)
        if (!canvas.dataset.rendered) canvas.dataset.rendered = 'true'
      }
    }

    function measure() {
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const pixels = Math.min(window.devicePixelRatio || 1, 1.5)
      size = { width: bounds.width, height: bounds.height }
      canvas.width = Math.round(size.width * pixels)
      canvas.height = Math.round(size.height * pixels)
      context.setTransform(pixels, 0, 0, pixels, 0, 0)
      paint()
    }

    function animate(now) {
      if (prev === null || now - prev >= 30) {
        if (prev !== null) elapsedRef.current = (elapsedRef.current + (now - prev) / 1000) % cycleSeconds
        prev = now
        paint()
      }
      frame = window.requestAnimationFrame(animate)
    }

    function sync() {
      window.cancelAnimationFrame(frame)
      frame = 0
      prev = null
      if (visible && !document.hidden && !paused && !preference.matches) frame = window.requestAnimationFrame(animate)
    }

    function changePreference() {
      onMotionSupport(!preference.matches)
      paint()
      sync()
    }

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    const resize = new ResizeObserver(measure)
    intersection.observe(canvas)
    resize.observe(canvas)
    preference.addEventListener('change', changePreference)
    document.addEventListener('visibilitychange', sync)
    measure()
    queueMicrotask(() => { if (active) onMotionSupport(!preference.matches) })

    return () => {
      active = false
      window.cancelAnimationFrame(frame)
      intersection.disconnect()
      resize.disconnect()
      preference.removeEventListener('change', changePreference)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused, onMotionSupport])

  return <canvas ref={canvasRef} aria-hidden="true" />
}
