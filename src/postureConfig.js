// Starting thresholds for one front-facing person. Heights are in shoulder
// widths, and the minimum projected shoulder span is a fraction of image width.
// Validate the values with the physical camera before retuning.
export const raisedHandsConfig = {
  minimumVisibility: 0.55,
  minimumShoulderSpan: 0.08,
  enterAboveShoulder: 0.12,
  stayAboveShoulder: 0.035,
  rearmBelowShoulder: 0.075, // Clearly below the shoulder, outside the hysteresis band.
  confirmationMs: 500,
  coalesceMs: 500,
  neutralRearmMs: 300,
  maximumSampleGapMs: 320,
}

// Distances are in shoulder spans unless noted. These are initial heuristics
// for the image plane and can be tuned against real camera footage.
export const sidewaysExtensionConfig = {
  minimumVisibility: 0.6,
  minimumPresence: 0.5,
  minimumShoulderSpan: 0.055, // Fraction of image width.
  minimumHoldMs: 500,
  maximumSampleGapMs: 320,
  releaseMs: 700,
  recoveryHoldMs: 180,
  exitHoldMs: 180,
  entry: {
    minimumElbowReach: 0.26,
    minimumForearmReach: 0.2,
    minimumWristReach: 0.95,
    elbowDeviationFloor: 0.19,
    wristDeviationFloor: 0.23,
    maximumElbowSlope: 0.27,
    maximumWristSlope: 0.24,
    minimumElbowCosine: 0.91,
  },
  hold: {
    minimumElbowReach: 0.2,
    minimumForearmReach: 0.15,
    minimumWristReach: 0.8,
    elbowDeviationFloor: 0.27,
    wristDeviationFloor: 0.34,
    maximumElbowSlope: 0.37,
    maximumWristSlope: 0.31,
    minimumElbowCosine: 0.83,
  },
}

// Keep raised-hand history immediate while giving a developing wave speech priority.
export const postureSpeech = {
  raiseWaitMs: 350,
  waveCandidateWaitMs: 1100,
}
