/**
 * Material_LitGates (material.litGates, `lighting: "asset"`): self-verifying lit cells of core materials that the pair modules could only judge with a comparePair / mustDiffer
 * (spec audit G55, G64; the ext.lightGates pattern of gateKit.ts: ONE plate, ONE marker, no environment, only the directional light the asset declares).
 *
 * Light budget (GGX, Smith-correlated visibility, plate normal = view = light = +Z, so the peak sits on the plate): the specular lobe of a black dielectric (F0 0.04) is
 *   roughness 0.25 (alpha 0.0625):  F0 * D * Vis = 0.04 * 81.5 * 0.25 = 0.82 per lux   (bright)
 *   roughness 1    (alpha 1):       F0 * D * Vis = 0.04 * 0.318 * 0.25 = 0.0032 per lux (invisible)
 *
 *   roughness            PRESENT gate: baseColor black, metallic 0, roughnessFactor 0.25, a dim RED emissive bed and a GREEN light at lux 1: the smooth lobe adds a bright green highlight
 *                        (GREEN); a viewer that ignores roughnessFactor (the default 1 is rough) leaves the red bed (RED).      Mutant: roughnessFactor removed.
 *   roughnessDefault     ABSENT gate: the same plate with NO roughnessFactor (the default is 1), a dim GREEN bed and a RED light: the correct rough plate adds no highlight (GREEN); a viewer
 *                        whose default is smooth adds a bright red highlight (RED).                                         Mutant: roughnessFactor 0.25 written.
 *   defaultMaterial      a primitive WITHOUT `material` (the default material is white, metallicFactor 1, roughnessFactor 1: a metal, l.2970) with COLOR_0 (0.25, 1, 0.25) under a white light of
 *                        10 lux: a metal has no diffuse term and its rough lobe gives F0 * D * Vis * 10 = 0.8 per channel x COLOR_0 = (0.2, 0.8, 0.2) = GREEN. A matte reading (the viewer's
 *                        default is metallicFactor 0) has the diffuse term 1/pi * 10 = 3.2 x COLOR_0 = (0.8, 1 (clipped), 0.8), a pale near-white: NOT green. Red is impossible in this cell: a
 *                        primitive without material has no emissive or alpha term to add, the vertex colour scales every light channel alike, and a shading model can only
 *                        change the BRIGHTNESS of the plate, never the hue of white x COLOR_0 (the ordering of the sRGB channels is preserved). The cell is judged by the GREEN class
 *                        (a clipped matte plate is "other"), the mutant is "not green", and the coverage matrix counts the rewrite.
 * Mutants are JSON rewrites of what a broken viewer computes. A CPU check of the budget is tests/litGates.test.ts.
 */
import type { CellBuilder } from "../cell/cell";
import { LAYER_DZ } from "../cell/cell";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";
import type { Mat } from "./khr/common";
import { Y0, PLATE } from "./khr/common";
import { addGateMarker, addLights, addPlate, GREEN_BED, GREEN_LIGHT, RED_BED, RED_LIGHT, unlitDecor, type LightSpec } from "./khr/gateKit";

type V3 = [number, number, number];
const BLACK = (bed: V3, extra: NonNullable<Mat["base"]> = {}): NonNullable<Mat["base"]> => ({ baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, emissiveFactor: bed, ...extra });

const GATES = ["roughness", "roughnessDefault", "defaultMaterial"] as const;
type Gate = (typeof GATES)[number];
/** The default-material cell: COLOR_0 and the white light's illuminance (see the header). */
export const DEFAULT_COLOUR: V3 = [0.25, 1, 0.25];
export const DEFAULT_LUX = 10;

const WRONG: Record<Gate, string> = { roughness: "roughness-ignored", roughnessDefault: "default-roughness-smooth", defaultMaterial: "default-material-matte" };
const ONLY = (g: Gate) => (p: Params): boolean => p.gate === g;
const testMat = (j: GltfJson): GltfJson => j.materials.find((m: GltfJson) => m.name === "test");
const mk = (g: Gate, description: string, covers: string[], rewrite: (j: GltfJson) => void): Mutant => ({
  id: WRONG[g], description, covers,
  mutate: (p) => (ONLY(g)(p) ? { ...p, viewer: WRONG[g] } : p),
  appliesTo: ONLY(g),
  rewrite
});

