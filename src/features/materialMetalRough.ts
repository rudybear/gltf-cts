/**
 * Material_MetalRough (material.metalRough, lit): metalness and its defaults (spec audit G55). Specification.adoc l.2682, l.2740: metalness is the BLUE channel of the metallicRoughness
 * texture times metallicFactor; the factor defaults to 1.
 *
 * Oracle: the light-gate staging of lit.normalGate (`lighting: "asset"`, one directional light of the asset, no ambient, no environment). A METAL has no diffuse term, so a
 * light that sits 55 degrees off the plate normal (far from the mirror direction of a rough-0.25 lobe: the highlight is ~0.03) leaves it nearly black, while a dielectric of
 * the same colour is lit (diffuse 0.9). The cells are built so that the CORRECT metalness shows GREEN and the wrong one RED:
 *   blue-metalness     base GREEN, metallicFactor 1, texture (R, G, B) = (255, 255, 0): metalness = 1 x 0 = 0, a dielectric, lit green (a ghost red X adds a dim red). Reading R or G as the
 *                      metalness (1) turns it into a metal: black with the red X; ignoring the texture (metalness 1 x 1) does the same.
 *   metal-factor-zero  base GREEN, metallicFactor 0, texture B = 255: 0 x 1 = 0, a dielectric. A viewer that ignores the factor (the texture alone, metalness 1) shows black and the X.
 *   default-metallic   base RED and no metallicFactor at all (the default is 1: a metal, so no diffuse red), a flat green emissive: the plate stays green. A viewer whose default is 0
 *                      lights it red: red diffuse + the green glow is RED. (This is "pbrMetallicRoughness with defaults": roughnessFactor 0.25 only keeps the highlight away.)
 * Mutants are JSON rewrites; the CPU reading is lit.normalGate's `shadeAsset` on the rewritten asset.
 */
import { CellBuilder } from "../cell/cell";
import { SceneBuilder } from "../cell/scene";
import type { MatSpec } from "../cell/materialQuad";
import { norm3, type V3 } from "../oracle/lit";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage } from "../raster/image";
import { NEAREST_CLAMP } from "./materialCommon";
import { dropSlot, mapSlotImages } from "./rewrite";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";
import { GATE_MAT, SW_Y, STD_UV, PLATE, buildDesign, per, quad, rad, rotationTo, shadeAsset, square, type Design } from "./lit/normalGate";

const OFF = rad(55);
export const L_DIR: V3 = norm3([Math.sin(OFF), 0, Math.cos(OFF)]);
/** Directional light intensity so that a +Z plate receives diffuse 0.9 (N.L x lux / pi). */
export const LUX = Math.round(((0.9 * Math.PI) / Math.cos(OFF)) * 1000) / 1000;
const ROUGH = 0.25;

export const CASES = ["blue-metalness", "metal-factor-zero", "default-metallic"] as const;
type Case = (typeof CASES)[number];

const mrImage = (b: number, r = 255, g = 255): RGBAImage => new RGBAImage(2, 2, [r, g, b, 255]);

export function designOf(p: Params): Design {
  const c = String(p.case) as Case;
  const half = PLATE / 2;
  const prim = quad("triangles", half, half, () => 0, STD_UV);
  prim.normals = per(4, [0, 0, 1] as V3);
  let mat: MatSpec;
  if (c === "blue-metalness") mat = GATE_MAT(c, { metallicFactor: 1, roughnessFactor: ROUGH, mrTex: { img: { name: "mr_blue_metalness", image: mrImage(0) }, sampler: NEAREST_CLAMP } });
  else if (c === "metal-factor-zero") mat = GATE_MAT(c, { metallicFactor: 0, roughnessFactor: ROUGH, mrTex: { img: { name: "mr_blue_full", image: mrImage(255, 0, 255) }, sampler: NEAREST_CLAMP } });
  else mat = { name: c, baseColorFactor: [1, 0, 0, 1], metallicFactor: null, roughnessFactor: ROUGH, emissiveFactor: [0, 0.25, 0] };
  return { prim, mat, at: [0, SW_Y], box: square(), lighting: "asset", light: { lux: LUX, rot: rotationTo(L_DIR) } };
}

