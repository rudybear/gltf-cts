/**
 * Two textureInfos of ONE material with DIFFERENT KHR_texture_transform values (ext.textureTransformPair; audit G72). README l.51: the transform is a property of a textureInfo,
 * so every slot has its own. A viewer that keeps one UV matrix per material (or per UV set), or lets the last slot it parsed win, shows one of the two slots wrong.
 *   baseColorTexture  scale (0.5, 0.5)                    the quad's UVs span the unit square, so it reads the TOP-LEFT quarter (tile 0) of a 2 x 2 atlas: GOOD texel (0, 150, 60), the others RED
 *   emissiveTexture   scale (0.5, 0.5), offset (0.5, 0.5)  reads the BOTTOM-RIGHT quarter (tile 3): GOOD texel black (no emission), the others (255, 0, 0)
 * Correct: green base + no emission = GREEN. A viewer that applies the base transform to the emissive slot reads tile 0 of the emissive atlas (red: adds (1, 0, 0), RED); one that applies
 * the emissive transform to the base slot reads tile 3 of the base atlas (red base, RED); one that ignores either transform reads tile-wide wrong texels (RED).
 * Flat staging; the plate's UVs are inset by 0.012 so every sample point lies inside its tile.
 */
import { materialIndex } from "../../cell/materialQuad";
import { linearToSrgb8, srgbToLinear } from "../../oracle/material";
import { sampleNearest } from "../../oracle/uvselect";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { RGBAImage, type RGBA } from "../../raster/image";
import { classifyColour } from "../../raster/markers";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { EXT } from "./textureTransform";
import { addUvQuad, atQuad, atlasName, materialNamed, NEAREST_REPEAT, TILE_SAMPLES, type V2 } from "./uvCommon";

interface TT { offset: V2; scale: V2 }
const A: TT = { offset: [0, 0], scale: [0.5, 0.5] };
const B: TT = { offset: [0.5, 0.5], scale: [0.5, 0.5] };
const GOOD_BASE: RGBA = [0, 150, 60, 255];
const BAD_BASE: RGBA = [230, 30, 30, 255];
const GOOD_EM: RGBA = [0, 0, 0, 255];
const BAD_EM: RGBA = [255, 0, 0, 255];
const atlas = (good: RGBA, bad: RGBA, k: number): RGBAImage => { const i = new RGBAImage(2, 2); for (let n = 0; n < 4; n++) i.set(n % 2, n >> 1, n === k ? good : bad); return i; };
const UVS: V2[] = [[0.012, 0.988], [0.988, 0.988], [0.988, 0.012], [0.012, 0.012]]; // BL, BR, TR, TL of the unit square

type ViewerId = "correct" | "emissive-uses-base-transform" | "base-uses-emissive-transform" | "ignores-emissive-transform" | "ignores-base-transform";
const apply = (t: TT, [u, v]: V2): V2 => [t.scale[0] * u + t.offset[0], t.scale[1] * v + t.offset[1]];
const IDENT: TT = { offset: [0, 0], scale: [1, 1] };
function colours(v: ViewerId): Colour[] {
  const tb = v === "base-uses-emissive-transform" ? B : v === "ignores-base-transform" ? IDENT : A;
  const te = v === "emissive-uses-base-transform" ? A : v === "ignores-emissive-transform" ? IDENT : B;
  const base = atlas(GOOD_BASE, BAD_BASE, 0), em = atlas(GOOD_EM, BAD_EM, 3);
  return TILE_SAMPLES.map((p) => {
    const uv = atQuad(UVS, p.s, p.t);
    const b = sampleNearest(base, ...apply(tb, uv), "REPEAT", "REPEAT"), e = sampleNearest(em, ...apply(te, uv), "REPEAT", "REPEAT");
    return classifyColour([0, 1, 2].map((i) => linearToSrgb8(srgbToLinear(b[i]) + srgbToLinear(e[i])))) as Colour;
  });
}
const effective = (id: ViewerId) => (): boolean => colours(id).filter((c) => c !== "green").length >= 3;

const rewriteFor = (id: ViewerId) => (j: GltfJson): void => {
  const m = materialNamed(j, "pair")!;
  const bi = m.pbrMetallicRoughness.baseColorTexture, ei = m.emissiveTexture;
  if (id === "emissive-uses-base-transform") ei.extensions[EXT] = JSON.parse(JSON.stringify(bi.extensions[EXT]));
  if (id === "base-uses-emissive-transform") bi.extensions[EXT] = JSON.parse(JSON.stringify(ei.extensions[EXT]));
  if (id === "ignores-emissive-transform") delete ei.extensions;
  if (id === "ignores-base-transform") delete bi.extensions;
};
const defs: { id: Exclude<ViewerId, "correct">; description: string }[] = [
  { id: "emissive-uses-base-transform", description: "one UV matrix per material: the emissive slot is transformed with the base colour slot's transform" },
  { id: "base-uses-emissive-transform", description: "the last parsed transform wins: the base colour slot is transformed with the emissive slot's transform" },
  { id: "ignores-emissive-transform", description: "the emissive slot's transform is ignored (transforms are applied to the base colour slot only)" },
  { id: "ignores-base-transform", description: "the base colour slot's transform is ignored" }
];
const mutants: Mutant[] = defs.map((d) => ({
  id: d.id, description: d.description,
  covers: ["KHR_texture_transform/behaviour.applies-per-textureinfo", "KHR_texture_transform/scale", "KHR_texture_transform/offset"],
  mutate: (p) => (effective(d.id)() ? { ...p, viewer: d.id } : p),
  appliesTo: effective(d.id),
  rewrite: rewriteFor(d.id)
}));

export const textureTransformPair: FeatureModule = registerFeature({
  id: "ext.textureTransformPair",
  group: "KHR_texture_transform_Pair",
  summary: "Two slots of one material with different KHR_texture_transform values: each slot has its own matrix; a shared or single matrix turns the plate red.",
  axes: [{ name: "case", values: ["baseAndEmissive"] }],
  oracle: "reveal",
  minVersion: "2.0",
  extensionsUsed: [EXT],
  covers: ["KHR_texture_transform/behaviour.applies-per-textureinfo", "KHR_texture_transform/scale", "KHR_texture_transform/offset"],
  coverWhere: { "KHR_texture_transform/behaviour.applies-per-textureinfo": "implicit", "KHR_texture_transform/scale": "implicit", "KHR_texture_transform/offset": "implicit" },
  mutants,
  build(_p, cell) {
    const scene = cell.scene;
    const tb = { img: { name: atlasName("pair_base", 0), image: atlas(GOOD_BASE, BAD_BASE, 0) }, sampler: NEAREST_REPEAT, extensions: { [EXT]: { scale: A.scale } } };
    const te = { img: { name: atlasName("pair_emissive", 3), image: atlas(GOOD_EM, BAD_EM, 3) }, sampler: NEAREST_REPEAT, extensions: { [EXT]: { scale: B.scale, offset: B.offset } } };
    const material = materialIndex(scene, { name: "pair", baseColorFactor: [1, 1, 1, 1], baseTex: tb, emissiveFactor: [1, 1, 1], emissiveTex: te });
    addUvQuad(cell, { name: "marker.pair", center: [0, 0], size: [0.84, 0.84], layer: 1, material, uvs: [UVS] });
    cell.addMarker({ id: "pair", oracle: "reveal", box: cell.boxOf([0, 0], [0.84, 0.84], 1), expected: "green", samplePoints: TILE_SAMPLES });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const c = colours((viewer.viewer as ViewerId | undefined) ?? "correct");
    return markers.map(() => c);
  }
});