const mutants: Mutant[] = [
  mk("roughness", "roughnessFactor is ignored (a rough plate: the default 1)", ["material.pbrMetallicRoughness.roughnessFactor"], (j) => { delete testMat(j).pbrMetallicRoughness.roughnessFactor; }),
  mk("roughnessDefault", "a missing roughnessFactor is read as a smooth surface (0.25) instead of the default 1", ["material.pbrMetallicRoughness.roughnessFactor", "behaviour.roughness-default-one"], (j) => { testMat(j).pbrMetallicRoughness.roughnessFactor = 0.25; }),
  mk("defaultMaterial", "the viewer's default material is matte (metallicFactor 0) instead of a metal (metallicFactor 1): the plate is lit by the diffuse term (l.2970)", ["behaviour.default-material", "behaviour.default-material-metallic"], (j) => {
    const prim = j.meshes.find((m: GltfJson) => m.name === "default-plate").primitives[0];
    prim.material = (j.materials ??= []).push({ name: "matte-default", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }) - 1;
  })
].map((m) => (m.id === WRONG.defaultMaterial ? { ...m, notRed: true } : m));

function plate(cell: CellBuilder): void {
  // no `material`: the primitive is drawn with the default material
  const doc = cell.scene.doc;
  const h = PLATE / 2;
  const pos = doc.addPositions([-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0], [-h, -h, 0], [h, h, 0]);
  const attributes: Record<string, number> = {
    POSITION: pos,
    NORMAL: doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3"),
    COLOR_0: doc.addFloats(Array.from({ length: 4 }, () => DEFAULT_COLOUR).flat(), "VEC3")
  };
  const mesh = doc.push("meshes", { name: "default-plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), mode: 4 }] });
  cell.addChild(cell.scene.node({ name: "default-plate", mesh, translation: [0, Y0, 2 * LAYER_DZ] }));
}

export const materialLitGates: FeatureModule = registerFeature({
  id: "material.litGates",
  group: "Material_LitGates",
  summary: "Self-verifying lit core materials: roughnessFactor (a smooth lobe over a red bed, and the rough default over a green bed) and the default material as a metal (a vertex-coloured primitive without material stays green only as a metal, a matte default clips to white).",
  axes: [{ name: "gate", values: [...GATES] }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  extensionsUsed: ["KHR_lights_punctual", "KHR_materials_unlit"],
  covers: [
    "material.pbrMetallicRoughness.roughnessFactor", "behaviour.roughness-default-one", "behaviour.default-material", "behaviour.default-material-metallic",
    "mesh.primitive.material", "mesh.primitive.attributes=COLOR_0"
  ],
  coverWhere: {
    "material.pbrMetallicRoughness.roughnessFactor": { gate: ["roughness", "roughnessDefault"] },
    "behaviour.roughness-default-one": { gate: ["roughnessDefault"] },
    "behaviour.default-material": { gate: ["defaultMaterial"] },
    "behaviour.default-material-metallic": { gate: ["defaultMaterial"] },
    "mesh.primitive.material": { gate: ["defaultMaterial"] },
    "mesh.primitive.attributes=COLOR_0": { gate: ["defaultMaterial"] }
  },
  coverNotes: {
    "behaviour.default-material": "the failing reading (a matte default) clips to white: 'not green', never red (see the module header: a shading model cannot change the hue of white x COLOR_0)",
    "behaviour.default-material-metallic": "the failing reading (a matte default) clips to white: 'not green', never red (see the module header)"
  },
  finalize: (_p, doc) => unlitDecor(doc),
  mutants,
  build(p, cell) {
    const g = p.gate as Gate;
    if (g === "defaultMaterial") {
      plate(cell);
      addLights(cell, [{ color: [1, 1, 1], lux: DEFAULT_LUX }]);
    } else {
      const present = g === "roughness";
      const light: LightSpec = { color: present ? GREEN_LIGHT : RED_LIGHT, lux: 1 };
      const bed = present ? RED_BED : GREEN_BED;
      addPlate(cell, { base: BLACK(bed, present ? { roughnessFactor: 0.25 } : { roughnessFactor: null }) });
      addLights(cell, [light]);
    }
    addGateMarker(cell);
  }
});
