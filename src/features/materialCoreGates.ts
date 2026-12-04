/**
 * Material_CoreGates (material.coreGates): four small self-verifying cells for core material rules that every other module only contains implicitly
 * (coverage rows material.pbrMetallicRoughness, material.textureInfo.index, behaviour.vertex-color-multiplication; audit G25). Each cell is ONE plate that is
 * GREEN when the rule is read as specified and RED when a viewer reads it wrongly (every wrong reading ADDS light, never removes it, so it can be red):
 *
 *   pbrObject     material.pbrMetallicRoughness: the plate is MASK with baseColorFactor alpha 0 INSIDE pbrMetallicRoughness (cutoff 0.5) and a RED vertex colour: a correct viewer
 *                 discards every fragment (alpha 0) and shows the GREEN keeper plate behind it; a viewer that ignores the pbrMetallicRoughness object loses the alpha 0
 *                 (white base colour x red COLOR_0 = red) and draws a red plate over the keeper. Mutant: the object replaced by a neutral one (metallic 0).
 *   textureIndex  material.textureInfo.index: two plates share the cell: a decoy (red cross texture) is hidden under the real plate (green texture). A viewer
 *                 that resolves baseColorTexture.index to a different texture (here: the decoy's) shows the red cross on top. Mutant: the index rewritten to the decoy's.
 *   vcIgnored     behaviour.vertex-color-multiplication (l.2705: COLOR_0 is "an extra multiplier for the base color"): baseColorFactor (1, 0.3, 0) x COLOR_0 (0, 1, 0) = (0, 0.3, 0)
 *                 = green; COLOR_0 ignored leaves the orange-red base colour: RED (R - G = 106 and R - B = 255 in sRGB). Mutant: COLOR_0 removed.
 *   vcReplaces    baseColorFactor (0, 1, 0) x COLOR_0 (1, 0.3, 0) = (0, 0.3, 0) = green; a viewer that lets the vertex colour REPLACE the base colour (instead of multiplying) shows
 *                 (1, 0.3, 0): RED. Mutant: baseColorFactor rewritten to white (the base colour dropped from the product).
 * COLOR_0 being linear (not decoded as sRGB) is material.slotDefaults.
 * Flat staging (no lights): the shown colour is the product, as in material.baseColor.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage } from "../raster/image";
import { GREEN_FACTOR } from "./geom/common";
import { FLAT_POINTS, FULL_UV, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { materialNamed } from "./khr/uvCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const CASES = ["pbrObject", "textureIndex", "vcIgnored", "vcReplaces"] as const;
type Case = (typeof CASES)[number];
const CENTER: [number, number] = [0, 0];
const SIZE: [number, number] = [0.84, 0.84];

/** Per case: the mutant id that turns it red. */
const WRONG: Record<Case, string> = {
  pbrObject: "ignores-pbrMetallicRoughness",
  textureIndex: "texture-index-wrong-texture",
  vcIgnored: "color0-ignored",
  vcReplaces: "color0-replaces-base-colour"
};

const ONLY = (c: Case) => (p: Params): boolean => p.case === c;
const mk = (id: Case, description: string, covers: string[], rewrite: (j: GltfJson) => void): Mutant => ({
  id: WRONG[id], description, covers,
  mutate: (p) => (ONLY(id)(p) ? { ...p, viewer: WRONG[id] } : p),
  appliesTo: ONLY(id),
  rewrite
});

const mutants: Mutant[] = [
  mk("pbrObject", "the pbrMetallicRoughness object is ignored (a neutral white, metallic 0, alpha 1 material is drawn: the MASK plate is no longer discarded)", ["material.pbrMetallicRoughness"], (j) => {
    // not a plain delete: the absent object means metallicFactor 1, a black metal under the harness's ambient-only light (three.js), which is "not green" but not red
    materialNamed(j, "pbr-object")!.pbrMetallicRoughness = { metallicFactor: 0, roughnessFactor: 1 };
  }),
  mk("textureIndex", "baseColorTexture.index is not honoured: another texture of the asset is used (the decoy red cross)", ["material.textureInfo.index"], (j) => {
    materialNamed(j, "index-real")!.pbrMetallicRoughness.baseColorTexture.index = materialNamed(j, "index-decoy")!.pbrMetallicRoughness.baseColorTexture.index;
  }),
  mk("vcIgnored", "COLOR_0 is ignored: the plate shows its base colour alone", ["behaviour.vertex-color-multiplication", "mesh.primitive.attributes=COLOR_0"], (j) => {
    for (const m of j.meshes) for (const pr of m.primitives) delete pr.attributes.COLOR_0;
  }),
  mk("vcReplaces", "COLOR_0 replaces the base colour instead of multiplying it (the base colour factor drops out of the product)", ["behaviour.vertex-color-multiplication"], (j) => {
    materialNamed(j, "vc-replaces")!.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1];
  })
];

