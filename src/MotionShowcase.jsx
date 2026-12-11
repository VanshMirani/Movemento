import { useEffect, useRef, useState } from 'react'
import './motion-showcase.css'

const handJoints = [
  [0, 66, 0],
  [-28, 34, 5], [-47, 18, 9], [-64, 3, 14], [-76, -12, 18],
  [-24, 8, 1], [-32, -24, -3], [-38, -47, 0], [-41, -63, 5],
  [-5, 4, 0], [-6, -33, -5], [-6, -60, -2], [-5, -78, 4],
  [15, 8, 2], [20, -25, -1], [24, -49, 2], [28, -65, 7],
  [32, 19, 4], [41, -4, 3], [49, -23, 6], [54, -37, 11],
]

const handBones = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]

function jointPosition([x, y, z]) {
  return { '--x': x, '--y': y, '--z': z }
}

function bonePosition(from, to) {
  const [x, y, z] = from
  const dx = to[0] - x
  const dy = to[1] - y
  const dz = to[2] - z
  return {
    ...jointPosition(from),
    '--length': Math.hypot(dx, dy, dz),
    '--bearing': `${Math.atan2(dy, dx)}rad`,
    '--pitch': `${Math.atan2(-dz, Math.hypot(dx, dy))}rad`,
  }
}

function HandScene() {
  return (
    <div className="motion-scene motion-tracking" aria-hidden="true">
      <div className="motion-plane" />
      <div className="motion-hand">
        {handBones.map(([from, to]) => (
          <i key={`${from}-${to}`} className="motion-bone" style={bonePosition(handJoints[from], handJoints[to])} />
        ))}
        {handJoints.map((joint, index) => (
          <i key={index} className="motion-joint" style={jointPosition(joint)} />
        ))}
        <i className="motion-beam" />
      </div>
    </div>
  )
}

const audioLevels = [7, 14, 22, 10, 29, 33, 16, 11, 21, 31, 13, 9, 26, 17, 11, 7]

function AudioScene() {
  return (
    <div className="motion-scene motion-audio" aria-hidden="true">
      <div className="motion-plane" />
      <div className="motion-stack">
        <div className="motion-audio-sheet motion-audio-sheet-bottom" />
        <div className="motion-audio-sheet motion-audio-sheet-middle" />
        <div className="motion-audio-sheet motion-audio-sheet-front">
          <span>00:06</span>
          <div className="motion-wave">
            {audioLevels.map((level, index) => (
              <i key={index} style={{ '--level': `${level}px`, '--delay': `${index * 55}ms` }} />
            ))}
          </div>
          <strong>Wrap the loose end</strong>
        </div>
      </div>
    </div>
  )
}

export default function MotionShowcase() {
  const sectionRef = useRef(null)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    const section = sectionRef.current
    if (!section || !('IntersectionObserver' in window)) return

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        entry.target.dataset.visible = String(entry.isIntersecting)
      }
    }, { threshold: 0.1 })

    function syncVisibility() {
      section.dataset.documentHidden = String(document.hidden)
    }

    for (const scene of section.querySelectorAll('.motion-scene')) observer.observe(scene)
    document.addEventListener('visibilitychange', syncVisibility)
    syncVisibility()

    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', syncVisibility)
    }
  }, [])

  return (
    <section ref={sectionRef} className="motion-showcase product-width" data-paused={paused} aria-labelledby="motion-showcase-title">
      <div className="motion-showcase-header">
        <h2 id="motion-showcase-title">Tracking and spoken recaps</h2>
        <button className="site-button motion-pause" type="button" onClick={() => setPaused((value) => !value)}>
          <i className={paused ? 'landing-play-icon' : 'landing-pause-icon'} aria-hidden="true" />
          {paused ? 'Play animations' : 'Pause animations'}
        </button>
      </div>
      <div className="motion-showcase-grid">
        <article className="motion-showcase-card">
          <HandScene />
          <div className="motion-card-copy">
            <h3>Follow the movement</h3>
            <p>Landmarks on hands, faces, and bodies help the workspace track movement locally.</p>
            <a href="/workspace">Open the workspace <span aria-hidden="true">↗</span></a>
          </div>
        </article>
        <article className="motion-showcase-card">
          <AudioScene />
          <div className="motion-card-copy">
            <h3>Listen to a moment</h3>
            <p>Replay a timestamped action and hear the description of what happened.</p>
            <a href="/tutorial">Try the narrated tutorial <span aria-hidden="true">↗</span></a>
          </div>
        </article>
      </div>
    </section>
  )
}
