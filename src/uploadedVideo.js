import { CLIP_MAX_BYTES } from './clipLimits.js'

export const uploadVideoAccept = '.mp4,.webm,video/mp4,video/webm'
export const uploadVideoLimitMiB = CLIP_MAX_BYTES / (1024 * 1024)

const supportedTypes = new Set(['video/mp4', 'video/webm'])

export function uploadedVideoType(file) {
  const type = (file.type || '').split(';', 1)[0].trim().toLowerCase()
  if (supportedTypes.has(type)) return type

  // Some file pickers leave the type unset. The API verifies the actual container.
  if (type && type !== 'application/octet-stream') return ''
  const extension = /\.(mp4|webm)$/i.exec(file.name)?.[1]
  return extension ? `video/${extension.toLowerCase()}` : ''
}

export function validateUploadedVideo(file) {
  const mimeType = uploadedVideoType(file)
  if (!mimeType) return { error: 'Choose an MP4 or WebM video.' }
  if (!file.size) return { error: 'The selected video is empty. Choose another file.' }
  if (file.size > CLIP_MAX_BYTES) return { error: `Choose a video that is ${uploadVideoLimitMiB} MiB or smaller.` }
  return { mimeType }
}

function endedSentence(text) {
  return /[.!?]$/.test(text) ? text : `${text}.`
}

export function videoDescriptionSpeech({ summary, observations, uncertainty }) {
  return [
    'Video description.',
    endedSentence(summary),
    ...observations.map((observation, index) => `Action ${index + 1}. ${endedSentence(observation)}`),
    ...(uncertainty.length ? ['Details the model could not confirm.', ...uncertainty.map(endedSentence)] : []),
  ].join(' ')
}