const solid = (c: [number, number, number]): RGBAImage => glyphTile("check", 32, [...c, 255], [...c, 255]);

export const materialCoreGates: FeatureModule = registerFeature({
  id: "material.coreGates",
  group: "Material_CoreGates",
  summary: "Self-verifying core material rules: pbrMetallicRoughness (an alpha-0 MASK plate that only exists without it), textureInfo.index (a decoy texture), COLOR_0 as an extra multiplier (ignored / replacing).",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "reveal",
  covers: [
    "material.pbrMetallicRoughness", "material.alphaMode=MASK", "material.alphaCutoff", "material.pbrMetallicRoughness.baseColorFactor",
    "material.textureInfo.index", "material.pbrMetallicRoughness.baseColorTexture",
    "behaviour.vertex-color-multiplication", "mesh.primitive.attributes=COLOR_0"
  ],
  coverWhere: {
    "material.pbrMetallicRoughness": { case: ["pbrObject"] },
    "material.alphaMode=MASK": { case: ["pbrObject"] },
    "material.alphaCutoff": { case: ["pbrObject"] },
    "material.pbrMetallicRoughness.baseColorFactor": { case: ["vcIgnored", "vcReplaces"] },
    "material.textureInfo.index": { case: ["textureIndex"] },
    "material.pbrMetallicRoughness.baseColorTexture": { case: ["textureIndex"] },
    "behaviour.vertex-color-multiplication": { case: ["vcIgnored", "vcReplaces"] },
    "mesh.primitive.attributes=COLOR_0": { case: ["vcIgnored", "vcReplaces"] }
  },
  coverNotes: {
    "material.pbrMetallicRoughness.baseColorFactor": "factor x COLOR_0 only (the alpha of the factor in pbrObject is not claimed)",
    "material.alphaMode=MASK": "only as the vehicle of the pbrObject cell: the MASK plate is discarded through the alpha of baseColorFactor"
  },
  mutants,
  build(p, cell) {
    const c = p.case as Case;
    const plate = (name: string, layer: number, material: MatSpec, extra: { color0?: number[]; uv0?: typeof FULL_UV } = {}) =>
      addMaterialQuad(cell, { name, center: CENTER, size: SIZE, layer, material, ...extra });
    if (c === "pbrObject") {
      plate("keeper", 1, { name: "keeper", baseColorFactor: GREEN_FACTOR });
      // alpha 0 inside pbrMetallicRoughness: discarded by the MASK test; without the object: white x COLOR_0 red
      plate("pbr-object", 2, { name: "pbr-object", baseColorFactor: [1, 1, 1, 0], alphaMode: "MASK", alphaCutoff: 0.5 }, { color0: [1, 0, 0] });
    } else if (c === "textureIndex") {
      // a decoy (red cross texture) under the real plate (green texture): the real plate's index must not resolve to the decoy's texture
      plate("index-decoy", 1, { name: "index-decoy", baseTex: { img: { name: "index_decoy_red_cross", image: glyphTile("cross", 64, [255, 0, 0, 255], [255, 170, 170, 255]) }, sampler: NEAREST_CLAMP } }, { uv0: FULL_UV });
      plate("index-real", 2, { name: "index-real", baseTex: { img: { name: "index_real_green", image: solid([0, 150, 60]) }, sampler: NEAREST_CLAMP } }, { uv0: FULL_UV });
    } else if (c === "vcIgnored") {
      plate("vc-ignored", 1, { name: "vc-ignored", baseColorFactor: [1, 0.3, 0, 1] }, { color0: [0, 1, 0] });
    } else {
      plate("vc-replaces", 1, { name: "vc-replaces", baseColorFactor: [0, 1, 0, 1] }, { color0: [1, 0.3, 0] });
    }
    addStackMarker(cell, "plate", CENTER, SIZE, c === "pbrObject" || c === "textureIndex" ? 2 : 1, { layers: [] }, FLAT_POINTS);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    // every wrong reading of its own cell ADDS the red term; the others are no-ops there
    const wrong = viewer.viewer === WRONG[viewer.case as Case];
    return markers.map((m) => (m.samplePoints ?? []).map(() => (wrong ? "red" : "green") as Colour));
  }
});
