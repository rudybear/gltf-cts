/**
 * Per-pixel material colour evaluator (browser-safe CPU oracle) for the static material modules.
 *
 * Model of what a conforming viewer shows for an unlit-like reading (metallic 0, roughness 1,
 * lighting factor 1):  colour = baseColorFactor * baseColorTexture * COLOR_0  (+ emissive),
 * alpha = factor.a * texture.a * COLOR_0.a, then alphaMode (OPAQUE / MASK + cutoff / BLEND) and
 * back-face culling for single-sided materials. Textures are sampled nearest; baseColor and
 * emissive textures are sRGB-decoded, products are formed in linear space and re-encoded to sRGB
 * for display; BLEND composites in display space (as a GPU framebuffer does).
 *
 * "Mutants" are modelled by an `Interp` that switches individual terms off or overrides the alpha
 * mode / cutoff / texcoord set / culling; a correct viewer is the empty `Interp`.
 */
import type { RGBAImage } from "../raster/image";
import { classifyColour } from "../raster/markers";
import type { Colour, MarkerMeta } from "./types";

export type V3 = [number, number, number];
export type V4 = [number, number, number, number];
export type AlphaMode = "OPAQUE" | "MASK" | "BLEND";

export const srgbToLinear = (c8: number): number => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
export const linearToSrgb8 = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
};

/** Which texture image (resolved by the feature module) and which TEXCOORD set a texture reads. */
export interface SimTexRef {
  image: string;
  texCoord: 0 | 1;
}
export interface SimMaterial {
  factor?: V4; // baseColorFactor, default [1,1,1,1]
  tex?: SimTexRef; // baseColorTexture
  vcol?: V4; // constant COLOR_0 (VEC3 colours have a = 1)
  emissive?: V3; // emissiveFactor
  emissiveTex?: SimTexRef;
  alphaMode?: AlphaMode; // default OPAQUE
  cutoff?: number; // effective cutoff (0.5 when alphaCutoff is absent)
  doubleSided?: boolean;
}
/** UV window across the layer: (s,t) in [0,1]^2 maps to u = u[0]+(u[1]-u[0])s, v = v[0]+(v[1]-v[0])t. */
export interface UvWindow {
  u: [number, number];
  v: [number, number];
}
export interface SimLayer {
  id: string;
  mat: SimMaterial;
  uv0: UvWindow;
  uv1?: UvWindow;
  /** Plate faces away from the viewer (back face is what the camera sees). */
  away?: boolean;
}
export interface StackSim {
  layers: SimLayer[]; // back to front
}

export type SkipTerm = "factor" | "tex" | "vcol" | "factorAlpha" | "texAlpha" | "vcolAlpha" | "emissive" | "emissiveFactor" | "emissiveTex";
export interface Interp {
  skip?: Partial<Record<SkipTerm, true>>;
  texCoord?: 0 | 1; // force this TEXCOORD set for every texture
  alphaMode?: AlphaMode;
  cutoff?: number;
  doubleSided?: boolean; // override every layer's doubleSided
  flipFacing?: boolean; // winding read the wrong way round: front and back faces swap
  flipV?: boolean; // image decoded upside down (v -> 1 - v)
  swapRB?: boolean; // decoder returns BGR texels
  colourTexturesAs?: "linear" | "twiceSrgb"; // baseColor / emissive texel bytes read as linear (no decode) or decoded twice
}

export type ResolveImage = (key: string) => RGBAImage;

/** Display colour of the neutral cell backplate (baseColorFactor 0.45 grey, lit by 1). */
export const PLATE_DISPLAY: [number, number, number] = [linearToSrgb8(0.45), linearToSrgb8(0.45), linearToSrgb8(0.45)];

const at = (w: UvWindow, s: number, t: number): [number, number] => [w.u[0] + (w.u[1] - w.u[0]) * s, w.v[0] + (w.v[1] - w.v[0]) * t];

function texel(img: RGBAImage, u: number, v: number): [number, number, number, number] {
  // REPEAT, nearest (the cells keep UVs inside [0,1] unless a module says otherwise)
  const x = Math.min(img.width - 1, Math.floor((u - Math.floor(u)) * img.width));
  const y = Math.min(img.height - 1, Math.floor((v - Math.floor(v)) * img.height));
  return img.get(x, y);
}