const ONLY = (cases: Case[]) => (p: Params): boolean => cases.includes(String(p.case) as Case);
const mat0 = (j: GltfJson): GltfJson => j.materials.find((m: GltfJson) => m.name === "blue-metalness" || m.name === "metal-factor-zero" || m.name === "default-metallic");
const spec: { id: string; description: string; covers: string[]; cases: Case[]; rewrite: (j: GltfJson) => void }[] = [
  {
    id: "metalness-from-red", cases: ["blue-metalness"], covers: ["behaviour.metalness-from-blue", "material.pbrMetallicRoughness.metallicRoughnessTexture"],
    description: "the metalness is read from the red channel (R = 255: a metal) instead of blue",
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", (t) => [t[0], t[1], t[0], t[3]])
  },
  {
    id: "metalness-from-green", cases: ["blue-metalness"], covers: ["behaviour.metalness-from-blue", "material.pbrMetallicRoughness.metallicRoughnessTexture"],
    description: "the metalness is read from the green channel (G = 255: a metal) instead of blue",
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", (t) => [t[0], t[1], t[1], t[3]])
  },
  {
    id: "texture-ignored", cases: ["blue-metalness"], covers: ["behaviour.metalness-from-blue", "material.pbrMetallicRoughness.metallicRoughnessTexture"],
    description: "the metallicRoughness texture is ignored: metalness is the factor alone (1)",
    rewrite: (j) => dropSlot(j, "metallicRoughness")
  },
  {
    id: "metallic-factor-ignored", cases: ["metal-factor-zero"], covers: ["behaviour.metallic-factor-times-texture", "material.pbrMetallicRoughness.metallicFactor"],
    description: "metallicFactor is ignored with a texture present (the texture alone: metalness 1)",
    rewrite: (j) => { delete mat0(j).pbrMetallicRoughness.metallicFactor; }
  },
  {
    id: "default-metallic-zero", cases: ["default-metallic"], covers: ["behaviour.metallic-default-one", "material.pbrMetallicRoughness.metallicFactor"],
    description: "a missing metallicFactor is read as 0 (a dielectric) instead of the default 1",
    rewrite: (j) => { mat0(j).pbrMetallicRoughness.metallicFactor = 0; }
  }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (ONLY(s.cases)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: ONLY(s.cases),
  rewrite: s.rewrite
}));

function build(p: Params, cell: CellBuilder): void {
  buildDesign(designOf(p), cell, { case: p.case });
}
function viewerColours(p: Params): Colour[] {
  const scene = new SceneBuilder({ extensionsUsed: ["KHR_lights_punctual"] });
  const cell = new CellBuilder(scene, "sim", []);
  build(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  const m = mutants.find((x) => x.id === p.viewer);
  if (m) m.rewrite!(json, p);
  return shadeAsset(json, { lighting: "asset", box: designOf(p).box });
}

export const materialMetalRough: FeatureModule = registerFeature({
  id: "material.metalRough",
  group: "Material_MetalRough",
  summary: "Self-verifying metalness: the blue channel of the metallicRoughness texture times metallicFactor, and the default metallicFactor 1 (a metal has no diffuse term: asset-light staging, lit when a dielectric, black when a metal).",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  extensionsUsed: ["KHR_lights_punctual"],
  covers: [
    "behaviour.metalness-from-blue", "behaviour.metallic-factor-times-texture", "behaviour.metallic-default-one",
    "material.pbrMetallicRoughness.metallicFactor", "material.pbrMetallicRoughness.metallicRoughnessTexture", "material.pbrMetallicRoughness.roughnessFactor", "KHR_lights_punctual/light.type=directional"
  ],
  coverWhere: {
    "behaviour.metalness-from-blue": { case: ["blue-metalness"] },
    "behaviour.metallic-factor-times-texture": { case: ["metal-factor-zero"] },
    "behaviour.metallic-default-one": { case: ["default-metallic"] },
    "material.pbrMetallicRoughness.metallicFactor": { case: ["metal-factor-zero", "default-metallic"] },
    "material.pbrMetallicRoughness.metallicRoughnessTexture": { case: ["blue-metalness", "metal-factor-zero"] },
    "material.pbrMetallicRoughness.roughnessFactor": "implicit",
    "KHR_lights_punctual/light.type=directional": "implicit"
  },
  coverNotes: {
    "material.pbrMetallicRoughness.roughnessFactor": "roughnessFactor 0.25 only keeps the highlight away from the sample points; roughness values are not isolated",
    "behaviour.metallic-default-one": "the red plate is a metal only through the default: a default of 0 turns it red (red diffuse + green glow)"
  },
  mutants,
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const colours = viewerColours(viewer);
    return markers.map(() => colours);
  }
});
