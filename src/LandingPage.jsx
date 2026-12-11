import { Component, lazy, Suspense, useState } from 'react'
import MotionShowcase from './MotionShowcase.jsx'
import './landing.css'

const DemonstrationScene = lazy(() => import('./DemonstrationScene'))

const workflow = [
  {
    icon: 'camera',
    title: 'Show the demonstration',
    description: 'Open the workspace and frame the task, whether it’s a workshop technique or a classroom experiment.',
  },
  {
    icon: 'description',
    title: 'Describe a moment',
    description: 'Review a short clip before sending it for a description, or start automatic mode for selected moments.',
  },
  {
    icon: 'recap',
    title: 'Keep the recap',
    description: 'Save descriptions, corrections, and your own markers as a timestamped record of the demonstration.',
  },
]

class SceneBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

function HeroVisual() {
  const [paused, setPaused] = useState(false)
  const [canAnimate, setCanAnimate] = useState(false)

  return (
    <figure className="landing-visual">
      <SceneBoundary>
        <Suspense fallback={null}>
          <DemonstrationScene paused={paused} onMotionSupport={setCanAnimate} />
        </Suspense>
      </SceneBoundary>
      <div className="landing-visual-corners" aria-hidden="true"><span /><span /><span /><span /></div>
      <div className="landing-visual-header">
        <span><i aria-hidden="true" /> 3D demonstration</span>
        {canAnimate && (
          <button type="button" className="landing-motion-button" onClick={() => setPaused((value) => !value)}>
            <i className={paused ? 'landing-play-icon' : 'landing-pause-icon'} aria-hidden="true" />
            <span className="landing-sr-only">{paused ? 'Play hero animation' : 'Pause hero animation'}</span>
          </button>
        )}
      </div>
      <figcaption className="landing-visual-caption">
        <span className="landing-caption-symbol" aria-hidden="true"><i /><i /><i /><i /></span>
        <div>
          <div className="landing-caption-label"><strong>Sample description</strong><span>00:04–00:09</span></div>
          <p>The demonstrator lifts the block from the workbench.</p>
        </div>
      </figcaption>
    </figure>
  )
}

export default function LandingPage() {
  return (
    <main className="landing-page" id="main-content">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-lead">
          <h1 id="landing-title">Follow the movement.<br /><span>Hear what happened.</span></h1>
          <p>Follow a hands-on demonstration even when the camera view is hard to see. Movemento describes selected clips and brings the important moments together in a recap.</p>
          <div className="landing-actions">
            <a className="landing-action landing-primary" href="/workspace">Open workspace <span aria-hidden="true">↗</span></a>
            <a className="landing-action landing-secondary" href="/tutorial"><i className="landing-play-icon" aria-hidden="true" /> Watch tutorial</a>
          </div>
          <p className="landing-privacy"><span aria-hidden="true" /> <a className="landing-upload-link" href="/describe-video">Describe a video from your device</a></p>
        </div>
        <HeroVisual />
      </section>

      <section className="landing-guide" aria-labelledby="landing-guide-title">
        <div className="landing-guide-intro">
          <h2 id="landing-guide-title">From demonstration to recap.</h2>
          <p>A teacher can demonstrate a small assembly, mark the moment a part clicks into place, and share the sequence with learners afterward.</p>
        </div>
        <ol className="landing-workflow">
          {workflow.map(({ icon, title, description }) => (
            <li key={title}>
              <span className="landing-workflow-icon" data-icon={icon} aria-hidden="true"><i /></span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>
      <MotionShowcase />
    </main>
  )
}
