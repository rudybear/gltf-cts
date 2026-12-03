/**
 * Mesh_MorphColorAlpha (mesh.morphColorAlpha): COLOR_0 VEC3 / VEC4 mixing and the alpha component of morphed vertex colours
 * (glTF-Sample-Assets issue #301: lexaknyazev's "alpha component when VEC3 accessors are used for vertex colors" and javagl's alphaTestColors3D* /
 * alphaTestColors4D* assets). The spec (Specification.adoc l.1971-1973, l.1976-1983, l.1998):
 *   - an original COLOR_0 stored as VEC3 has alpha 1, so VEC4 deltas change it as if it were VEC4;
 *   - a VEC3 delta has alpha delta 0 (the original alpha is preserved);
 *   - the result is clamped to [0, 1] after the sum.
 * lexaknyazev's point: with weights in [0, 1] and alpha deltas of 1 every result is clamped to opaque, so alpha would never be observable.
 * The cells therefore use his alpha values: alpha deltas 0.5 and NEGATIVE weights where a VEC4 delta acts on a VEC3 original (alpha 1 - 0.5 = 0.5),
 * and originals with alpha 0 / 0.5 (never 1) for VEC4. The original RGB is (1, 0, 0) instead of his (1, 1, 1): an unmorphed or wrongly blended plate
 * then reads RED where a white one would only read "not green".
 *
 * Each cell is a BLEND plate (white, COLOR_0 gives RGB and alpha) made of a left and a right quad, over two opaque backdrops, and the final alpha is 0.5
 * ("cross-fade"): the LEFT quad is bright green (0, 255, 0) over a dark red backdrop (110, 0, 0), the RIGHT quad is that dark red over a green backdrop.
 *   alpha 0.5   both halves read (55, 127, 0): GREEN
 *   alpha 0     the plate vanishes: left shows the red backdrop (RED), right the green one
 *   alpha 1     the plate is opaque: left stays green, right is the dark red (RED)
 * so ANY alpha other than 0.5 turns a half red (alpha 0.25 / 0.75: one half "not green" and the other mixed). The RGB of every quad comes from the
 * deltas too (original red (1, 0, 0), left delta (-1, 1, 0) giving (0, 1, 0), right delta (-0.845, 0, 0) giving (0.155, 0, 0)), split over the two
 * targets in the mixed cases so that both must be applied: a delta that is dropped leaves red / partial colours, "not green".
 * case                 original       targets (weights)                        alpha          what a wrong viewer shows
 *   v3_t3              VEC3           [VEC3] (1)                               1 (trivial)    VEC3 original given alpha 0: plate vanishes (both halves over red: RED)
 *   v4_t4              VEC4 a=0       [VEC4 da=+0.5] (1)                       0.5 (trivial)  delta alpha dropped: a = 0
 *   v3_t4              VEC3           [VEC4 da=+0.5] (-1)                      0.5            VEC4 delta ignored: opaque; VEC3 original given alpha 0: a = 0
 *   v3_t3t4 / v3_t4t3  VEC3           [VEC3, VEC4 da=+0.5] (1, -1) / reversed   0.5            mixed targets mishandled, order dependence
 *   v4_t3              VEC4 a=0.5     [VEC3] (1)                               0.5            VEC3 delta given alpha 1: a = 1
 *   v4_t3t4 / v4_t4t3  VEC4 a=0       [VEC3, VEC4 da=+0.5] (1, 1) / reversed    0.5            mixed targets mishandled, order dependence
 * Mutants are BAKED (morphKit.ts bakeColor0): the asset is rewritten as a static colour holding what the wrong viewer computes.
 */
import { materialIndex } from "../../cell/materialQuad";
import { addCheckMarker, mutant, normalsZ } from "./common";
import { acc, bakeColor0, positions } from "./morphKit";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

