/**
 * Material_Base (material.baseColor): baseColorFactor x baseColorTexture x COLOR_0, TEXCOORD_0 / _1.
 *
 * Colour = factor * texture * COLOR_0 (linear, per channel), so the terms can only REMOVE light. The
 * check is therefore built as an orange / yellow "contamination" that the terms strip off together:
 *   - the texture (when present) removes ALL red (texel R = 0) and, via its green/blue texels, sets the
 *     final green; factor and COLOR_0 (when present) each remove most of the blue (and some green);
 *   - without a texture the first of factor / COLOR_0 removes the red instead.
 * The numbers per term set are in TERMS; they were chosen by an exhaustive search that maximises the
 * worst-case margin between "all terms applied -> green" and "any one term omitted -> not green"
 * (the CPU simulator re-checks it in the unit tests). Omitting a term leaves red/blue light, so the
 * quad turns yellow/orange/cyan; omitting the texture yields yellow, which is NOT red-class (weak: see
 * README gaps).  The texture is an atlas [check | cross]: TEXCOORD sets point at one tile each;
 *   texCoord=0: TEXCOORD_0 -> check tile, TEXCOORD_1 -> cross tile (decoy: a viewer using set 1 shows X)
 *   texCoord=1: TEXCOORD_0 -> cross tile, TEXCOORD_1 -> check tile (a viewer ignoring texCoord shows X)
 * The cross tile is orange-red once multiplied (texel R=255), black X strokes: red-class + X shape.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { simulateStack, type Interp, type SimLayer, type StackSim, type V3 } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { linearToSrgb8 } from "../oracle/material";
import { RGBAImage, type RGBA } from "../raster/image";
import { CHECK_POINT, FLAT_POINTS, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

type GB = [number, number]; // linear green, blue of a term (red is 0 for the red-killer, 1 otherwise)
interface Terms {
  F?: GB;
  V?: GB;
  T?: GB;
}
/** Chosen by exhaustive search (see header); keys list the active terms. */
const TERMS: Record<string, Terms> = {
  FVT: { F: [1, 0.2], V: [1, 0.2], T: [0.25, 1] },
  FT: { F: [0.7, 0.05], T: [0.7, 1] },
  VT: { V: [0.7, 0.05], T: [0.7, 1] },
  T: { T: [0.5, 0.05] },
  F: { F: [0.5, 0.05] },
  V: { V: [0.5, 0.05] },
  FV: { F: [0.7, 1], V: [0.7, 0.05] }
};
const termsOf = (p: Params): Terms & { key: string } => {
  const key = (p.factor === "set" ? "F" : "") + (p.color0 === "present" ? "V" : "") + (p.texture === "present" ? "T" : "");
  return { key, ...TERMS[key] };
};
/** The red-killer is T, else F, else V: only that term has red = 0. */
const rOf = (term: "F" | "V" | "T", t: Terms): number => ((t.T ? "T" : t.F ? "F" : "V") === term ? 0 : 1);

const TILE = 64;
const px = (x: number): number => linearToSrgb8(x);
/** Atlas [check | cross] whose texels carry the T term; the cross tile is red-class once multiplied. */
export function baseAtlas(key: string): RGBAImage {
  const t = TERMS[key].T!;
  const bg: RGBA = [0, px(t[0]), px(t[1]), 255];
  const glyph: RGBA = [0, px(t[0] * 0.45), px(t[1] * 0.45), 255];
  const img = new RGBAImage(TILE * 2, TILE, [255, 255, 255, 255]);
  img.blit(glyphTile("check", TILE, bg, glyph), 0, 0);
  img.blit(glyphTile("cross", TILE, [255, 90, 0, 255], [0, 0, 0, 255]), TILE, 0);
  return img;
}
/** Resolver: "base_atlas:<terms key>". */
export const resolveBaseImage = (k: string): RGBAImage => baseAtlas(k.split(":")[1]);

const CHECK_WIN = { u: [0, 0.5] as [number, number], v: [0, 1] as [number, number] };
const CROSS_WIN = { u: [0.5, 1] as [number, number], v: [0, 1] as [number, number] };

const interpOf = (viewer: Params): Interp => {
  const skip: NonNullable<Interp["skip"]> = {};
  if (viewer.factor === "default") skip.factor = true;
  if (viewer.texture === "none") skip.tex = true;
  if (viewer.color0 === "absent") skip.vcol = true;
  return { skip, texCoord: viewer.texCoord === 1 ? 1 : 0 };
};

