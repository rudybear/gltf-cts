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
  /**
   * Sample-point markers (white art with a few coloured features, e.g. a frame and a check stroke): a mutant often
   * flips only some of the points, so the green bar is higher: pass when at least this fraction of the points is
   * green, and a mutant is caught when fewer are. Real assets measure 1.0 in every renderer.
   */
  pointsGreenMin: 0.8,
  /** Sample-point markers: a mutant is also caught when at least this fraction of the points is red (real assets: none; one of five points = 0.2). */
  pointsRedMin: 0.1,
  /**
   * Animated (timed) markers have rim sample points hugging the check plate's edge: ANY failing point is a failure, so
   * the bar is "all but rounding": pass at least this fraction green and at most `timedRedMax` red; caught otherwise.
   */
  timedGreenMin: 0.97,
  timedRedMax: 0.02,
  /** Real render with status pass: at most this fraction of the WHOLE frame may be red (red means fail; see classify.redFraction). */
  frameRedMax: 0.003,
  /** comparePair: max per-channel difference (0..255) of the two swatches' mean colours still counted as equal. */
  pairTolerance: 24,
  /** mustDiffer: the real asset passes only when the two swatches' mean colours differ by MORE than this (max channel, 0..255); a mutant is caught when they differ by at most pairTolerance. */
  differMin: 24,
  /** Sample-point markers: patch radius in pixels is marker size / this, clamped to [1, 3]. */
  patchDivisor: 60
} as const;

export type Thresholds = typeof THRESHOLDS;
