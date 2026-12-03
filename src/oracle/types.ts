export type OracleKind = "occlude" | "reveal" | "uvSelect" | "subtractive" | "comparePair" | "mustDiffer" | "goldenOnly" | "mustRefuse";
/**
 * mustDiffer: a comparePair variant for shading extensions that cannot be reduced to core terms. The marker and its `pairWith` reference (the
 * same look WITHOUT the extension, or with a different parameter) must differ by more than the pair tolerance: a viewer that ignores the
 * extension (or the parameter) shows two matching swatches and fails. Weaker than a self-verifying oracle: it proves the look CHANGED, not
 * that it changed correctly.
 */
/**
 * mustRefuse: the asset is valid but REQUIRES something a viewer cannot know (an unknown extension). Its visible content
 * is a red X ("this should not have loaded"), so a correct viewer shows an error or nothing; a render that shows the X fails.
 */
export type Colour = "green" | "red" | "other";

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

/** A sample position inside a marker: s along +X (0..1, left to right), t down from the top (0..1). */
export interface SamplePoint {
  s: number;
  t: number;
}

/** What a uvSelect marker needs so a CPU simulator can reproduce what a viewer shows. */
export interface UvSelectInfo {
  /** Key of the texture the marker samples (resolved by the feature module). */
  atlas: string;
  /** UV at the left and right edge of the marker (u0 -> u1 across s). */
  u: [number, number];
  /** UV at the top and bottom edge of the marker (v0 -> v1 across t). */
  v: [number, number];
}

/** A rectangle on the screen in viewport fractions (0..1, y down). */
export interface ScreenBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where an animated marker is at one sample time: its world AABB and its sample points (fractions of that AABB). */
export interface TimedFrame {
  time: number;
  box: Box;
  samplePoints?: SamplePoint[];
}

/** The marker as it appears at `time` (animated markers carry one frame per sample time; others never change). */
export function markerAt<M extends { box: Box; samplePoints?: SamplePoint[]; timed?: TimedFrame[] }>(m: M, time: number): M {
  const f = m.timed?.find((x) => x.time === time);
  return f ? { ...m, box: f.box, samplePoints: f.samplePoints ?? m.samplePoints } : m;
}

export interface MarkerMeta {
  id: string;
  /** Cell name (params text) the marker belongs to; set in sheets. */
  cell?: string;
  oracle: OracleKind;
  /** World-space AABB of the marker surface. */
  box: Box;
  /**
   * Camera tests: the marker's rectangle on the SCREEN, as fractions of the viewport (x0,y0 = top-left corner,
   * y down; 0..1). When present the render check classifies this rectangle of the image instead of projecting
   * `box` through the harness's fixed front camera, and sample points are fractions of this rectangle.
   */
  screenBox?: ScreenBox;
  /**
   * Camera tests: nothing may be red here. The region shows only the background in a correct viewer (e.g. a red X
   * beyond the far plane that has to be clipped); a viewer that fails to clip it shows red. No green is required.
   */
  forbidRed?: true;
  /** Colour a correct viewer shows at the sample points. */
  expected: "green";
  /** comparePair: id of the reference marker (same cell) whose mean colour this marker must match. */
  pairWith?: string;
  samplePoints?: SamplePoint[];
  /** Animated markers: box / sample points at each of the test's sample times (`ManifestEntry.times`). */
  timed?: TimedFrame[];
  uvSelect?: UvSelectInfo;
  /**
   * Feature-specific JSON description of what the marker shows (layer stack, swatch pair, ...),
   * so a CPU simulator can reproduce it. Keep it small: it is written into manifest.json.
   */
  sim?: unknown;
}
