import test from 'node:test'
import assert from 'node:assert/strict'
import { descriptionRecapEntry, detectorRecapEntry, mergeRecapEntries, RECAP_ENTRY_LIMIT } from '../src/recapDraft.js'

test('recap stores observable AI text, capture range and uncertainty without storing any media', () => {
  const capture = { startedAt: 1741000000000, endedAt: 1741000006000, blob: new Blob(['video']) }
  const description = { summary: 'The instructor adjusts a lever.', observations: ['The lever turns.'], uncertainty: ['The label is out of view.'] }
  const entry = descriptionRecapEntry(1, 'movement', capture, description)
  assert.deepEqual(entry, {
    id: 'movement-1', kind: 'ai', source: 'movement', text: description.summary,
    startedAt: capture.startedAt, endedAt: capture.endedAt, observations: description.observations, uncertainty: description.uncertainty,
  })
})

test('delayed descriptions use capture order and refreshing the same description preserves a correction', () => {
  const detector = detectorRecapEntry({ id: 3, label: 'Waving', action: 'wave', side: 'left', timestamp: '2026-12-11T10:00:05.000Z' })
  const ai = { id: 'manual-1', kind: 'ai', source: 'manual', text: 'An object is lifted.', startedAt: detector.startedAt - 2000, correction: 'It was a wrench.' }
  const merged = mergeRecapEntries([detector], [ai])
  assert.deepEqual(merged.map(({ id }) => id), ['manual-1', 'detector-3'])
  assert.equal(merged[1].text, 'Waving · left arm')
  const refreshed = mergeRecapEntries(merged, [{ ...ai, text: 'A tool is lifted.', correction: undefined }])
  assert.equal(refreshed.length, 2)
  assert.equal(refreshed[0].correction, 'It was a wrench.')
})

test('recap drafts retain the latest bounded timeline entries', () => {
  const all = Array.from({ length: RECAP_ENTRY_LIMIT + 2 }, (_, index) => ({ id: `marker-${index}`, startedAt: index }))
  const retained = mergeRecapEntries([], all)
  assert.equal(retained.length, RECAP_ENTRY_LIMIT)
  assert.equal(retained[0].startedAt, 2)
})
