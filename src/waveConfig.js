// Initial heuristics for one person facing the camera. Distances are in
// shoulder widths unless a field is explicitly expressed in image units.
// Validate these starting thresholds with real camera footage before retuning.
export const waveConfig = {
  minimumVisibility: 0.55,
  minimumShoulderSpan: 0.08, // Fraction of image width, rejects tiny or side-on poses.
  wristBelowShoulderTolerance: 0.12,
  wristAboveElbowMinimum: 0.08,
  historyMs: 2000,
  maximumSampleGapMs: 320,
  minimumSamples: 7,
  minimumSequenceMs: 380,
  minimumStrokeMs: 100,
  maximumStrokeGapMs: 720,
  minimumStrokeDistance: 0.23,
  minimumStrokes: 3,
  activityDistance: 0.11,
  stillnessMs: 700,
  loweredArmMs: 180,
  trackingLossMs: 500,
  cooldownMs: 300,
}
