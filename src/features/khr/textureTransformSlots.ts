/**
 * KHR_texture_transform on EVERY texture slot (ext.textureTransformSlots; audit G72 / G73). Spec: gltf/extensions/2.0/Khronos/KHR_texture_transform/README.md
 *   l.51      the extension is a textureInfo extension: it applies to ANY textureInfo (normalTexture, occlusionTexture, metallicRoughnessTexture and the textures of other
 *             material extensions, not only baseColorTexture); Issue KhronosGroup/glTF-Sample-Assets#138 (a viewer that transforms only some slots)
 *   l.27-45   uv' = translation * rotation * scale * uv; l.53-58 offset, rotation, scale, texCoord (the extension's texCoord overrides the textureInfo's, 0 included)
 * ext.textureTransform tests baseColor and emissive with a check / X atlas. The other slots do not show their texel as a colour, so the SAME transform designs
 * (the quad's UVs are the pre-image of one atlas tile under the declared transform; `designOf` of that module) are applied to the slot probes of
 * src/features/slotCommon.ts: a 2 x 2 texel atlas whose tile k holds the GOOD texel and the other three the BAD one. A viewer that applies the transform lands on the
 * GOOD texel (green); one that ignores it (for this slot), mis-computes it or reads the wrong UV set lands on BAD texels (RED):
 *   slot normal (asset light) / occlusion (furnace) / metallicRoughness (furnace, transmissive metal gate) / transmission (the KHR_materials_transmission texture: an extension texture).
 * Axes: slot x transform (offset, rotation90, specExample, all) x texCoord (absent; override = textureInfo 0, extension 1; overrideToZero = textureInfo 1, extension 0, the falsy zero).
 * Mutants are JSON rewrites that bake the wrong viewer's UVs into the data and drop the extension (see ext.textureTransform); the CPU model and an independent reader of the
 * generated asset (tests/p1Textures.test.ts) agree on every one.
 */
import { addUvQuad, atQuad, atlasName, NEAREST_REPEAT, TILE_SAMPLES, writeFloats, materialNamed, meshNamed, type GltfJson, type V2 } from "./uvCommon";
import { designOf, EXT, ignoresOverride, viewerMap, type Design, type ViewerId } from "./textureTransform";
import { materialIndex } from "../../cell/materialQuad";
import { sampleNearest } from "../../oracle/uvselect";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { RGBAImage, type RGBA } from "../../raster/image";
import { addScenery, extsOf, lightingOf, LIGHTS, plateSize, probeSpec, pruneExtensions, slotClass, TEXELS, TR, type Slot } from "../slotCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";

const SLOTS: Slot[] = ["normal", "occlusion", "metallicRoughness", "transmission"];
const TRANSFORM_NAMES = ["offset", "rotation90", "specExample", "all"];

/** 2 x 2 atlas: tile k = GOOD texel, the other tiles = BAD. */
export function slotAtlas(slot: Slot, k: number): RGBAImage {
  const img = new RGBAImage(2, 2);
  for (let i = 0; i < 4; i++) img.set(i % 2, Math.floor(i / 2), i === k ? TEXELS[slot].good : TEXELS[slot].bad);
  return img;
}

export type SlotViewer = ViewerId;
export function colours(d: Design, slot: Slot, viewer: SlotViewer): Colour[] {
  const img = slotAtlas(slot, d.tile);
  const set = ignoresOverride(d, viewer) ? d.baseSet : d.extSet!;
  const f = viewerMap(d.tt, viewer);
  return TILE_SAMPLES.map((p) => {
    const uv = f(atQuad(d.sets[set], p.s, p.t));
    return slotClass(slot, sampleNearest(img, uv[0], uv[1], "REPEAT", "REPEAT") as RGBA);
  });
}
const designFor = (p: Params): Design => designOf({ transform: p.transform, texCoord: p.texCoord });
const effective = (id: ViewerId) => (p: Params): boolean => {
  const d = designFor(p);
  if (id === "ignores-texCoord" && d.extSet === undefined) return false;
  if (id === "zero-texcoord-as-absent" && d.extSet !== 0) return false;
  // the render check reads 5 sample points and needs 3 of them off (patches around a sample point near a tile edge are not trustworthy): a mutant that moves a single point is not counted
  return colours(d, p.slot as Slot, id).filter((c) => c !== "green").length >= 3;
};

