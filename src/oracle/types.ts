export type OracleKind = "occlude" | "reveal" | "uvSelect" | "subtractive" | "comparePair" | "goldenOnly";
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

export interface MarkerMeta {
  id: string;
  /** Cell name (params text) the marker belongs to; set in sheets. */
  cell?: string;
  oracle: OracleKind;
  /** World-space AABB of the marker surface. */
  box: Box;
  /** Colour a correct viewer shows at the sample points. */
  expected: "green";
  /** comparePair: id of the reference marker (same cell) whose mean colour this marker must match. */
  pairWith?: string;
  samplePoints?: SamplePoint[];
  uvSelect?: UvSelectInfo;
  /**
   * Feature-specific JSON description of what the marker shows (layer stack, swatch pair, ...),
   * so a CPU simulator can reproduce it. Keep it small: it is written into manifest.json.
   */
  sim?: unknown;
}
