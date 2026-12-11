import { useEffect, useState } from 'react'
import './brand-splash.css'

const sessionKey = 'movemento.splashSeen'
const durationMs = 1000

function firstVisit() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  try {
    return !window.sessionStorage.getItem(sessionKey)
  } catch {
    return true
  }
}

export default function BrandSplash() {
  const [visible, setVisible] = useState(firstVisit)

  useEffect(() => {
    if (!visible) return
    try {
      window.sessionStorage.setItem(sessionKey, '1')
    } catch {
      // Storage may be unavailable in embedded or private browser contexts.
    }

    const dismiss = () => setVisible(false)
    const inputEvents = ['keydown', 'pointerdown', 'focusin']
    for (const event of inputEvents) document.addEventListener(event, dismiss, true)
    const timer = window.setTimeout(dismiss, durationMs)
    return () => {
      window.clearTimeout(timer)
      for (const event of inputEvents) document.removeEventListener(event, dismiss, true)
    }
  }, [visible])

  if (!visible) return null

  return (
    <div className="brand-splash" data-brand-splash aria-hidden="true">
      <div className="brand-splash-stage">
        <div className="brand-splash-rings" />
        <div className="brand-splash-block">
          <div className="brand-splash-face brand-splash-front"><span /></div>
          <div className="brand-splash-face brand-splash-side" />
          <div className="brand-splash-face brand-splash-top" />
        </div>
      </div>
      <span className="brand-splash-name">Movemento</span>
    </div>
  )
}
