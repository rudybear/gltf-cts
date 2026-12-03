/**
 * KHR_texture_transform (ext.textureTransform). Spec: gltf/extensions/2.0/Khronos/KHR_texture_transform/README.md
 *   l.27-45   uv' = translation * rotation * scale * uv
 *             ROTATION CONVENTION: the README's GLSL (l.36-41, mat3(cos, sin, 0, -sin, cos, 0, ...), column-major) read literally is [c -s; s c]. That
 *             contradicts the spec's own example (l.72-89: offset [0,1], rotation pi/2, scale [.5,.5] "uses only the lower left quadrant ... rotated
 *             clockwise 90 degrees"): the literal matrix maps the unit square to the UPPER-RIGHT quadrant, [c s; -s c] to the lower-left one. The
 *             Khronos Sample Renderer, three.js and Babylon.js all implement [c s; -s c] (u' = c u + s v, v' = -s u + c v; the image is rotated
 *             clockwise on screen). This module follows the example and the engines; the literal GLSL reading is the mutant `rotation-clockwise`.
 *   l.53-58   properties: offset (default [0,0]), rotation (radians, CCW, default 0), scale (default [1,1]), texCoord (overrides textureInfo.texCoord)
 *   l.60      unbounded values: only sane under REPEAT, or when the result stays in [0,1]
 *   l.62      the fallback pattern (post-transform set in texCoord, pre-transform set in the extension) is NOT used here: the point is to FAIL without the extension
 *
 * Design (uvSelect family): one quad on a 2x2 atlas of 128 texel tiles; ONE tile is the green check, the other three are red X tiles (REPEAT, NEAREST).
 * The quad's UVs are the PRE-IMAGE of that tile's window under the declared transform, so
 *   - a viewer that applies the transform samples exactly the check tile: green frame bands and the check stroke at the sample points;
 *   - a viewer without the extension (core fallback) samples the untransformed pre-image, which lands on red X tiles. The check tile
 *     position is chosen per permutation (the one whose fallback is most red), so the fallback shows a red X.
 * Axes: transform (offset, scale, rotation90, rotation30, offset+scale, non-uniform scale, flip, the spec's example, everything) x slot
 * (baseColorTexture; emissiveTexture on a black base) x texCoord (absent; override: textureInfo.texCoord = 0 is a decoy set that lands on red,
 * the extension's texCoord = 1 holds the right one; overrideToZero, the "falsy zero" case G73: the textureInfo says texCoord = 1, a decoy set, and the extension's
 * texCoord = 0 holds the right one: a viewer that treats a texCoord of 0 as absent reads the decoy).
 * Mutants (JSON rewrites that bake what the wrong viewer computes into the UV data and drop the extension): ignores the extension / the
 * offset / the scale / the rotation / the texCoord override, rotation clockwise, rotation in degrees, offset applied before scale and rotation,
 * scale applied after rotation, V axis flipped around the transform. The CPU simulator `simulate` and an independent asset reader
 * (tests/khrTextureTransform.test.ts) both prove: correct = all green; every mutant not green (and red) where declared effective.
 */
import { classifyColour } from "../../raster/markers";
import { sampleNearest, WRAP_GL, type WrapName } from "../../oracle/uvselect";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { addUvQuad, atQuad, atlasName, checkAtlas, NEAREST_CLAMP, NEAREST_REPEAT, TILE_SAMPLES, tileWindow, type GltfJson, type V2, writeFloats, materialNamed, meshNamed } from "./uvCommon";

export interface TT { offset: V2; rotation: number; scale: V2 }
export const EXT = "KHR_texture_transform";