const mutants: Mutant[] = [
  { id: "ignores-baseColorFactor", covers: ["material.pbrMetallicRoughness.baseColorFactor"], description: "baseColorFactor is ignored (treated as 1,1,1,1)", mutate: (p) => ({ ...p, factor: "default" }) },
  { id: "ignores-baseColorTexture", covers: ["material.pbrMetallicRoughness.baseColorTexture", "mesh.primitive.attributes=TEXCOORD_0"], description: "baseColorTexture is ignored", mutate: (p) => ({ ...p, texture: "none" }) },
  { id: "ignores-COLOR_0", covers: ["mesh.primitive.attributes=COLOR_0", "behaviour.vertex-color-multiplication"], description: "COLOR_0 vertex colours are not multiplied in", mutate: (p) => ({ ...p, color0: "absent" }) },
  { id: "ignores-texCoord", covers: ["material.textureInfo.texCoord", "mesh.primitive.attributes=TEXCOORD_0", "mesh.primitive.attributes=TEXCOORD_1"], description: "the texture's texCoord index is ignored: always TEXCOORD_0", mutate: (p) => ({ ...p, texCoord: 0 }) },
  { id: "always-TEXCOORD_1", covers: ["material.textureInfo.texCoord", "mesh.primitive.attributes=TEXCOORD_0", "mesh.primitive.attributes=TEXCOORD_1"], description: "texCoord index is mis-read: always TEXCOORD_1", mutate: (p) => ({ ...p, texCoord: 1 }) }
];

export const materialBase: FeatureModule = registerFeature({
  id: "material.baseColor",
  group: "Material_Base",
  summary: "baseColorFactor x baseColorTexture x COLOR_0 on TEXCOORD_0/1: the product is green only when every term is applied.",
  axes: [
    { name: "factor", values: ["set", "default"] },
    { name: "texture", values: ["none", "present"] },
    { name: "texCoord", values: [0, 1] },
    { name: "color0", values: ["present", "absent"] }
  ],
  valid: (p) =>
    p.texture === "none" && p.texCoord === 1
      ? "texCoord only means something when a baseColorTexture is present"
      : p.factor === "default" && p.texture === "none" && p.color0 === "absent"
        ? "no term to test: the default material is just white"
        : true,
  oracle: "subtractive",
  covers: [
    "material.pbrMetallicRoughness.baseColorFactor",
    "material.pbrMetallicRoughness.baseColorTexture",
    "material.textureInfo.texCoord",
    "mesh.primitive.attributes=TEXCOORD_0",
    "mesh.primitive.attributes=TEXCOORD_1",
    "mesh.primitive.attributes=COLOR_0",
    "behaviour.vertex-color-multiplication",
    "material.pbrMetallicRoughness",
    "material.textureInfo.index"
  ],
  coverWhere: {
    "material.pbrMetallicRoughness.baseColorFactor": { factor: ["set"] },
    "material.pbrMetallicRoughness.baseColorTexture": { texture: ["present"] },
    "material.textureInfo.texCoord": { texture: ["present"] },
    "mesh.primitive.attributes=TEXCOORD_0": { texture: ["present"] },
    "mesh.primitive.attributes=TEXCOORD_1": { texture: ["present"] },
    "mesh.primitive.attributes=COLOR_0": { color0: ["present"] },
    "behaviour.vertex-color-multiplication": { color0: ["present"] },
    "material.pbrMetallicRoughness": "implicit",
    "material.textureInfo.index": "implicit"
  },
  mutants,
  build(p, cell) {
    const t = termsOf(p);
    const mat: MatSpec = { name: "base" };
    const sm: SimLayer["mat"] = {};
    if (t.F) {
      const f: [number, number, number, number] = [rOf("F", t), t.F[0], t.F[1], 1];
      mat.baseColorFactor = f;
      sm.factor = f;
    }
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    const q: Parameters<typeof addMaterialQuad>[1] = { name: "base", center, size, layer: 1, material: mat };
    const layer: SimLayer = { id: "base", mat: sm, uv0: CHECK_WIN };
    if (t.V) {
      q.color0 = [rOf("V", t), t.V[0], t.V[1]];
      sm.vcol = [q.color0[0], q.color0[1], q.color0[2], 1];
    }
    if (t.T) {
      const tc = p.texCoord as 0 | 1;
      mat.baseTex = { img: { name: `base_atlas_${t.key}`, image: baseAtlas(t.key) }, sampler: NEAREST_CLAMP, texCoord: tc };
      sm.tex = { image: `base_atlas:${t.key}`, texCoord: tc };
      const [w0, w1] = tc === 0 ? [CHECK_WIN, CROSS_WIN] : [CROSS_WIN, CHECK_WIN];
      q.uv0 = w0;
      q.uv1 = w1;
      layer.uv0 = w0;
      layer.uv1 = w1;
    }
    addMaterialQuad(cell, q);
    const pts = t.T ? [...FLAT_POINTS, CHECK_POINT] : FLAT_POINTS;
    addStackMarker(cell, "base", center, size, 1, { layers: [layer] } satisfies StackSim, pts);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = interpOf(viewer);
    return markers.map((m) => simulateStack(m, resolveBaseImage, interp));
  }
});
export type { V3 };
