import { raisedHandsConfig } from './postureConfig.js'

const MINIMUM_REPORT_INTERVAL_MS = 250
const eventSummary = ({ action, side }) => ({ action, side })

export function createRecognitionDiagnostics(report) {
  let latestPoseAt = -Infinity
  let reportedAt = -Infinity
  let lastFingerprint = ''

  return (timestampMs, fresh, wave, raised, sideways, result) => {
    if (fresh) latestPoseAt = timestampMs
    else if (timestampMs - latestPoseAt <= raisedHandsConfig.maximumSampleGapMs) return

    const { actionStatus, postureStatus, events, announcements } = result
    const detectorEmitted = wave.events.length || raised.events.length || sideways.events.length
    if (!detectorEmitted && !announcements.length && timestampMs - reportedAt < MINIMUM_REPORT_INTERVAL_MS) return

    const summarize = (detector) => ({
      evaluated: fresh,
      status: detector.status,
      ...detector.debug,
      emitted: detector.events.map(eventSummary),
    })
    const snapshot = {
      waving: summarize(wave),
      raisedHands: summarize(raised),
      sidewaysExtension: summarize(sideways),
      presentation: { actionStatus, postureStatus },
      history: events.map(eventSummary),
      narration: announcements.map(eventSummary),
    }
    const fingerprint = JSON.stringify(snapshot)
    if (fingerprint === lastFingerprint && !detectorEmitted && !announcements.length) return

    lastFingerprint = fingerprint
    reportedAt = timestampMs
    report({ timestampMs, ...snapshot })
  }
}