/** The transform cases: [offset, rotation (radians), scale]; `tile` forces the check tile (spec example: lower-left quadrant). */
export const TRANSFORMS: Record<string, TT & { tile?: number }> = {
  offset: { offset: [0.5, 0.25], rotation: 0, scale: [1, 1] },
  scale: { offset: [0, 0], rotation: 0, scale: [2, 2] },
  rotation90: { offset: [0, 0], rotation: Math.PI / 2, scale: [1, 1] },
  rotation30: { offset: [0, 0], rotation: Math.PI / 6, scale: [1, 1] },
  offsetScale: { offset: [0.5, 0.5], rotation: 0, scale: [0.5, 2] },
  scaleNonUniform: { offset: [0, 0], rotation: 0, scale: [2, 0.5] },
  flipV: { offset: [0, 1], rotation: 0, scale: [1, -1] },
  specExample: { offset: [0, 1], rotation: 1.57079632679, scale: [0.5, 0.5], tile: 2 },
  all: { offset: [0.3, -0.2], rotation: 0.9, scale: [2, 0.5] }
};
const NAMES = Object.keys(TRANSFORMS);
const MIRROR_TRANSFORMS = ["offset", "scale", "rotation90", "all"];
/** CLAMP_TO_EDGE: the pre-transform UVs of the quad lie OUTSIDE [0,1] (offset moves the window), the transformed ones inside (README l.60: "or if the result of the final UV transformation is within [0, 1]"). */
const CLAMP_TRANSFORMS = ["offsetScale"];
const NEAREST_MIRROR = { ...NEAREST_REPEAT, wrapS: WRAP_GL.MIRRORED_REPEAT, wrapT: WRAP_GL.MIRRORED_REPEAT };

const apply = (t: TT, [u, v]: V2): V2 => {
  const c = Math.cos(t.rotation), s = Math.sin(t.rotation);
  const x = t.scale[0] * u, y = t.scale[1] * v;
  return [c * x + s * y + t.offset[0], -s * x + c * y + t.offset[1]];
};
const invert = (t: TT, [u, v]: V2): V2 => {
  const c = Math.cos(t.rotation), s = Math.sin(t.rotation);
  const x = u - t.offset[0], y = v - t.offset[1];
  return [(c * x - s * y) / t.scale[0], (s * x + c * y) / t.scale[1]];
};

/** What a viewer does with the UVs of the set it samples: the correct transform, or one wrong way of doing it. */
export type ViewerId =
  | "correct" | "ignores-extension" | "ignores-offset" | "ignores-scale" | "ignores-rotation" | "ignores-texCoord"
  | "rotation-clockwise" | "rotation-degrees" | "offset-first" | "scale-after-rotation" | "flips-v"
  | "offset-in-texels" | "scale-inverted" | "mirror-as-repeat" | "mirror-as-clamp" | "ignores-emissive-slot" | "zero-texcoord-as-absent" | "clamp-before-transform";
/** The atlas is 2 x 2 tiles of 128 texels. */
const ATLAS_TEXELS = 256;

export function viewerMap(t: TT, id: ViewerId): (uv: V2) => V2 {
  switch (id) {
    case "correct": case "ignores-texCoord": case "zero-texcoord-as-absent": case "mirror-as-repeat": case "mirror-as-clamp": return (uv) => apply(t, uv);
    case "offset-in-texels": return (uv) => apply({ ...t, offset: [t.offset[0] / ATLAS_TEXELS, t.offset[1] / ATLAS_TEXELS] }, uv);
    case "scale-inverted": return (uv) => apply({ ...t, scale: [1 / t.scale[0], 1 / t.scale[1]] }, uv);
    case "ignores-extension": case "ignores-emissive-slot": return (uv) => uv;
    case "ignores-offset": return (uv) => apply({ ...t, offset: [0, 0] }, uv);
    case "ignores-scale": return (uv) => apply({ ...t, scale: [1, 1] }, uv);
    case "ignores-rotation": return (uv) => apply({ ...t, rotation: 0 }, uv);
    case "rotation-clockwise": return (uv) => apply({ ...t, rotation: -t.rotation }, uv);
    case "rotation-degrees": return (uv) => apply({ ...t, rotation: (t.rotation * Math.PI) / 180 }, uv);
    case "offset-first": return (uv) => apply({ ...t, offset: [0, 0] }, [uv[0] + t.offset[0], uv[1] + t.offset[1]]);
    case "scale-after-rotation": return ([u, v]) => {
      const c = Math.cos(t.rotation), s = Math.sin(t.rotation);
      return [t.scale[0] * (c * u + s * v) + t.offset[0], t.scale[1] * (-s * u + c * v) + t.offset[1]];
    };
    case "flips-v": return ([u, v]) => { const r = apply(t, [u, 1 - v]); return [r[0], 1 - r[1]]; };
    // the sampler's CLAMP_TO_EDGE applied to the UVs BEFORE the transform (the wrap of the untransformed coordinates), then transformed
    case "clamp-before-transform": return ([u, v]) => apply(t, [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))]);
  }
}

