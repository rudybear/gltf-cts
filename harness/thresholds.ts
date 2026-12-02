/**
 * Pass/fail thresholds of the render check. Colour classes come from `classifyColour` (src/raster/markers.ts):
 * green = G > R+60 and G > B+40, red = R > G+80 and R > B+80, everything else (white, grey, ...) is "other".
 */
export const THRESHOLDS = {
  /** Fraction of a marker rectangle trimmed from every side before classifying (avoids edges / antialiasing). */
  shrink: 0.15,
  /** Real asset: a marker passes when at least this fraction of its pixels is green ... */
  realGreenMin: 0.5,
  /** ... and at most this fraction is red. */
  realRedMax: 0.02,
  /** Mutant: a marker "catches" the mutant when at least this fraction of its pixels is red ... */
  mutantRedMin: 0.25,
  /** ... or when less than this fraction is green (clearly not green). */
  mutantGreenMax: 0.5,
  /** comparePair: max per-channel difference (0..255) of the two swatches' mean colours still counted as equal. */
  pairTolerance: 24,
  /** Sample-point markers: patch radius in pixels is marker size / this, clamped to [1, 3]. */
  patchDivisor: 60
} as const;

export type Thresholds = typeof THRESHOLDS;