/** The textureInfo of the slot in a material. */
const infoOf = (m: GltfJson, slot: Slot): GltfJson | undefined =>
  slot === "normal" ? m.normalTexture : slot === "occlusion" ? m.occlusionTexture : slot === "metallicRoughness" ? m.pbrMetallicRoughness?.metallicRoughnessTexture : m.extensions?.[TR]?.transmissionTexture;
export const slotInfoOf = infoOf;

function bakeRewrite(id: ViewerId) {
  return (json: GltfJson, p: Params): void => {
    const slot = p.slot as Slot;
    const d = designFor(p);
    const mesh = meshNamed(json, "marker.tt")!;
    const mat = materialNamed(json, "probe")!;
    const info = infoOf(mat, slot)!;
    const set = ignoresOverride(d, id) ? d.baseSet : d.extSet!;
    const f = viewerMap(d.tt, id);
    writeFloats(json, mesh.primitives[0].attributes[`TEXCOORD_${set}`], d.sets[set].flatMap((c) => f(c)));
    info.texCoord = set;
    delete info.extensions;
    json.extensionsUsed = (json.extensionsUsed ?? []).filter((e: string) => e !== EXT);
  };
}

const ALL_APPLIES = ["KHR_texture_transform/behaviour.applies-per-textureinfo", "KHR_texture_transform/behaviour.applies-to-normal-texture", "KHR_texture_transform/behaviour.applies-to-occlusion-texture", "KHR_texture_transform/behaviour.applies-to-metallic-roughness-texture", "KHR_texture_transform/behaviour.applies-to-extension-textures"];
const spec: { id: ViewerId; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "the slot's KHR_texture_transform is ignored (the transform is applied to some slots only): the untransformed UVs are sampled", covers: ["KHR_texture_transform/offset", "KHR_texture_transform/rotation", "KHR_texture_transform/scale", ...ALL_APPLIES] },
  { id: "rotation-clockwise", description: "rotation has the opposite sign (the README GLSL read literally)", covers: ["KHR_texture_transform/rotation", "KHR_texture_transform/behaviour.rotation-direction"] },
  { id: "offset-first", description: "offset is applied before scale and rotation", covers: ["KHR_texture_transform/behaviour.matrix-order"] },
  { id: "scale-after-rotation", description: "scale is applied after rotation (T * S * R instead of T * R * S)", covers: ["KHR_texture_transform/behaviour.matrix-order"] },
  { id: "ignores-offset", description: "offset is ignored", covers: ["KHR_texture_transform/offset"] },
  { id: "ignores-rotation", description: "rotation is ignored", covers: ["KHR_texture_transform/rotation"] },
  { id: "ignores-scale", description: "scale is ignored", covers: ["KHR_texture_transform/scale"] },
  { id: "ignores-texCoord", description: "the extension's texCoord override is ignored: the textureInfo's own set is sampled", covers: ["KHR_texture_transform/texCoord", "KHR_texture_transform/behaviour.texcoord-override"] },
  { id: "zero-texcoord-as-absent", description: "the extension's texCoord 0 is read as absent (falsy zero)", covers: ["KHR_texture_transform/behaviour.texcoord-override-to-zero", "KHR_texture_transform/texCoord"] }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (effective(s.id)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: effective(s.id),
  rewrite: bakeRewrite(s.id)
}));