/** A bug that only exists for one sampler wrap mode is a no-op for the others. */
const effectiveViewer = (d: { wrap: WrapName }, id: ViewerId): ViewerId => (id === "clamp-before-transform" && d.wrap !== "CLAMP_TO_EDGE" ? "correct" : id);

export interface Design {
  tt: TT;
  tile: number;
  /** UV corners (BL, BR, TR, TL) of each TEXCOORD set the mesh carries (set 0 first). */
  sets: V2[][];
  /** Which set the textureInfo's own texCoord names, and which set the extension's texCoord names (undefined = absent). */
  baseSet: number;
  extSet: number | undefined;
  /** Sampler wrap mode (S and T). MIRRORED_REPEAT: the quad's UVs are chosen so that the TRANSFORMED coordinates lie in [1, 2], where only mirroring lands on the check tile. */
  wrap: WrapName;
}

const cornersOf = (win: { u: V2; v: V2 }): V2[] => [[win.u[0], win.v[1]], [win.u[1], win.v[1]], [win.u[1], win.v[0]], [win.u[0], win.v[0]]];

/** Does this viewer sample the textureInfo's own set instead of the extension's override? ("zero-texcoord-as-absent": a texCoord of 0 reads as no override.) */
export const ignoresOverride = (d: Design, viewer: ViewerId): boolean =>
  viewer === "ignores-texCoord" || viewer === "ignores-extension" || viewer === "ignores-emissive-slot" || d.extSet === undefined || (viewer === "zero-texcoord-as-absent" && d.extSet === 0);
/** Colours a viewer sees at the marker's sample points. */
const wrapOf = (d: Design, viewer: ViewerId): WrapName => (viewer === "mirror-as-repeat" ? "REPEAT" : viewer === "mirror-as-clamp" ? "CLAMP_TO_EDGE" : d.wrap);
export function colours(d: Design, viewer: ViewerId): Colour[] {
  const img = checkAtlas(d.tile);
  const wrap = wrapOf(d, viewer);
  const set = ignoresOverride(d, viewer) ? d.baseSet : d.extSet!;
  const f = viewerMap(d.tt, effectiveViewer(d, viewer));
  // clamp-before-transform is not affine: like its baked rewrite it clamps the quad's CORNER UVs and the sampled UV is interpolated between the clamped corners
  const corners = viewer === "clamp-before-transform" ? d.sets[set].map(f) : undefined;
  return TILE_SAMPLES.map((p) => {
    const uv = corners ? atQuad(corners, p.s, p.t) : f(atQuad(d.sets[set], p.s, p.t));
    return classifyColour(sampleNearest(img, uv[0], uv[1], wrap, wrap)) as Colour;
  });
}
const redCount = (d: Design, viewer: ViewerId) => colours(d, viewer).filter((c) => c === "red").length;
const greenCount = (d: Design, viewer: ViewerId) => colours(d, viewer).filter((c) => c === "green").length;

const designMemo = new Map<string, Design>();
export function designOf(p: Params): Design {
  const wrap = String(p.wrap ?? "REPEAT") as WrapName;
  const key = `${p.transform}|${p.texCoord}|${wrap}`;
  let d = designMemo.get(key);
  if (d) return d;
  const def = TRANSFORMS[String(p.transform)];
  const tt: TT = { offset: def.offset, rotation: def.rotation, scale: def.scale };
  const override = p.texCoord === "override" || p.texCoord === "overrideToZero";
  const toZero = p.texCoord === "overrideToZero";
  const make = (tile: number): Design => {
    // MIRRORED_REPEAT: the window shifted into [1, 2] and mirrored (u -> 2 - u): mirroring maps it back onto the window, REPEAT onto the opposite tile
    const shift = (c: V2): V2 => (wrap === "MIRRORED_REPEAT" ? [2 - c[0], 2 - c[1]] : c);
    const pre = cornersOf(tileWindow(tile)).map((c) => invert(tt, shift(c)));
    // decoy set (override case): the pre-image of another tile, so the base texCoord set lands on a red X tile even after the transform
    const decoyTile = (tile + 1) % 4;
    const decoy = cornersOf(tileWindow(decoyTile)).map((c) => invert(tt, c));
    return toZero ? { tt, tile, sets: [pre, decoy], baseSet: 1, extSet: 0, wrap }
      : override ? { tt, tile, sets: [decoy, pre], baseSet: 0, extSet: 1, wrap } : { tt, tile, sets: [pre], baseSet: 0, extSet: undefined, wrap };
  };
  // the tile whose core fallback (no extension) shows the most red and no green
  let best = def.tile ?? 0;
  if (def.tile === undefined) {
    let score = -1;
    for (let k = 0; k < 4; k++) {
      const c = make(k);
      const s = redCount(c, "ignores-extension") * 10 - greenCount(c, "ignores-extension");
      if (s > score) { score = s; best = k; }
    }
  }
  d = make(best);
  designMemo.set(key, d);
  return d;
}

