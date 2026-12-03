/**
 * Mesh_MorphTexCoords (mesh.morphTexCoords): several morphed texture coordinate sets (glTF-Sample-Assets issue #301, javagl's multipleTexCoords
 * and lexaknyazev's suggestion: "separate coordinates for base color and metallic-roughness textures; the initial state could be the same but
 * their respective deltas could have opposite signs"). Morph TEXCOORD_0 only, TEXCOORD_1 only, or both in one target
 * (Specification.adoc l.1832-1834: any semantic present in the primitive may be morphed; clients MAY ignore morphed TEXCOORD_n, l.1939).
 *
 * Two textures on two sets, both flat colour halves (u < 0.5 | u >= 0.5, nearest, clamped), so the plate shows one colour per state:
 *   baseColorTexture on TEXCOORD_0   left half OK (0, 150, 20), right half BAD (205, 30, 30)      the base UV0 sits on BAD, delta -0.5 -> OK
 *   emissiveTexture  on TEXCOORD_1   left half ON (255, 0, 0),  right half OFF (0, 0, 0)          the base UV1 sits on ON,  delta +0.5 -> OFF
 * (emissive rather than metallic-roughness: it shows without lighting). The plate is green only when UV0 is on OK AND UV1 is on OFF: a missed
 * TEXCOORD_0 delta gives a red BAD plate, a missed TEXCOORD_1 delta adds a full red emissive on top of the green: (255, 150, 20) RED.
 *   morph=uv0   UV1 starts on OFF and has no delta: it must STAY there (a viewer that applies the TEXCOORD_0 delta to both sets moves it onto ON)
 *   morph=uv1   UV0 starts on OK and has no delta: it must stay (a viewer that applies the TEXCOORD_1 delta to both sets moves it onto BAD)
 *   morph=both  both deltas in one target, opposite signs
 * The UV windows are 0.1 wide near the ends (0.05..0.15 and 0.85..0.95), so half a delta still lands on the wrong half.
 * weights as mesh.morphInit (default weights on the mesh): 1, 0.5 with delta x2, 2 with delta x0.5, -1 with delta x-1.
 */
import { RGBAImage } from "../../raster/image";
import { materialIndex } from "../../cell/materialQuad";
import { addCheckMarker, CHECK_SIZE, CHECK_Z, corners, mutant, normalsZ, NEAREST_CLAMP } from "./common";
import { acc, positions, WEIGHT_AXIS, WEIGHT_CASES, weightMutants, type WeightCase } from "./morphKit";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const FRACS = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];
/** 32 x 8 image: the left 16 columns one colour, the right 16 another. */
function halves(left: [number, number, number], right: [number, number, number]): RGBAImage {
  const img = new RGBAImage(32, 8, [...right, 255]);
  img.fillRect(0, 0, 16, 8, [...left, 255]);
  return img;
}
const BASE_IMG = { name: "uv0_ok_bad", image: halves([0, 150, 20], [205, 30, 30]) };
const EMIT_IMG = { name: "uv1_on_off", image: halves([255, 0, 0], [0, 0, 0]) };
/** UV windows (u0, u1 of a plate whose v runs 0.25..0.75). */
const LEFT = [0.05, 0.15];
const RIGHT = [0.85, 0.95];
const uvRows = ([u0, u1]: number[]) => [[u0, 0.75], [u1, 0.75], [u1, 0.25], [u0, 0.25]]; // BL, BR, TR, TL
const MORPHS = ["uv0", "uv1", "both"] as const;

export const morphTexCoords: FeatureModule = registerFeature({
  id: "mesh.morphTexCoords",
  group: "Mesh_MorphTexCoords",
  summary: "Morph TEXCOORD_0 only, TEXCOORD_1 only, or both (opposite deltas): base colour texture on set 0, emissive texture on set 1; weights 1, 0.5, 2, -1.",
  axes: [{ name: "morph", values: [...MORPHS] }, WEIGHT_AXIS],
  oracle: "subtractive",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=TEXCOORD_0",
    "mesh.primitive.attributes=TEXCOORD_0",
    "mesh.primitive.attributes=TEXCOORD_1",
    "mesh.weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-weights-unclamped",
    "behaviour.morph-texcoord-sets-independent"
  ],
  coverWhere: { "mesh.primitive.targets=TEXCOORD_0": { morph: ["uv0", "both"] } },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const { k, w } = WEIGHT_CASES[p.weights as WeightCase];
    const morph = p.morph as (typeof MORPHS)[number];
    const q = corners(CHECK_SIZE, CHECK_Z);
    const attributes: Record<string, number> = { POSITION: positions(doc, q), NORMAL: normalsZ(doc, 4) };
    const target: Record<string, number> = {};
    const du = (d: number) => acc(doc, [0, 1, 2, 3].map(() => [d * k, 0]));
    // UV0: starts on BAD (right) when morphed, else sits on OK; UV1: starts on ON (left) when morphed, else sits on OFF
    const m0 = morph !== "uv1";
    const m1 = morph !== "uv0";
    attributes.TEXCOORD_0 = acc(doc, uvRows(m0 ? RIGHT : LEFT));
    attributes.TEXCOORD_1 = acc(doc, uvRows(m1 ? LEFT : RIGHT));
    if (m0) target.TEXCOORD_0 = du(-0.5);
    if (m1) target.TEXCOORD_1 = du(0.5);
    const material = materialIndex(cell.scene, {
      name: "two sets",
      baseTex: { img: BASE_IMG, sampler: NEAREST_CLAMP },
      emissiveTex: { img: EMIT_IMG, sampler: NEAREST_CLAMP, texCoord: 1 },
      emissiveFactor: [1, 1, 1],
      metallicFactor: 0,
      roughnessFactor: 1
    });
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4, targets: [target] }],
      weights: [w]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell, { samples: FRACS, oracle: "subtractive" });
  },
  mutants: [
    ...weightMutants(
      { clamp: (p) => p.weights === "over" || p.weights === "neg", down: (p) => p.weights === "half" },
      ["ignores-node-weights", "ignores-mesh-weights", "mesh-weights-override-node"]
    ),
    mutant({
      id: "ignores-texcoord1-deltas", description: "Viewer morphs TEXCOORD_0 only (TEXCOORD_1 deltas are ignored)",
      effective: (p) => p.morph !== "uv0",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.TEXCOORD_1))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-texcoord0-deltas", description: "Viewer ignores TEXCOORD_0 deltas",
      effective: (p) => p.morph !== "uv1",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.TEXCOORD_0))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "texcoord-sets-share-deltas", description: "Viewer applies the morph's texture coordinate delta to every set (the delta of the only morphed set also moves the other)",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const d = t.TEXCOORD_0 ?? t.TEXCOORD_1; // with both present the viewer uses the first set's delta for both
        if (d !== undefined) (t.TEXCOORD_0 = d), (t.TEXCOORD_1 = d);
      })))
    }),
    mutant({
      id: "texcoord-deltas-swapped", description: "Viewer applies TEXCOORD_0's deltas to set 1 and TEXCOORD_1's to set 0",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const a = t.TEXCOORD_0;
        const b = t.TEXCOORD_1;
        delete t.TEXCOORD_0;
        delete t.TEXCOORD_1;
        if (b !== undefined) t.TEXCOORD_0 = b;
        if (a !== undefined) t.TEXCOORD_1 = a;
      })))
    })
  ]
});
