import { useEffect, useState, useSyncExternalStore } from 'react'
import { createClipRecorder } from './clipRecorder.js'

export function useClipRecorder() {
  const [recorder] = useState(() => createClipRecorder({
    Recorder: globalThis.MediaRecorder,
    Stream: globalThis.MediaStream,
    urlApi: globalThis.URL,
  }))
  const snapshot = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot, recorder.getSnapshot)

  useEffect(() => () => recorder.release(), [recorder])

  return {
    ...snapshot,
    start: recorder.start,
    recordAutomatic: recorder.recordAutomatic,
    isBusy: recorder.isBusy,
    stop: recorder.stop,
    cancel: recorder.cancel,
    deleteClip: recorder.deleteClip,
  }
}