interface Tgt { dims: 3 | 4; w: number; rgb: "all" | "A" | "B" }
interface Case { dims: 3 | 4; a0: number; targets: Tgt[]; af: number }
const CASES: Record<string, Case> = {
  v3_t3: { dims: 3, a0: 1, targets: [{ dims: 3, w: 1, rgb: "all" }], af: 1 },
  v4_t4: { dims: 4, a0: 0, targets: [{ dims: 4, w: 1, rgb: "all" }], af: 0.5 },
  v3_t4: { dims: 3, a0: 1, targets: [{ dims: 4, w: -1, rgb: "all" }], af: 0.5 },
  v3_t3t4: { dims: 3, a0: 1, targets: [{ dims: 3, w: 1, rgb: "A" }, { dims: 4, w: -1, rgb: "B" }], af: 0.5 },
  v3_t4t3: { dims: 3, a0: 1, targets: [{ dims: 4, w: -1, rgb: "B" }, { dims: 3, w: 1, rgb: "A" }], af: 0.5 },
  v4_t3: { dims: 4, a0: 0.5, targets: [{ dims: 3, w: 1, rgb: "all" }], af: 0.5 },
  v4_t3t4: { dims: 4, a0: 0, targets: [{ dims: 3, w: 1, rgb: "A" }, { dims: 4, w: 1, rgb: "B" }], af: 0.5 },
  v4_t4t3: { dims: 4, a0: 0, targets: [{ dims: 4, w: 1, rgb: "B" }, { dims: 3, w: 1, rgb: "A" }], af: 0.5 }
};
const NAMES = Object.keys(CASES);
const set = (...n: string[]) => (p: Params) => n.includes(String(p.case));
const has3Delta = set("v3_t3t4", "v3_t4t3", "v4_t3", "v4_t3t4", "v4_t4t3");
const has4Delta = set("v4_t4", "v3_t4", "v3_t3t4", "v3_t4t3", "v4_t3t4", "v4_t4t3");
const mixed = set("v3_t3t4", "v3_t4t3", "v4_t3t4", "v4_t4t3");
const v3 = set("v3_t3", "v3_t4", "v3_t3t4", "v3_t4t3");

const DARK_RED_LIN = 0.155; // sRGB 110
/** Original RGB: red, so that a plate left unmorphed (or with a wrong alpha) is RED, not white. */
const ORIG = [1, 0, 0];
const LEFT_FINAL = [0, 1, 0];
const RIGHT_FINAL = [DARK_RED_LIN, 0, 0];
const FRACS = [0.12, 0.25, 0.75, 0.88].flatMap((s) => [0.3, 0.7].map((t) => ({ s, t })));
const HX = 0.43;
const GAP = 0.02;

