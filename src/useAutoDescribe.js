import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { createAutoActivitySpeech } from './autoActivitySpeech.js'
import { createAutoDescribe } from './autoDescribe.js'
import { createClipMotionSampler } from './clipMotion.js'

const narrationScope = (id) => `auto-describe:${id}`

export function useAutoDescribe(recorder, analyze, announceAutomatic, stopScope, onDescription) {
  const [speakEnabled, setSpeakEnabled] = useState(false)
  const [mode, setMode] = useState('timed')

  const [{ controller, cancelAutoSpeech, setAutoSpeech }] = useState(() => {
    const offer = createAutoActivitySpeech(announceAutomatic)
    let speechEnabled = false
    let latestScope = null

    function cancelAutoSpeech() {
      if (!latestScope) return
      stopScope(latestScope)
      latestScope = null
    }

    const controller = createAutoDescribe({
      recorder,
      analyze,
      createMotionSampler: createClipMotionSampler,
      onResult(entry) {
        onDescription?.(entry)
        if (!speechEnabled) return
        const scope = narrationScope(entry.sessionId)
        if (offer(entry, scope)) latestScope = scope
      },
      onStop(id) {
        if (latestScope === narrationScope(id)) cancelAutoSpeech()
      },
    })

    return {
      controller,
      cancelAutoSpeech,
      setAutoSpeech(enabled) {
        speechEnabled = enabled
        if (!enabled) cancelAutoSpeech()
      },
    }
  })

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const stop = useCallback((reason) => {
    controller.stop(reason)
    cancelAutoSpeech()
  }, [controller, cancelAutoSpeech])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) stop('Auto Describe stopped because this page became hidden.')
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stop()
    }
  }, [stop])

  function start(video) {
    if (document.hidden || controller.isActive() || recorder.isBusy()) return false
    cancelAutoSpeech()
    return controller.start(video?.srcObject, { mode, video })
  }

  function changeMode(value) {
    if (!controller.isActive() && (value === 'timed' || value === 'movement')) setMode(value)
  }

  function changeSpeech(enabled) {
    setAutoSpeech(enabled)
    setSpeakEnabled(enabled)
  }

  return { state, mode, changeMode, speakEnabled, start, stop, changeSpeech, isActive: controller.isActive }
}
