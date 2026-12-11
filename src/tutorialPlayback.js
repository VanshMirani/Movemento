import { tutorialSteps } from './tutorialSteps.js'

export const tutorialPlaybackInitial = {
  guided: true,
  index: 0,
  phase: 'paused',
  error: '',
}

export function createTutorialPlayback(video, { readAloud, stopSpeech, onChange }) {
  let state = tutorialPlaybackInitial
  let speech = null
  let playRequest = null
  let pendingSeek = null
  let lastSpoken = -1

  function update(changes) {
    if (Object.entries(changes).every(([key, value]) => state[key] === value)) return
    state = { ...state, ...changes }
    onChange(state)
  }

  function clearSpeech() {
    speech = null
    stopSpeech()
  }

  function pause() {
    if (state.phase === 'describing') lastSpoken = -1
    playRequest = null
    clearSpeech()
    video.pause()
    update({ phase: 'paused' })
  }

  function resumeVideo() {
    const request = {}
    playRequest = request
    update({ phase: 'playing', error: '' })
    void video.play().catch((error) => {
      if (playRequest === request && state.phase === 'playing' && error?.name !== 'AbortError') {
        update({ phase: 'paused', error: 'Video playback could not start. Try Play again.' })
      }
    })
  }

  function read(index, resume) {
    const step = tutorialSteps[index]
    const request = {}
    speech = request
    if (resume) {
      lastSpoken = index
      playRequest = null
      update({ phase: 'describing' })
      video.pause()
    }

    const accepted = readAloud(`${step.title}. ${step.text}`, (status) => {
      if (speech !== request) return
      speech = null
      if (!resume) return
      if (status === 'ended') resumeVideo()
      else {
        lastSpoken = -1
        update({ phase: 'paused' })
      }
    })

    if (!accepted && speech === request) {
      speech = null
      if (resume) resumeVideo()
    }
  }

  function applySeek() {
    if (pendingSeek === null || video.readyState === 0 || video.error) return false
    const target = pendingSeek
    pendingSeek = null
    video.currentTime = target
    return true
  }

  function currentIndex() {
    return Math.max(0, tutorialSteps.findLastIndex(({ at }) => at <= video.currentTime))
  }

  function sync() {
    if (pendingSeek !== null || video.seeking) return
    const index = currentIndex()
    update({ index })
    if (state.guided && state.phase === 'playing' && !video.paused && index !== lastSpoken) {
      read(index, true)
    }
  }

  function seek(index) {
    pause()
    lastSpoken = -1
    update({ index, error: '' })
    if (video.error) return
    pendingSeek = tutorialSteps[index].at
    applySeek()
  }

  function onPlay() {
    if (video.paused) return
    if (state.phase === 'describing') {
      video.pause()
      return
    }
    if (state.phase !== 'playing') {
      clearSpeech()
      update({ phase: 'playing', error: '' })
    }
    if (!applySeek()) sync()
  }

  function onNativePause() {
    if (state.phase === 'playing' && video.paused && !video.ended) pause()
  }

  function onSeeking() {
    if (state.phase === 'describing' && state.index !== currentIndex()) pause()
    else if (state.phase === 'playing') lastSpoken = -1
  }

  function onEnded() {
    playRequest = null
    lastSpoken = -1
    update({ phase: 'finished' })
  }

  function onError() {
    pause()
    update({ error: 'Video playback is unavailable. The written steps and speech controls are still available.' })
  }

  const listeners = {
    play: onPlay,
    pause: onNativePause,
    canplay: applySeek,
    loadedmetadata: applySeek,
    timeupdate() { if (!applySeek()) sync() },
    seeking: onSeeking,
    seeked: sync,
    ended: onEnded,
    error: onError,
  }
  for (const [event, listener] of Object.entries(listeners)) video.addEventListener(event, listener)

  return {
    togglePlayback() {
      if (state.phase === 'playing' || state.phase === 'describing') {
        pause()
        return
      }
      if (video.ended) seek(0)
      clearSpeech()
      // Start media and the first cue from the user's button press.
      resumeVideo()
      sync()
    },
    setGuided(guided) {
      update({ guided })
      if (!guided && state.phase === 'describing') {
        clearSpeech()
        resumeVideo()
      } else if (guided && state.phase === 'playing') {
        lastSpoken = -1
        sync()
      }
    },
    seek,
    readCurrent() {
      pause()
      read(state.index, false)
    },
    pause,
    dispose() {
      for (const [event, listener] of Object.entries(listeners)) video.removeEventListener(event, listener)
      playRequest = null
      clearSpeech()
      video.pause()
    },
  }
}
