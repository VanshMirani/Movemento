export const smoothingPresets = {
  // Initial display-only settings. Cutoffs use Hz, velocity uses normalized image units/s.
  low: { minCutoff: 3.5, beta: 3.2, derivativeCutoff: 2 },
  medium: { minCutoff: 2.15, beta: 2.8, derivativeCutoff: 2 },
}

export const smoothingLimits = {
  maxGapMs: 350,
  poseVisibility: 0.5,
  maxPoseAnchorDistance: 0.2,
  minPoseAnchorWidth: 0.04,
  maxPoseWidthRatio: 1.65,
  maxHandWristDistance: 0.18,
  handAssociationMargin: 0.045,
  handednessScore: 0.85,
}
