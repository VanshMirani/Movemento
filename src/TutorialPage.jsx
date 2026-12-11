import { useEffect, useRef, useState } from 'react'
import { useNarration } from './useNarration.js'
import { createTutorialPlayback, tutorialPlaybackInitial } from './tutorialPlayback.js'
import { tutorialSteps } from './tutorialSteps.js'
import './tutorial.css'

const source = 'https://commons.wikimedia.org/wiki/File:Figure-eight_knot.webm'
const license = 'https://creativecommons.org/licenses/by-sa/4.0/'

function timestamp(seconds) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

export default function TutorialPage() {
  const videoRef = useRef(null)
  const controls = useRef(null)
  const [playback, setPlayback] = useState(tutorialPlaybackInitial)
  const { state: speech, readAloud, stop: stopSpeech } = useNarration()

  useEffect(() => {
    const player = createTutorialPlayback(videoRef.current, { readAloud, stopSpeech, onChange: setPlayback })
    controls.current = player
    window.addEventListener('pagehide', player.pause)
    return () => {
      window.removeEventListener('pagehide', player.pause)
      controls.current = null
      player.dispose()
    }
  }, [readAloud, stopSpeech])

  const running = playback.phase === 'playing' || playback.phase === 'describing'
  const playLabel = playback.guided && speech.supported ? 'Play with narration' : 'Play video'

  return (
    <main className="tutorial-page product-width">
      <header className="tutorial-intro">
        <p className="site-kicker">Movemento tutorial</p>
        <h1>Tie a figure-eight knot.</h1>
        <p>Movemento helps people follow hands-on demonstrations when the camera view is hard to see. Play this short rope demonstration with spoken descriptions. The video pauses at each step until the narration finishes.</p>
      </header>

      <div className="tutorial-layout">
        <figure className="tutorial-player">
          <div className="tutorial-listening">
            <h2>Watch or listen</h2>
            <div className="tutorial-listening-controls">
              <button
                type="button" className="site-button site-button-primary"
                onClick={() => controls.current?.togglePlayback()}
              >
                {running ? 'Pause tutorial' : playLabel}
              </button>
              <label className="tutorial-check">
                <input
                  type="checkbox" checked={playback.guided} disabled={!speech.supported}
                  onChange={(event) => controls.current?.setGuided(event.currentTarget.checked)}
                />
                Narrate actions
              </label>
              <button
                type="button" className="site-button" aria-disabled={!speech.active}
                onClick={() => { if (speech.active) controls.current?.pause() }}
              >
                Stop narration
              </button>
            </div>
            {!speech.supported && <p>Spoken narration is unavailable in this browser. Your screen reader can read the written steps.</p>}
            {speech.error && <p className="tutorial-error" role="status">Narration could not play. Select Play with narration to try again, or use the written steps.</p>}
            {playback.phase === 'describing' && <p>Video paused for the spoken step.</p>}
            {playback.phase === 'finished' && <p role="status">Tutorial complete.</p>}
          </div>
          <div className="tutorial-video">
            <video
              ref={videoRef}
              src="/tutorial/figure-eight-knot.webm"
              controls
              playsInline
              preload="metadata"
              aria-label="Figure-eight knot video tutorial"
            >
              <track kind="captions" src="/tutorial/figure-eight-knot.en.vtt" srcLang="en" label="English visual steps" default />
            </video>
          </div>
          {playback.error && <p className="tutorial-error tutorial-media-error" role="alert">{playback.error}</p>}
          <figcaption>
            <a href={source}>Figure-eight knot</a> by Matemateca (IME/USP) / Rodrigo Tetsuo Argenton.
            {' '}<a href={license}>CC BY-SA 4.0</a>. Wikimedia’s 480p version with separate captions written for Movemento.
          </figcaption>
        </figure>

        <section className="tutorial-steps" aria-labelledby="tutorial-steps-title">
          <div className="tutorial-steps-heading">
            <h2 id="tutorial-steps-title">Follow the steps</h2>
            <button className="site-button" type="button" onClick={() => controls.current?.readCurrent()} disabled={!speech.supported}>
              Read current step
            </button>
          </div>
          <ol>
            {tutorialSteps.map((step, index) => (
              <li key={step.at} className={index === playback.index ? 'tutorial-step current' : 'tutorial-step'}>
                <button
                  type="button" onClick={() => controls.current?.seek(index)}
                  aria-current={index === playback.index ? 'step' : undefined}
                >
                  <time dateTime={`PT${step.at}S`}>{timestamp(step.at)}</time>
                  <span>{step.title}</span>
                </button>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <section className="tutorial-next" aria-labelledby="tutorial-next-title">
        <div>
          <h2 id="tutorial-next-title">Try it with your own video.</h2>
          <p>Choose a video from your device to get a written description of its visual actions, then listen to it aloud.</p>
        </div>
        <a className="site-button site-button-primary" href="/describe-video">Upload your own video <span aria-hidden="true">↗</span></a>
      </section>
    </main>
  )
}
