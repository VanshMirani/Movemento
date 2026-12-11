import assert from 'node:assert/strict'
import test from 'node:test'
import { actionLabels, activityLabel, postureLabels, spokenText } from '../src/observationLabels.js'

test('maps every confirmed observation to its status, history label and spoken phrase', () => {
  const cases = [
    [{ action: 'wave' }, actionLabels.waving, 'Waving', 'Wave', 'Waving detected.'],
    [{ action: 'hands_raised', side: 'left' }, postureLabels.left, 'Left hand raised', 'Left hand raised', 'Left hand is raised.'],
    [{ action: 'hands_raised', side: 'right' }, postureLabels.right, 'Right hand raised', 'Right hand raised', 'Right hand is raised.'],
    [{ action: 'hands_raised', side: 'both' }, postureLabels.both, 'Both hands raised', 'Both hands raised', 'Both hands are raised.'],
    [{ action: 'arms_extended' }, postureLabels.arms_extended, 'Arms extended sideways', 'Arms extended sideways', 'Arms are extended sideways.'],
  ]
  for (const [event, visible, status, label, speech] of cases) {
    assert.equal(visible, status)
    assert.equal(activityLabel(event), label)
    assert.equal(spokenText(event), speech)
  }
})