export interface Shaded {
  rgb: V3; // linear, lit = 1
  a: number;
}

export function shade(layer: SimLayer, s: number, t: number, resolve: ResolveImage, interp: Interp = {}): Shaded {
  const m = layer.mat;
  const skip = interp.skip ?? {};
  const uvOf = (set: 0 | 1): [number, number] => at(set === 1 && layer.uv1 ? layer.uv1 : layer.uv0, s, t);
  const sampled = (ref: SimTexRef) => {
    const set = interp.texCoord ?? ref.texCoord;
    const [u, v0] = uvOf(set);
    const v = interp.flipV ? 1 - v0 : v0;
    const tx = texel(resolve(ref.image), u, v);
    return interp.swapRB ? ([tx[2], tx[1], tx[0], tx[3]] as [number, number, number, number]) : tx;
  };
  const dec = (c: number): number =>
    interp.colourTexturesAs === "linear" ? c / 255 : interp.colourTexturesAs === "twiceSrgb" ? srgbToLinear(Math.round(srgbToLinear(c) * 255)) : srgbToLinear(c);
  let rgb: V3 = [1, 1, 1];
  let a = 1;
  if (m.factor && !skip.factor) {
    rgb = [rgb[0] * m.factor[0], rgb[1] * m.factor[1], rgb[2] * m.factor[2]];
    if (!skip.factorAlpha) a *= m.factor[3];
  }
  if (m.tex && !skip.tex) {
    const [r, g, b, al] = sampled(m.tex);
    rgb = [rgb[0] * dec(r), rgb[1] * dec(g), rgb[2] * dec(b)];
    if (!skip.texAlpha) a *= al / 255;
  }
  if (m.vcol && !skip.vcol) {
    rgb = [rgb[0] * m.vcol[0], rgb[1] * m.vcol[1], rgb[2] * m.vcol[2]];
    if (!skip.vcolAlpha) a *= m.vcol[3];
  }
  if (m.emissive && !skip.emissive) {
    let e: V3 = skip.emissiveFactor ? [1, 1, 1] : [...m.emissive];
    if (m.emissiveTex && !skip.emissiveTex) {
      const [r, g, b] = sampled(m.emissiveTex);
      e = [e[0] * dec(r), e[1] * dec(g), e[2] * dec(b)];
    }
    // emissive-only materials have a black baseColor: `rgb` here is the lit base, supplied by the caller via factor/tex
    rgb = [rgb[0] + e[0], rgb[1] + e[1], rgb[2] + e[2]];
  }
  return { rgb, a };
}

/** Display colour (0..255 per channel) at (s,t) of a layer stack drawn back to front over the plate. */
export function evalStack(sim: StackSim, s: number, t: number, resolve: ResolveImage, interp: Interp = {}): [number, number, number] {
  let dst: [number, number, number] = [...PLATE_DISPLAY];
  for (const layer of sim.layers) {
    const ds = interp.doubleSided ?? layer.mat.doubleSided ?? false;
    const away = interp.flipFacing ? !layer.away : !!layer.away;
    if (away && !ds) continue; // back-face culled
    const { rgb, a } = shade(layer, s, t, resolve, interp);
    const mode = interp.alphaMode ?? layer.mat.alphaMode ?? "OPAQUE";
    const cutoff = interp.cutoff ?? layer.mat.cutoff ?? 0.5;
    const src: [number, number, number] = [linearToSrgb8(rgb[0]), linearToSrgb8(rgb[1]), linearToSrgb8(rgb[2])];
    if (mode === "OPAQUE") dst = src;
    else if (mode === "MASK") {
      if (a >= cutoff) dst = src;
    } else dst = [0, 1, 2].map((i) => Math.round(src[i] * a + dst[i] * (1 - a))) as [number, number, number];
  }
  return dst;
}

/** Colours a viewer behaving as `interp` shows at each sample point of a stack marker. */
export function simulateStack(marker: MarkerMeta, resolve: ResolveImage, interp: Interp = {}): Colour[] {
  const sim = marker.sim as StackSim;
  return (marker.samplePoints ?? []).map((p) => classifyColour(evalStack(sim, p.s, p.t, resolve, interp)));
}
