import assert from 'node:assert/strict'
import test from 'node:test'
import {
  elapsedLabel,
  orderEntries,
  recapFileName,
  recapJSON,
  recapMarkdown,
} from '../src/recapData.js'

const start = Date.UTC(2026, 10, 16, 11, 0)
const recap = {
  id: 'session-1',
  title: 'Tabletop <stand>',
  startedAt: start,
  notes: 'Top plate has two tabs.',
  entries: [
    {
      id: 'late-ai',
      kind: 'ai',
      source: 'movement',
      text: 'Possible contact with the stand.',
      startedAt: start + 9000,
      endedAt: start + 12000,
      observations: ['The top plate moves.'],
      uncertainty: ['The hands cover the joint.'],
      correction: 'The presenter steadies the plate.',
    },
    {
      id: 'first-marker',
      kind: 'marker',
      source: 'marker',
      text: 'Parts laid out',
      startedAt: start + 4000,
    },
  ],
}

test('Markdown retains ordered source labels, capture ranges, and annotations', () => {
  const markdown = recapMarkdown(recap)
  assert.match(markdown, /Tabletop \\<stand\\>/)
  assert.match(markdown, /Top plate has two tabs/)
  assert.ok(markdown.indexOf('00:04 · User marker') < markdown.indexOf('00:09 · AI description · Movement Auto Describe'))
  assert.ok(markdown.includes('2026-11-16T11:00:09.000Z to 2026-11-16T11:00:12.000Z'))
  assert.match(markdown, /Uncertainty[\s\S]*The hands cover the joint/)
  assert.match(markdown, /Presenter note or correction[\s\S]*The presenter steadies the plate/)
})

test('JSON retains original data and ordering does not mutate session state', () => {
  assert.deepEqual(JSON.parse(recapJSON(recap)).entries, orderEntries(recap.entries))
  assert.equal(JSON.parse(recapJSON(recap)).entries[1].source, 'movement')
  assert.equal(recap.entries[0].id, 'late-ai')
})

test('time and file labels work for long sessions and unsafe title characters', () => {
  assert.equal(elapsedLabel(0, 3_601_000), '1:00:01')
  assert.equal(elapsedLabel(5_000, 1_000), '00:00')
  assert.equal(recapFileName('Workshop / Part #1', 'md'), 'workshop-part-1.md')
  assert.equal(recapFileName('🗂', 'json'), 'movemento-recap.json')
})