function bakeRewrite(id: ViewerId) {
  return (json: GltfJson, p: Params): void => {
    if (id === "ignores-emissive-slot" && p.slot !== "emissive") return;
    const d = designOf(p);
    const mesh = meshNamed(json, "marker.tt")!;
    const prim = mesh.primitives[0];
    const mat = materialNamed(json, "tt")!;
    const info = mat.pbrMetallicRoughness?.baseColorTexture ?? mat.emissiveTexture;
    const set = ignoresOverride(d, id) ? d.baseSet : d.extSet!;
    const f = viewerMap(d.tt, effectiveViewer(d, id));
    // bake the wrong viewer's UVs into the set it samples, drop the extension (a plain core texture reads them as they are)
    writeFloats(json, prim.attributes[`TEXCOORD_${set}`], d.sets[set].flatMap((c) => f(c)));
    info.texCoord = set;
    delete info.extensions;
    // a viewer that resolves the wrap mode of the transformed coordinates wrongly: the sampler of the (mirrored) design is rewritten
    if (id === "mirror-as-repeat" || id === "mirror-as-clamp") {
      const sampler = json.samplers[json.textures[info.index].sampler];
      sampler.wrapS = sampler.wrapT = WRAP_GL[id === "mirror-as-repeat" ? "REPEAT" : "CLAMP_TO_EDGE"];
    }
    json.extensionsUsed = (json.extensionsUsed ?? []).filter((e: string) => e !== EXT);
    if (!json.extensionsUsed.length) delete json.extensionsUsed;
  };
}

const effective = (id: ViewerId) => (p: Params): boolean => {
  const d = designOf(p);
  if ((id === "mirror-as-repeat" || id === "mirror-as-clamp") && d.wrap !== "MIRRORED_REPEAT") return false;
  if (id === "clamp-before-transform" && d.wrap !== "CLAMP_TO_EDGE") return false;
  if (id === "ignores-texCoord" && d.extSet === undefined) return false;
  if (id === "zero-texcoord-as-absent" && d.extSet !== 0) return false;
  if (id === "ignores-emissive-slot" && p.slot !== "emissive") return false;
  return colours(d, id).some((c) => c !== "green");
};

