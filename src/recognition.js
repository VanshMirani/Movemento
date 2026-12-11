import { createRaisedHandsDetector } from './raisedHands.js'
import { createSidewaysExtensionDetector } from './sidewaysExtension.js'
import { createWaveDetector } from './waveDetector.js'
import { postureSpeech } from './postureConfig.js'
import { createRecognitionDiagnostics } from './recognitionDiagnostics.js'

export function createRecognition(createEvent = (event) => event, report) {
  const diagnostics = typeof report === 'function'
  const waving = createWaveDetector({ diagnostics })
  const raisedHands = createRaisedHandsDetector({ diagnostics })
  const sideways = createSidewaysExtensionDetector({ diagnostics })
  const trace = diagnostics ? createRecognitionDiagnostics(report) : null
  let pendingRaised = null

  function coordinate(timestampMs, wave, raised, extended, fresh) {
    const postureStatus = extended.status === 'active' ? 'arms_extended' : raised.status
    const events = []
    const announcements = []

    if (wave.status === 'waving' || pendingRaised?.side !== postureStatus) {
      pendingRaised = null
    }

    for (const observed of [...wave.events, ...extended.events, ...raised.events]) {
      // A near-horizontal reach can also put a wrist just above its shoulder.
      if (observed.action === 'hands_raised' && postureStatus === 'arms_extended') continue

      const event = createEvent(observed)
      events.push(event)

      if (observed.action !== 'hands_raised') {
        announcements.push(event)
      } else if (wave.status !== 'waving' && observed.side === postureStatus) {
        // A raised wrist may settle before the temporal detector confirms its wave.
        pendingRaised = { event, side: observed.side, confirmedAt: timestampMs }
      }
    }

    if (fresh && pendingRaised) {
      const age = timestampMs - pendingRaised.confirmedAt
      const delay = wave.status === 'candidate' ? postureSpeech.waveCandidateWaitMs : postureSpeech.raiseWaitMs
      if (age >= delay) {
        announcements.push(pendingRaised.event)
        pendingRaised = null
      }
    }

    const result = { actionStatus: wave.status, postureStatus, events, announcements }
    trace?.(timestampMs, fresh, wave, raised, extended, result)
    return result
  }

  return {
    observe(timestampMs, landmarks, aspectRatio) {
      return coordinate(
        timestampMs,
        waving.observe(timestampMs, landmarks, aspectRatio),
        raisedHands.observe(timestampMs, landmarks, aspectRatio),
        sideways.observe(timestampMs, landmarks, aspectRatio),
        true,
      )
    },
    expire(timestampMs) {
      return coordinate(
        timestampMs,
        waving.expire(timestampMs),
        raisedHands.expire(timestampMs),
        sideways.expire(timestampMs),
        false,
      )
    },
  }
}
