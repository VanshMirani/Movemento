const waving = { status: 'Waving', label: 'Wave', speech: 'Waving detected.' }
const raisedHands = {
  left: { label: 'Left hand raised', speech: 'Left hand is raised.' },
  right: { label: 'Right hand raised', speech: 'Right hand is raised.' },
  both: { label: 'Both hands raised', speech: 'Both hands are raised.' },
}
const sideways = { label: 'Arms extended sideways', speech: 'Arms are extended sideways.' }

export const actionLabels = {
  idle: 'Waiting for camera',
  observing: 'Observing',
  candidate: 'Observing',
  waving: waving.status,
  insufficient: 'Insufficient tracking',
}

export const postureLabels = {
  idle: 'Waiting for camera',
  neutral: 'Neither hand raised',
  candidate: 'Checking posture',
  left: raisedHands.left.label,
  right: raisedHands.right.label,
  both: raisedHands.both.label,
  arms_extended: sideways.label,
  unknown: 'Insufficient tracking',
}

function observationFor({ action, side }) {
  if (action === 'wave') return waving
  if (action === 'arms_extended') return sideways
  if (action === 'hands_raised' && Object.hasOwn(raisedHands, side)) return raisedHands[side]
  return undefined
}

export function activityLabel(event) {
  return observationFor(event)?.label
}

export function spokenText(event) {
  return observationFor(event)?.speech
}
