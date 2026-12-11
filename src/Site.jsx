import { lazy, Suspense, useEffect } from 'react'
import BrandSplash from './BrandSplash.jsx'
import './site.css'

const LandingPage = lazy(() => import('./LandingPage.jsx'))
const VideoDescriptionPage = lazy(() => import('./VideoDescriptionPage.jsx'))
const TutorialPage = lazy(() => import('./TutorialPage.jsx'))
const Workspace = lazy(() => import('./App.jsx'))
const SessionsPage = lazy(() => import('./RecapPages.jsx').then((page) => ({ default: page.SessionsPage })))
const SessionDetailPage = lazy(() => import('./RecapPages.jsx').then((page) => ({ default: page.SessionDetailPage })))
const SamplePage = lazy(() => import('./RecapPages.jsx').then((page) => ({ default: page.SamplePage })))

function Brand() {
  return <a className="product-brand" href="/" aria-label="Movemento home"><span className="product-symbol" aria-hidden="true"><i /></span>Movemento</a>
}

function SiteHeader({ page }) {
  return (
    <header className="product-header">
      <div className="product-header-inner">
        <Brand />
        <nav className="product-nav" aria-label="Main navigation">
          <a href="/workspace" aria-current={page === 'workspace' ? 'page' : undefined}>Workspace</a>
          <a href="/sessions" aria-current={page === 'sessions' ? 'page' : undefined}>Sessions</a>
          <a href="/describe-video" aria-current={page === 'describe-video' ? 'page' : undefined}>Describe a video</a>
          <a href="/tutorial" aria-current={page === 'tutorial' ? 'page' : undefined}>Tutorial</a>
          <a href="/help" aria-current={page === 'help' ? 'page' : undefined}>Help</a>
        </nav>
        <a className="product-header-cta" href={page === 'workspace' ? '/tutorial' : '/workspace'}>
          {page === 'workspace' ? 'Watch tutorial' : 'Open workspace'} <span aria-hidden="true">↗</span>
        </a>
      </div>
    </header>
  )
}

function SiteFooter() {
  return (
    <footer className="product-footer">
      <div className="product-footer-inner">
        <Brand />
        <p>Follow the movement. Keep the recap.</p>
        <nav aria-label="Footer navigation"><a href="/tutorial">Tutorial</a><a href="/sample">Sample recap</a><a href="/help">Help and privacy</a></nav>
      </div>
    </footer>
  )
}

function HelpPage() {
  return (
    <main className="help-page product-width">
      <p className="site-kicker">Movemento guide</p>
      <h1>Help &amp; privacy</h1>
      <p className="help-intro">Set up a demonstration, capture the moments that matter, and leave with a recap you can revisit.</p>
      <div className="help-grid">
        <section>
          <h2>Run a demonstration</h2>
          <ol>
            <li>Open the workspace and grant camera access. Point the camera at your work area.</li>
            <li>Add a title and select <strong>Mark moment</strong> whenever you want to capture a point in the timeline.</li>
            <li>Record and review a clip, then choose <strong>Describe this clip</strong> if you want Google Gemini to describe it. Use the voice controls to hear a description.</li>
            <li>Review the timeline and add your own clarifications. Save the text recap from the workspace.</li>
          </ol>
        </section>
        <section>
          <h2>Listen to a video description</h2>
          <p>Choose <a href="/tutorial">Play with narration in the tutorial</a> to hear each action. The video pauses while the step is spoken. Select Pause tutorial to pause both the picture and the narration.</p>
          <p>To use your own clip, open <a href="/describe-video">Describe a video</a> and select an MP4 or WebM. Movemento sends the selected video to Gemini when you select Describe video. Read the result on screen or use the read-aloud control.</p>
        </section>
        <section>
          <h2>Understand automatic capture</h2>
          <p><strong>Timed</strong> records at intervals. <strong>When movement happens</strong> buffers short clips in the browser and selects clips using image changes. Camera shifts and lighting can trigger this mode. Short actions can pass between samples or cross a clip boundary.</p>
          <p>Each automatic mode requires Start and sends selected clips within the displayed limits. Stop the session at any time. Google may still process a clip already submitted.</p>
        </section>
        <section>
          <h2>Know where your data goes</h2>
          <p>Live body, hand, and face tracking runs in your browser. Manual clips stay in browser memory until you request a description. Explicitly started Auto Describe sessions send selected clips to Google.</p>
          <p>Saved recap text is stored in your local Movemento database and belongs to the browser profile that saved it. Download an export to keep a copy you can move between browsers. Review <a href="https://ai.google.dev/gemini-api/terms">Google’s Gemini API terms and data-use policy</a> before sending a clip.</p>
        </section>
        <section>
          <h2>Review or delete a recap</h2>
          <p>Open <a href="/sessions">Sessions</a> to find a saved recap, rename it, export it, or delete it. The print view contains the title, notes, and attributed timeline.</p>
          <p>Save before you leave the workspace. Leaving the page stops the camera and ends automatic capture.</p>
        </section>
      </div>
      <a className="site-button site-button-primary" href="/workspace">Open workspace <span aria-hidden="true">↗</span></a>
    </main>
  )
}

function MissingPage() {
  return (
    <main className="help-page product-width">
      <h1>Page not found</h1>
      <p className="help-intro">Return home or open the workspace to start a demonstration.</p>
      <a className="site-button site-button-primary" href="/">Back to home</a>
    </main>
  )
}

function resolvePage(path) {
  switch (path) {
    case '/': return { page: 'home', title: 'Movemento', screen: <LandingPage /> }
    case '/workspace': return { page: 'workspace', title: 'Workspace', screen: <Workspace /> }
    case '/sessions': return { page: 'sessions', title: 'Saved sessions', screen: <SessionsPage /> }
    case '/describe-video': return { page: 'describe-video', title: 'Describe your video', screen: <VideoDescriptionPage /> }
    case '/tutorial': return { page: 'tutorial', title: 'Video tutorial', screen: <TutorialPage /> }
    case '/sample': return { page: 'sample', title: 'Sample demo', screen: <SamplePage /> }
    case '/help': return { page: 'help', title: 'Help and privacy', screen: <HelpPage /> }
    default: {
      const match = /^\/sessions\/([A-Za-z0-9_-]+)(\/print)?$/.exec(path)
      if (match) return {
        page: 'sessions', title: 'Session recap', print: Boolean(match[2]),
        screen: <SessionDetailPage id={match[1]} print={Boolean(match[2])} />,
      }
      return { page: 'missing', title: 'Page not found', screen: <MissingPage /> }
    }
  }
}

export default function Site() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/'
  const { page, title, screen, print } = resolvePage(path)

  useEffect(() => {
    document.title = page === 'home' ? title : `${title} · Movemento`
  }, [page, title])

  return (
    <div className="product-site" data-page={page}>
      {page === 'home' && <BrandSplash />}
      {!print && <a className="product-skip" href="#page-content">Skip to content</a>}
      {!print && <SiteHeader page={page} />}
      <div className="product-content" id="page-content" tabIndex={-1}>
        <Suspense fallback={<p className="product-loading product-width" role="status">Loading Movemento…</p>}>{screen}</Suspense>
      </div>
      {!print && <SiteFooter />}
    </div>
  )
}
