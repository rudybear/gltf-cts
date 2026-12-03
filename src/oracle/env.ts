/**
 * The deterministic procedural environment of the "env" staging (browser-safe, shared by the harness pages, the site viewers and
 * the unit tests). It is image-based lighting only: no ambient light, no sun.
 *
 * Design: radiance depends ONLY on elevation (the angle above the XZ plane), never on azimuth. Engines disagree on where the seam
 * of an equirectangular map lies and which way u runs; an environment that is constant around the vertical axis is identical in
 * all of them (only "up" must agree, and a flipped sky shows at once). Elevation bands, from the ground up:
 *
 *   -90..-12   ground      dim warm grey
 *   -12..+12   horizon     mid grey
 *   +12..+30   sky         bluish
 *   +30..+70   SOFTBOX     radiance 10: the "bright light source" Khronos recommends for coat/sheen tests (ClearCoatTest README)
 *   +70..+90   zenith      bluish
 *
 * With the orthographic camera looking down -Z every pixel's view vector is +Z, so a sphere's normal at elevation phi reflects the
 * environment at elevation 2 phi. The softbox therefore shows as a horizontal highlight band on every sphere between y = 0.26 R and
 * y = 0.57 R (see HOT below), exactly where the coated / sheen / specular / iridescent look differs from the plain material.
 * Tints are mild: nothing in the environment reads green or red.
 */
export type RGB = [number, number, number];

export const ENV_WIDTH = 64;
export const ENV_HEIGHT = 256;

interface Band { to: number; rgb: RGB }
/** Upper edge (degrees of elevation) and linear radiance of each band. */
const BANDS: Band[] = [
  { to: -12, rgb: [0.07, 0.065, 0.06] },
  { to: 12, rgb: [0.3, 0.31, 0.33] },
  { to: 30, rgb: [0.35, 0.38, 0.45] },
  { to: 70, rgb: [10, 9.7, 9.2] },
  { to: 90.001, rgb: [0.3, 0.34, 0.42] }
];

/** Linear radiance seen along a direction of elevation `deg` (-90 .. 90). */
export function envRadiance(deg: number): RGB {
  for (const b of BANDS) if (deg < b.to) return b.rgb;
  return BANDS[BANDS.length - 1].rgb;
}

/** Where the softbox band reflects on a sphere seen from +Z (fractions of the radius R, measured from the centre): y in [HOT.y0, HOT.y1] R. */
export const HOT = { y0: 0.3, y1: 0.52, halfWidth: 0.45 } as const;

export type EnvKind = "softbox" | "furnace";
/** The "furnace" staging: radiance 1 in every direction. */
const radianceOf = (kind: EnvKind, deg: number): RGB => (kind === "furnace" ? [1, 1, 1] : envRadiance(deg));

/** Equirectangular map, RGBA float, row 0 = the SOUTH pole (three.js DataTexture order). */
export function envFloats(kind: EnvKind = "softbox"): Float32Array {
  const out = new Float32Array(ENV_WIDTH * ENV_HEIGHT * 4);
  for (let j = 0; j < ENV_HEIGHT; j++) {
    const rgb = radianceOf(kind, -90 + ((j + 0.5) / ENV_HEIGHT) * 180);
    for (let i = 0; i < ENV_WIDTH; i++) out.set([...rgb, 1], (j * ENV_WIDTH + i) * 4);
  }
  return out;
}

/** Radiance .hdr (flat, un-run-length-encoded RGBE scanlines, top row = north pole): for engines that load an HDR file. */
export function envHdr(kind: EnvKind = "softbox"): Uint8Array {
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${ENV_HEIGHT} +X ${ENV_WIDTH}\n`);
  const out = new Uint8Array(head.length + ENV_WIDTH * ENV_HEIGHT * 4);
  out.set(head);
  let at = head.length;
  for (let row = 0; row < ENV_HEIGHT; row++) {
    const rgb = radianceOf(kind, 90 - ((row + 0.5) / ENV_HEIGHT) * 180);
    const m = Math.max(...rgb);
    const e = Math.floor(Math.log2(m)) + 1; // frexp: m = f 2^e with f in [0.5, 1)
    const k = 256 / 2 ** e;
    const px = [Math.min(255, Math.round(rgb[0] * k)), Math.min(255, Math.round(rgb[1] * k)), Math.min(255, Math.round(rgb[2] * k)), e + 128];
    for (let col = 0; col < ENV_WIDTH; col++) {
      out.set(px, at);
      at += 4;
    }
  }
  return out;
}