const only = (...s: Slot[]) => ({ slot: s });
export const textureTransformSlots: FeatureModule = registerFeature({
  id: "ext.textureTransformSlots",
  group: "KHR_texture_transform_Slots",
  summary: "KHR_texture_transform on the normal, occlusion, metallic-roughness and transmission textures: the transformed UVs must land on the GOOD texel (green), an untransformed or mis-transformed read lands on the BAD one (red); also the texCoord override to 0.",
  axes: [
    { name: "slot", values: SLOTS },
    { name: "transform", values: TRANSFORM_NAMES },
    { name: "texCoord", values: ["absent", "override", "overrideToZero"], describe: (v) => (v === "overrideToZero" ? "textureInfo texCoord 1, extension texCoord 0" : String(v)) }
  ],
  oracle: "reveal",
  sheet: false,
  lighting: (p) => lightingOf(p.slot as Slot),
  minVersion: "2.0",
  extensionsUsed: [EXT, LIGHTS, TR],
  covers: [
    "KHR_texture_transform/offset", "KHR_texture_transform/rotation", "KHR_texture_transform/scale", "KHR_texture_transform/texCoord",
    "KHR_texture_transform/behaviour.matrix-order", "KHR_texture_transform/behaviour.rotation-direction",
    "KHR_texture_transform/behaviour.applies-per-textureinfo", "KHR_texture_transform/behaviour.applies-to-normal-texture", "KHR_texture_transform/behaviour.applies-to-occlusion-texture",
    "KHR_texture_transform/behaviour.applies-to-metallic-roughness-texture", "KHR_texture_transform/behaviour.applies-to-extension-textures",
    "KHR_texture_transform/behaviour.texcoord-override", "KHR_texture_transform/behaviour.texcoord-override-to-zero",
    "KHR_lights_punctual/light.type=directional", "KHR_materials_transmission/behaviour.metallic-blocks-transmission"
  ],
  coverWhere: {
    "KHR_texture_transform/offset": { transform: ["offset", "specExample", "all"] },
    "KHR_texture_transform/rotation": { transform: ["rotation90", "specExample", "all"] },
    "KHR_texture_transform/scale": { transform: ["specExample", "all"] },
    "KHR_texture_transform/texCoord": { texCoord: ["override", "overrideToZero"] },
    "KHR_texture_transform/behaviour.matrix-order": { transform: ["specExample", "all"] },
    "KHR_texture_transform/behaviour.rotation-direction": { transform: ["rotation90", "specExample", "all"] },
    "KHR_texture_transform/behaviour.applies-per-textureinfo": "implicit",
    "KHR_texture_transform/behaviour.applies-to-normal-texture": only("normal"),
    "KHR_texture_transform/behaviour.applies-to-occlusion-texture": only("occlusion"),
    "KHR_texture_transform/behaviour.applies-to-metallic-roughness-texture": only("metallicRoughness"),
    "KHR_texture_transform/behaviour.applies-to-extension-textures": only("transmission"),
    "KHR_texture_transform/behaviour.texcoord-override": { texCoord: ["override", "overrideToZero"] },
    "KHR_texture_transform/behaviour.texcoord-override-to-zero": { texCoord: ["overrideToZero"] },
    "KHR_lights_punctual/light.type=directional": only("normal"),
    "KHR_materials_transmission/behaviour.metallic-blocks-transmission": only("metallicRoughness")
  },
  coverNotes: {
    "KHR_texture_transform/behaviour.applies-per-textureinfo": "no mutant isolates it from the per-slot ids; those carry the ignore-per-slot mutants",
    "KHR_texture_transform/behaviour.applies-to-extension-textures": "the transmissionTexture of KHR_materials_transmission (an extension's own textureInfo)"
  },
  mutants,
  finalize(p, doc) { pruneExtensions(doc, [EXT, ...extsOf(p.slot as Slot)]); },
  build(p, cell) {
    const slot = p.slot as Slot;
    const d = designFor(p);
    const scene = cell.scene;
    const ext: Record<string, unknown> = {};
    const t = d.tt;
    if (t.offset[0] !== 0 || t.offset[1] !== 0) ext.offset = t.offset;
    if (t.rotation !== 0) ext.rotation = t.rotation;
    if (t.scale[0] !== 1 || t.scale[1] !== 1) ext.scale = t.scale;
    if (d.extSet !== undefined) ext.texCoord = d.extSet;
    const tex = { img: { name: atlasName(`slot_${slot}`, d.tile), image: slotAtlas(slot, d.tile) }, sampler: NEAREST_REPEAT, texCoord: d.baseSet as 0 | 1, extensions: { [EXT]: ext } };
    addScenery(cell, slot);
    const material = materialIndex(scene, probeSpec(slot, tex));
    const size = plateSize(slot);
    addUvQuad(cell, { name: "marker.tt", center: [0, 0], size: [size, size], layer: 2, material, uvs: d.sets as V2[][], tangent: slot === "normal" });
    cell.addMarker({ id: "tt", oracle: "reveal", box: cell.boxOf([0, 0], [size, size], 2), expected: "green", samplePoints: TILE_SAMPLES });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
    return markers.map(() => colours(designFor(viewer), viewer.slot as Slot, id));
  }
});
