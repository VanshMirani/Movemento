import { spokenText } from './observationLabels.js'

const sampleText = 'Movemento voice announcements are ready.'
const MAX_MANUAL_SPEECH_LENGTH = 3000
const blockedMessage = 'The browser blocked speech. Select Test voice to try it from a button press.'
const speechErrorMessage = 'Voice playback failed. Select Test voice or choose a different voice.'

function voicePriority(voice) {
  if (voice.localService && /^en(?:[-_]|$)/i.test(voice.lang)) return 0
  return voice.default ? 1 : 2
}

function preferredVoice(voices, currentUri) {
  // Keep the current automatic selection across reorderings within the same priority.
  let preferred = voices.find((voice) => voice.voiceURI === currentUri)
  for (const voice of voices) {
    if (!preferred || voicePriority(voice) < voicePriority(preferred)) preferred = voice
  }
  return preferred
}

export function createNarrator({
  synthesis,
  Utterance,
  notify,
  now = () => performance.now(),
  maxPendingAgeMs = 2000,
  startTimeoutMs = 5000,
  stepTimeoutMs = 25_000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const supported = typeof synthesis?.speak === 'function'
    && typeof synthesis.cancel === 'function'
    && typeof synthesis.getVoices === 'function'
    && typeof Utterance === 'function'

  let enabled = false
  let disposed = false
  let automaticBlocked = false
  let lastEventId = 0
  let voices = []
  let preferredUri = ''
  let voiceUri = ''
  let error = ''
  let active = null
  let pending = null

  function publish() {
    if (disposed) return

    let status = enabled ? 'Ready' : 'Off'
    if (!supported || error) status = 'Unavailable'
    if (active) status = active.started ? 'Speaking' : 'Ready'

    notify({ supported, enabled, voices, voiceUri, status, error, active: Boolean(active) })
  }

  function readVoices() {
    try {
      voices = Array.from(synthesis.getVoices())
        .filter((voice) => voice && typeof voice.voiceURI === 'string' && voice.voiceURI)
    } catch {
      voices = []
    }
  }

  function resolveVoice() {
    const selected = voices.find((candidate) => candidate.voiceURI === preferredUri)
    if (!selected) preferredUri = ''
    const voice = selected ?? preferredVoice(voices, voiceUri)
    voiceUri = voice?.voiceURI ?? ''
    return voice
  }

  function refreshVoices() {
    if (disposed) return
    readVoices()
    resolveVoice()
    publish()
  }

  function releaseSpeech() {
    const submission = active
    if (!submission) return false

    active = null
    const { utterance, startTimer, finishTimer } = submission
    clearTimer(startTimer)
    clearTimer(finishTimer)
    utterance.onstart = null
    utterance.onend = null
    utterance.onerror = null
    return true
  }

  function cancelActive() {
    // The native queue is shared. Only cancel a submission owned by this narrator.
    if (!releaseSpeech()) return
    try {
      synthesis.cancel()
    } catch {
      error = 'Speech could not be stopped by the browser.'
    }
  }

  function cancelSpeech() {
    pending = null
    cancelActive()
  }

  function playPending() {
    const next = pending
    pending = null
    if (!enabled || !next || now() - next.createdAt > maxPendingAgeMs) return false
    speak(next.text, false, next.scope)
    return true
  }

  function enqueue(text, scope) {
    if (!supported || disposed || !enabled || automaticBlocked || !text) return false

    if (active) {
      // Local detector speech keeps its place ahead of an automatic description.
      if (scope && pending && !pending.scope) return false
      pending = { text, scope, createdAt: now() }
    } else {
      speak(text, false, scope)
    }
    return true
  }

  function finishSpeech(submission, failure = '') {
    if (active !== submission) return

    releaseSpeech()
    if (failure) {
      pending = null
      if (failure === 'not-allowed') {
        automaticBlocked = true
        error = blockedMessage
      } else if (failure !== 'canceled' && failure !== 'interrupted') {
        error = speechErrorMessage
      }
    } else if (submission.isTest) {
      automaticBlocked = false
    }
    if (failure || !playPending()) publish()
    submission.onSettled?.(failure ? 'error' : 'ended')
  }

  function failToPlay(onSettled, message) {
    cancelSpeech()
    error = message
    publish()
    onSettled?.('error')
  }

  function speak(text, isTest = false, scope, onSettled) {
    readVoices()
    const voice = resolveVoice()
    error = ''

    let submission
    try {
      const utterance = new Utterance(text)
      if (voice) utterance.voice = voice
      utterance.lang = voice?.lang || 'en'

      submission = { utterance, isTest, scope, onSettled, started: false }
      active = submission
      utterance.onstart = () => {
        if (active !== submission) return
        clearTimer(submission.startTimer)
        submission.started = true
        if (isTest) automaticBlocked = false
        if (onSettled) {
          submission.finishTimer = setTimer(() => {
            if (active === submission) failToPlay(onSettled, 'Speech did not finish. Try reading the step again.')
          }, stepTimeoutMs)
        }
        publish()
      }
      utterance.onend = () => finishSpeech(submission)
      utterance.onerror = (event) => finishSpeech(submission, event?.error || 'synthesis-failed')
      submission.startTimer = setTimer(() => {
        if (active !== submission || submission.started) return
        failToPlay(onSettled, onSettled
          ? 'Speech did not start. Select a read-aloud control to try again.'
          : 'Speech did not start. Select Test voice or choose a different voice.')
      }, startTimeoutMs)
      synthesis.speak(utterance)
    } catch (failure) {
      if (submission && active !== submission) return
      releaseSpeech()
      pending = null
      if (failure?.name === 'NotAllowedError') {
        automaticBlocked = true
        error = blockedMessage
      } else {
        error = speechErrorMessage
      }
      publish()
      onSettled?.('error')
      return
    }
    publish()
  }

  function speakManually(text, onSettled) {
    if (!supported || disposed || typeof text !== 'string' || !text.trim()) return false
    cancelSpeech()
    speak(text.trim().slice(0, MAX_MANUAL_SPEECH_LENGTH), true, undefined, onSettled)
    return true
  }

  if (supported) {
    synthesis.addEventListener?.('voiceschanged', refreshVoices)
    refreshVoices()
  } else {
    publish()
  }

  return {
    setEnabled(value, historyEndId = 0) {
      if (!supported || disposed) return
      if (Number.isSafeInteger(historyEndId)) lastEventId = Math.max(lastEventId, historyEndId)
      enabled = Boolean(value)
      if (!enabled) {
        automaticBlocked = false
        error = ''
        cancelSpeech()
      }
      publish()
    },
    selectVoice(uri) {
      if (!supported || disposed) return
      readVoices()
      preferredUri = uri
      resolveVoice()
      publish()
    },
    announce(event) {
      const id = event?.id
      if (disposed || !Number.isSafeInteger(id) || id <= lastEventId) return
      lastEventId = id

      enqueue(spokenText(event))
    },
    announceAutomatic(text, scope) {
      return typeof scope === 'string' && Boolean(scope) && enqueue(text, scope)
    },
    stopScope(scope) {
      if (disposed || !scope) return
      if (pending?.scope === scope) pending = null
      if (active?.scope !== scope) return
      cancelActive()
      if (!playPending()) publish()
    },
    testVoice() { speakManually(sampleText) },
    readAloud: speakManually,
    stop() {
      if (disposed) return
      cancelSpeech()
      publish()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (supported) synthesis.removeEventListener?.('voiceschanged', refreshVoices)
      cancelSpeech()
    },
  }
}
