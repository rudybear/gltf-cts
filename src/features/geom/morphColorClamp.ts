/**
 * Mesh_MorphColorClamp (mesh.morphColorClamp): vertex colour clamping after the sum (glTF-Sample-Assets issue #301, javagl's
 * vertexColorClamping and lexaknyazev's three formulas). The spec says morphed COLOR_0 components SHOULD be clamped to [0, 1] AFTER all
 * deltas are applied (Specification.adoc l.1998), i.e. clamp(original + w0 * t0 + w1 * t1). The two wrong orders are
 *   wrong1 = original + clamp(w0 * t0 + w1 * t1)           and           wrong2 = original + clamp(w0 * t0) + clamp(w1 * t1).
 * NEGATIVE weights make all three differ (a clamp never matters when every term is in [0, 1]); javagl's numbers (original 0.25, w0 0.75 with
 * t0 0.5, w1 -0.75 with t1 1.0) give correct 0, wrong1 0.25, wrong2 0.625. A colour cannot turn a plate from green to RED by itself
 * (multiplicative, and a clamp error only ever makes the value LARGER), so the cells read the clamped value through ALPHA or through a
 * large red value:
 *   case=alphaMask   javagl's numbers on the ALPHA channel (VEC4 COLOR_0 = (1, 1, 1, a)), a red MASK plate (alphaCutoff 0.1) over a green plate:
 *                    correct a = 0 punches a hole and the green plate shows; wrong1 0.25 and wrong2 0.625 keep the red plate.
 *   case=alphaBlend  strong numbers on the alpha channel of a BLEND plate: original 1, w0 0.5 with t0 1, w1 -1 with t1 2: correct 0 (transparent, green
 *                    shows), wrong1 1 and wrong2 1.5 -> 1 (opaque red).
 *   case=rgb         the same strong numbers on the red channel of a VEC3 COLOR_0 (r, 0.17, 0) on an opaque white plate: correct (0, 0.17, 0) is a dark
 *                    green (0, 114, 0) (the Sample Renderer adds a 0.04 specular floor: (56, 127, 56) is still green), wrong1 and wrong2 give red channel 1: (255, 114, 0) RED.
 *   case=rgbJavagl   javagl's numbers on the red channel: correct (0, 114, 0) green, wrong1 (137, 114, 0) is only "not green", wrong2 (206, 114, 0) red.
 * Weights are the mesh's default weights [w0, w1]. Mutants are BAKED (morphKit.ts bakeColor0): the asset is rewritten as a static colour holding what
 * the wrong viewer computes; clamping the weights themselves to [0, 1] is a plain weights rewrite.
 */
import { materialIndex } from "../../cell/materialQuad";
import { addCheckMarker, CHECK_SIZE, CHECK_Z, corners, mutant, normalsZ } from "./common";
import { acc, bakeColor0, positions } from "./morphKit";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

interface Case { channel: "rgb" | "alpha"; mode?: "BLEND" | "MASK"; o: number; d0: number; w0: number; d1: number; w1: number }
const CASES: Record<string, Case> = {
  alphaMask: { channel: "alpha", mode: "MASK", o: 0.25, d0: 0.5, w0: 0.75, d1: 1, w1: -0.75 },
  alphaBlend: { channel: "alpha", mode: "BLEND", o: 1, d0: 1, w0: 0.5, d1: 2, w1: -1 },
  rgb: { channel: "rgb", o: 1, d0: 1, w0: 0.5, d1: 2, w1: -1 },
  rgbJavagl: { channel: "rgb", o: 0.25, d0: 0.5, w0: 0.75, d1: 1, w1: -0.75 }
};
const FRACS = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];
const G = 0.17;

export const morphColorClamp: FeatureModule = registerFeature({
  id: "mesh.morphColorClamp",
  group: "Mesh_MorphColorClamp",
  summary: "Vertex colour clamping after the sum: clamp(original + w0 t0 + w1 t1) with negative weights, read through alpha (MASK / BLEND) or the red channel; the two earlier-clamp formulas are mutants.",
  axes: [{ name: "case", values: Object.keys(CASES) }],
  oracle: "subtractive",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=COLOR_0",
    "mesh.weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-weights-unclamped",
    "behaviour.morph-color-clamp-after-sum"
  ],
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const c = CASES[String(p.case)];
    const alpha = c.channel === "alpha";
    const q = corners(CHECK_SIZE, CHECK_Z);
    if (alpha) {
      // the green plate shows through when the morphed alpha is 0
      cell.addQuad({ name: "green.plate", center: [0, 0], size: [0.8, 0.8], layer: 1, material: { name: "green", baseColorFactor: [0, 1, 0.1, 1] } });
    }
    const four = (v: number[]) => [0, 1, 2, 3].map(() => v);
    const attributes: Record<string, number> = { POSITION: positions(doc, q), NORMAL: normalsZ(doc, 4) };
    const baseRow = alpha ? [1, 1, 1, c.o] : [c.o, G, 0];
    attributes.COLOR_0 = acc(doc, four(baseRow));
    const delta = (d: number) => acc(doc, four(alpha ? [0, 0, 0, d] : [d, 0, 0]));
    const material = materialIndex(cell.scene, {
      name: "plate",
      baseColorFactor: alpha ? [0.8, 0, 0, 1] : [1, 1, 1, 1],
      metallicFactor: 0,
      roughnessFactor: 1,
      ...(c.mode ? { alphaMode: c.mode } : {}),
      ...(c.mode === "MASK" ? { alphaCutoff: 0.1 } : {})
    });
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4, targets: [{ COLOR_0: delta(c.d0) }, { COLOR_0: delta(c.d1) }] }],
      weights: [c.w0, c.w1]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell, { samples: FRACS, oracle: "subtractive" });
  },
  mutants: [
    mutant({ id: "ignores-morph-targets", description: "Viewer ignores morph targets (the original colour / alpha is shown)", effective: () => true, rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) }), // eslint-disable-line @typescript-eslint/no-explicit-any
    mutant({ id: "clamp-sum-then-add", description: "Viewer computes original + clamp(sum of weighted deltas) (the negative sum is clamped to 0 before the original is added)", effective: () => true, rewrite: (j) => bakeColor0(j, { clamp: "sumThenAdd" }) }),
    mutant({ id: "clamp-terms-then-sum", description: "Viewer computes original + sum of clamp(weighted delta) (each negative term is clamped to 0 before the sum)", effective: () => true, rewrite: (j) => bakeColor0(j, { clamp: "termsThenSum" }) }),
    mutant({
      id: "clamps-weights-to-unit", description: "Viewer clamps morph weights to [0, 1]: the negative weight becomes 0",
      effective: () => true, rewrite: (j) => j.meshes.forEach((m: any) => m.weights && (m.weights = m.weights.map((x: number) => Math.min(1, Math.max(0, x))))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
