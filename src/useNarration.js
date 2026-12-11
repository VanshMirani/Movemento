import { useCallback, useEffect, useRef, useState } from 'react'
import { createNarrator } from './narration'

const initialState = {
  supported: false,
  enabled: false,
  voices: [],
  voiceUri: '',
  status: 'Off',
  error: '',
  active: false,
}

export function useNarration() {
  const narratorRef = useRef(null)
  const [state, setState] = useState(initialState)

  useEffect(() => {
    let mounted = true
    const narrator = createNarrator({
      synthesis: window.speechSynthesis,
      Utterance: window.SpeechSynthesisUtterance,
      notify(next) {
        if (mounted) setState(next)
      },
    })
    narratorRef.current = narrator

    return () => {
      mounted = false
      narratorRef.current = null
      narrator.dispose()
    }
  }, [])

  const announce = useCallback((event) => narratorRef.current?.announce(event), [])
  const stop = useCallback(() => narratorRef.current?.stop(), [])
  const announceAutomatic = useCallback((text, scope) => narratorRef.current?.announceAutomatic(text, scope), [])
  const stopScope = useCallback((scope) => narratorRef.current?.stopScope(scope), [])

  const readAloud = useCallback((text, onSettled) => narratorRef.current?.readAloud(text, onSettled) ?? false, [])

  return {
    state,
    announce,
    stop,
    announceAutomatic,
    stopScope,
    setEnabled: (enabled, lastEventId) => narratorRef.current?.setEnabled(enabled, lastEventId),
    selectVoice: (uri) => narratorRef.current?.selectVoice(uri),
    testVoice: () => narratorRef.current?.testVoice(),
    readAloud,
  }
}