const spec: { id: ViewerId; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_texture_transform: the untransformed UVs of the base texCoord set are sampled", covers: ["KHR_texture_transform/offset", "KHR_texture_transform/rotation", "KHR_texture_transform/scale"] },
  { id: "ignores-emissive-slot", description: "the transform is applied to baseColorTexture only: the textureInfo of emissiveTexture is read untransformed", covers: ["KHR_texture_transform/behaviour.applies-per-textureinfo"] },
  { id: "ignores-offset", description: "offset is ignored", covers: ["KHR_texture_transform/offset"] },
  { id: "ignores-scale", description: "scale is ignored", covers: ["KHR_texture_transform/scale", "KHR_texture_transform/behaviour.scale-factor"] },
  { id: "offset-in-texels", description: "offset is read in texels instead of fractions of the texture size (divided by 256 for the atlas)", covers: ["KHR_texture_transform/offset", "KHR_texture_transform/behaviour.offset-units"] },
  { id: "scale-inverted", description: "scale divides the UV instead of multiplying it (the reciprocal factor)", covers: ["KHR_texture_transform/scale", "KHR_texture_transform/behaviour.scale-factor"] },
  { id: "clamp-before-transform", description: "the sampler's CLAMP_TO_EDGE is applied to the untransformed UVs (clamped to [0,1] first), then the transform: the quad's pre-image UVs below 0 collapse onto the edge", covers: ["KHR_texture_transform/behaviour.wrap-mode-interaction"] },
  { id: "mirror-as-repeat", description: "the sampler's MIRRORED_REPEAT is applied as REPEAT to the transformed coordinates", covers: ["KHR_texture_transform/behaviour.wrap-mode-interaction"] },
  { id: "mirror-as-clamp", description: "the sampler's MIRRORED_REPEAT is applied as CLAMP_TO_EDGE to the transformed coordinates", covers: ["KHR_texture_transform/behaviour.wrap-mode-interaction"] },
  { id: "ignores-rotation", description: "rotation is ignored", covers: ["KHR_texture_transform/rotation"] },
  { id: "ignores-texCoord", description: "the extension's texCoord override is ignored: the transform is applied to the textureInfo's own set", covers: ["KHR_texture_transform/texCoord", "KHR_texture_transform/behaviour.texcoord-override"] },
  { id: "zero-texcoord-as-absent", description: "the extension's texCoord 0 is read as absent (falsy zero): the textureInfo's texCoord 1 (a decoy set) is sampled", covers: ["KHR_texture_transform/behaviour.texcoord-override-to-zero", "KHR_texture_transform/texCoord"] },
  { id: "rotation-clockwise", description: "rotation has the opposite sign: the README GLSL read literally as [c -s; s c] (the spec example then selects the wrong quadrant)", covers: ["KHR_texture_transform/rotation", "KHR_texture_transform/behaviour.rotation-direction"] },
  { id: "rotation-degrees", description: "rotation is read as degrees instead of radians", covers: ["KHR_texture_transform/rotation"] },
  { id: "offset-first", description: "offset is applied before scale and rotation (uv + offset is then scaled and rotated)", covers: ["KHR_texture_transform/behaviour.matrix-order"] },
  { id: "scale-after-rotation", description: "scale is applied after rotation (T * S * R instead of T * R * S)", covers: ["KHR_texture_transform/behaviour.matrix-order"] },
  { id: "flips-v", description: "the transform is applied in a bottom-left-origin V space (V flipped before and after)", covers: ["KHR_texture_transform/behaviour.uv-origin-top-left"] }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id)(p) ? { ...p, viewer: s.id } : p),
  rewrite: bakeRewrite(s.id)
}));