export const morphColorAlpha: FeatureModule = registerFeature({
  id: "mesh.morphColorAlpha",
  group: "Mesh_MorphColorAlpha",
  summary:
    "Morphed COLOR_0 VEC3 / VEC4 mixing and alpha on a BLEND plate: VEC3 original = alpha 1, VEC3 delta = alpha delta 0; targets [4], [3,4], [4,3] on a VEC3 original and [3], [3,4], [4,3] on a VEC4 original (alpha 0.5 results, negative weights).",
  axes: [{ name: "case", values: NAMES }],
  oracle: "subtractive",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=COLOR_0",
    "mesh.weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-weights-unclamped",
    "behaviour.morph-color-vec3-original-alpha-one",
    "behaviour.morph-color-vec3-delta-alpha-zero",
    "behaviour.alpha-source-product"
  ],
  coverWhere: {
    "behaviour.morph-weights-unclamped": { case: ["v3_t4", "v3_t3t4", "v3_t4t3"] },
    "behaviour.morph-color-vec3-original-alpha-one": { case: ["v3_t3", "v3_t4", "v3_t3t4", "v3_t4t3"] },
    "behaviour.morph-color-vec3-delta-alpha-zero": { case: ["v4_t3", "v4_t3t4", "v4_t4t3", "v3_t3t4", "v3_t4t3"] }
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const c = CASES[String(p.case)];
    // two quads: left x in [-HX, -GAP], right x in [GAP, HX]; vertex order BL, BR, TR, TL per quad
    const quad = (x0: number, x1: number) => [[x0, -HX, 0.02], [x1, -HX, 0.02], [x1, HX, 0.02], [x0, HX, 0.02]];
    const pos = [...quad(-HX, -GAP), ...quad(GAP, HX)];
    const final = (v: number) => (v < 4 || c.af === 1 ? LEFT_FINAL : RIGHT_FINAL);
    const D = (v: number) => final(v).map((f, k) => f - ORIG[k]);
    const orig = pos.map(() => (c.dims === 3 ? [...ORIG] : [...ORIG, c.a0]));
    const targets = c.targets.map((t) => {
      const rows = pos.map((_, v) => {
        const d = D(v);
        const rgb = t.rgb === "all" ? d : t.rgb === "A" ? [d[0], 0, 0] : [0, d[1], d[2]];
        const row = rgb.map((x) => x / t.w);
        // the only alpha delta in a case is the VEC4 target's: (final alpha - original alpha) / weight
        return t.dims === 4 ? [...row, (c.af - c.a0) / t.w] : row;
      });
      return { COLOR_0: acc(doc, rows) };
    });
    // opaque backdrops under the left / right quad, inset by 0.01 so that no unblended edge shows
    const back = (name: string, x0: number, x1: number, lin: number[]) =>
      cell.addQuad({ name, center: [(x0 + x1) / 2, 0], size: [x1 - x0 - 0.02, 2 * HX - 0.02], layer: 1, material: { name, baseColorFactor: [lin[0], lin[1], lin[2], 1] } });
    back("backdrop.left", -HX, -GAP, [DARK_RED_LIN, 0, 0]);
    back("backdrop.right", GAP, HX, c.af === 1 ? [DARK_RED_LIN, 0, 0] : [0, 1, 0]);
    const material = materialIndex(cell.scene, { name: "blend", baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, alphaMode: "BLEND" });
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{
        attributes: { POSITION: positions(doc, pos), NORMAL: normalsZ(doc, 8), COLOR_0: acc(doc, orig) },
        indices: doc.addIndices16([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]), material, mode: 4, targets
      }],
      weights: c.targets.map((t) => t.w)
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell, { samples: FRACS, oracle: "subtractive" });
  },
  mutants: [
    mutant({ id: "ignores-morph-targets", description: "Viewer ignores morph targets (the original red colour and alpha are shown)", effective: () => true, rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) }), // eslint-disable-line @typescript-eslint/no-explicit-any
    mutant({ id: "vec3-delta-alpha-one", description: "Viewer gives a VEC3 delta alpha 1 (the spec: 0, the original alpha is preserved)", effective: has3Delta, rewrite: (j, p) => has3Delta(p) && bakeColor0(j, { vec3DeltaAlpha: 1 }) }),
    mutant({ id: "vec3-original-alpha-zero", description: "Viewer gives an original VEC3 colour alpha 0 (the spec: 1)", effective: v3, rewrite: (j, p) => v3(p) && bakeColor0(j, { vec3OriginalAlpha: 0 }) }),
    mutant({ id: "vec4-delta-alpha-ignored", description: "Viewer reads every delta as VEC3: the alpha of VEC4 deltas is dropped", effective: has4Delta, rewrite: (j, p) => has4Delta(p) && bakeColor0(j, { ignoreDeltaAlpha: true }) }),
    mutant({ id: "element-type-from-first-target", description: "Viewer takes the element type of ALL targets from the first one (mixed [3,4]: the VEC4 alpha is dropped; mixed [4,3]: the VEC3 delta reads an alpha of 1): result depends on the order", effective: mixed, rewrite: (j, p) => mixed(p) && bakeColor0(j, { elementTypeFromFirst: true }) }),
    mutant({
      id: "clamps-weights-to-unit", description: "Viewer clamps morph weights to [0, 1]: the negative weight of the VEC4 target becomes 0",
      effective: set("v3_t4", "v3_t3t4", "v3_t4t3"),
      rewrite: (j, p) => set("v3_t4", "v3_t3t4", "v3_t4t3")(p) && j.meshes.forEach((m: any) => m.weights && (m.weights = m.weights.map((x: number) => Math.min(1, Math.max(0, x))))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
