import assert from 'node:assert/strict'
import test from 'node:test'
import { CLIP_MAX_BYTES } from '../src/clipLimits.js'
import { validateUploadedVideo, videoDescriptionSpeech } from '../src/uploadedVideo.js'

test('accepts MP4 and WebM up to the shared clip byte limit', () => {
  assert.deepEqual(validateUploadedVideo({ name: 'step.webm', type: 'video/webm; codecs=vp9', size: CLIP_MAX_BYTES }), { mimeType: 'video/webm' })
  assert.deepEqual(validateUploadedVideo({ name: 'step.MP4', type: '', size: 32 }), { mimeType: 'video/mp4' })
})

test('declines unsupported, empty and oversized selections before an upload can start', () => {
  const video = { name: 'step.mp4', type: 'video/mp4', size: 32 }
  assert.match(validateUploadedVideo({ ...video, type: 'image/png' }).error, /MP4 or WebM/)
  assert.match(validateUploadedVideo({ ...video, name: 'step.mov', type: '' }).error, /MP4 or WebM/)
  assert.match(validateUploadedVideo({ ...video, size: 0 }).error, /empty/)
  assert.match(validateUploadedVideo({ ...video, size: CLIP_MAX_BYTES + 1 }).error, /10 MiB/)
})

test('spoken descriptions preserve action order and identify uncertain details', () => {
  assert.equal(videoDescriptionSpeech({
    summary: 'Two movements',
    observations: ['The person picks up a cup.', 'The person sets it down.'],
    uncertainty: ['The label is hard to see'],
  }), 'Video description. Two movements. Action 1. The person picks up a cup. Action 2. The person sets it down. Details the model could not confirm. The label is hard to see.')
})