export const textureTransformModule: FeatureModule = registerFeature({
  id: "ext.textureTransform",
  group: "KHR_texture_transform",
  summary: "KHR_texture_transform: offset / rotation / scale / texCoord of a textureInfo must land the quad on the check tile of an atlas; a viewer without the extension samples a red X tile.",
  axes: [
    { name: "transform", values: NAMES },
    { name: "slot", values: ["baseColor", "emissive"] },
    { name: "texCoord", values: ["absent", "override", "overrideToZero"], describe: (v) => (v === "overrideToZero" ? "textureInfo texCoord 1, extension texCoord 0 (override to zero)" : String(v)) },
    { name: "wrap", values: ["REPEAT", "MIRRORED_REPEAT", "CLAMP_TO_EDGE"], describe: (v) => (v === "MIRRORED_REPEAT" ? "sampler MIRRORED_REPEAT, transformed coordinates in [1, 2]" : v === "CLAMP_TO_EDGE" ? "sampler CLAMP_TO_EDGE, transformed coordinates in [0, 1], untransformed ones outside" : "sampler REPEAT") }
  ],
  oracle: "uvSelect",
  valid: (p) =>
    p.wrap === "MIRRORED_REPEAT" && (p.slot !== "baseColor" || p.texCoord !== "absent" || !MIRROR_TRANSFORMS.includes(String(p.transform))) ? "MIRRORED_REPEAT is tested on baseColor, no texCoord override, four transforms"
      : p.wrap === "CLAMP_TO_EDGE" && (p.slot !== "baseColor" || p.texCoord !== "absent" || !CLAMP_TRANSFORMS.includes(String(p.transform))) ? "CLAMP_TO_EDGE is tested on baseColor, no texCoord override, the offset + scale transform"
      : true,
  extensionsUsed: [EXT],
  covers: [
    "KHR_texture_transform/offset", "KHR_texture_transform/rotation", "KHR_texture_transform/scale", "KHR_texture_transform/texCoord",
    "KHR_texture_transform/behaviour.matrix-order", "KHR_texture_transform/behaviour.rotation-direction",
    "KHR_texture_transform/behaviour.uv-origin-top-left", "KHR_texture_transform/behaviour.applies-per-textureinfo", "KHR_texture_transform/behaviour.offset-units",
    "KHR_texture_transform/behaviour.scale-factor", "KHR_texture_transform/behaviour.texcoord-override", "KHR_texture_transform/behaviour.wrap-mode-interaction",
    "KHR_texture_transform/behaviour.texcoord-override-to-zero"
  ],
  coverWhere: {
    "KHR_texture_transform/offset": { transform: ["offset", "offsetScale", "flipV", "specExample", "all"] },
    "KHR_texture_transform/rotation": { transform: ["rotation90", "rotation30", "specExample", "all"] },
    "KHR_texture_transform/scale": { transform: ["scale", "offsetScale", "scaleNonUniform", "flipV", "specExample", "all"] },
    "KHR_texture_transform/texCoord": { texCoord: ["override", "overrideToZero"] },
    "KHR_texture_transform/behaviour.matrix-order": { transform: ["offsetScale", "specExample", "all"] },
    "KHR_texture_transform/behaviour.rotation-direction": { transform: ["rotation90", "rotation30", "specExample", "all"] },
    "KHR_texture_transform/behaviour.uv-origin-top-left": { transform: ["flipV", "specExample"] },
    "KHR_texture_transform/behaviour.applies-per-textureinfo": { slot: ["emissive"] },
    "KHR_texture_transform/behaviour.offset-units": { transform: ["offset", "offsetScale", "specExample", "all"] },
    "KHR_texture_transform/behaviour.scale-factor": { transform: ["scale", "offsetScale", "scaleNonUniform", "all"] },
    "KHR_texture_transform/behaviour.texcoord-override": { texCoord: ["override", "overrideToZero"] },
    "KHR_texture_transform/behaviour.texcoord-override-to-zero": { texCoord: ["overrideToZero"] },
    "KHR_texture_transform/behaviour.wrap-mode-interaction": { wrap: ["MIRRORED_REPEAT", "CLAMP_TO_EDGE"] }
  },
  coverNotes: {
    "KHR_texture_transform/behaviour.applies-per-textureinfo": "the extension on emissiveTexture of a black-based material (emission is the only visible colour)"
  },
  mutants,
  build(p, cell) {
    const d = designOf(p);
    const scene = cell.scene;
    const img = scene.image(atlasName("tt", d.tile), checkAtlas(d.tile));
    const tex = scene.texture(img, scene.sampler(d.wrap === "MIRRORED_REPEAT" ? NEAREST_MIRROR : d.wrap === "CLAMP_TO_EDGE" ? NEAREST_CLAMP : NEAREST_REPEAT));
    const ext: Record<string, unknown> = {};
    const t = d.tt;
    if (t.offset[0] !== 0 || t.offset[1] !== 0) ext.offset = t.offset;
    if (t.rotation !== 0) ext.rotation = t.rotation;
    if (t.scale[0] !== 1 || t.scale[1] !== 1) ext.scale = t.scale;
    if (d.extSet !== undefined) ext.texCoord = d.extSet;
    const info: Record<string, unknown> = { index: tex, ...(d.extSet !== undefined ? { texCoord: d.baseSet } : {}), extensions: { [EXT]: ext } };
    const mat =
      p.slot === "emissive"
        ? { name: "tt", pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 }, emissiveFactor: [1, 1, 1], emissiveTexture: info }
        : { name: "tt", pbrMetallicRoughness: { baseColorTexture: info, metallicFactor: 0, roughnessFactor: 1 } };
    const material = scene.doc.push("materials", mat);
    const size: V2 = [0.84, 0.84];
    addUvQuad(cell, { name: "marker.tt", center: [0, 0], size, layer: 1, material, uvs: d.sets });
    cell.addMarker({ id: "tt", oracle: "uvSelect", box: cell.boxOf([0, 0], size, 1), expected: "green", samplePoints: TILE_SAMPLES });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
    return markers.map(() => colours(designOf(viewer), id));
  }
});
