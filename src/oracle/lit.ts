/**
 * The "lit" staging shared by the harness pages and the CPU simulators of the shading oracles (browser-safe).
 * harness/page/lighting.ts re-exports it, so the pages and the simulators use the same light.
 */
export type V3 = [number, number, number];

export const LIT = {
  /** Direction the light travels (glTF world space; +Z points at the camera). N.L of a +Z facing surface is 0.9; tilted toward -X (away from the sun) much less. */
  direction: [-0.35, -0.25, -0.9] as V3,
  /** Fraction of the flat staging's ambient that remains in the lit staging. */
  ambient: 0.3,
  /** Directional light strength as a fraction of the "albedo-exact" unit (a white matte surface facing the light at N.L = 1 would reach this). */
  sun: 0.7
};

export const norm3 = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
export const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const add3 = (...vs: V3[]): V3 => vs.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]] as V3, [0, 0, 0] as V3);

/** Unit vector from the surface toward the light. */
export const toLight = (): V3 => norm3(scale3(LIT.direction, -1));

/** Lambert intensity of a matte white surface with shading normal `n` in the lit staging (diffuse only, linear). */
export function litIntensity(n: V3): number {
  return LIT.ambient + LIT.sun * Math.max(0, dot3(norm3(n), toLight()));
}
/** Sim tolerance for "these two swatches look the same" (linear intensity; the harness compares 8-bit means with 24/255). */
export const LIT_TOL = 0.06;
