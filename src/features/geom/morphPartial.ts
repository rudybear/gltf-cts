/**
 * Mesh_MorphPartial (mesh.morphPartial, lit): partial morph targets (glTF-Sample-Assets issue #301, javagl's partialTargets and
 * partialTargetsFallbacks). The primitive has POSITION and NORMAL; target 0 holds POSITION deltas ONLY, target 1 holds NORMAL deltas ONLY
 * (a semantic missing from a target means zero deltas, Specification.adoc l.1836-1841). The four weight states [0, 0], [0, 1], [1, 0] and
 * [1, 1] are four static cells (default weights), so each state is judged in isolation, in any viewer, with no animation to start.
 * variant=fallback is the same asset with every target listing ALL attributes, explicit all-zero accessors for the unused ones: both
 * variants must look identical (javagl: Babylon.js needs the dummy POSITION deltas, the Sample Viewer also chokes on missing ones).
 *
 * Each cell judges both attributes at once:
 *   position  target 0 moves the 0.5 x 0.5 plate by +0.2 in x; the red X plate sits where the plate belongs in this state, so a plate at the
 *             wrong place leaves the X showing;
 *   normal    the plate is the lit plate of morphKit.ts (green only when its shading normal faces the sun). If w1 = 1 the base normal is a
 *             nonsense -L and target 1's delta brings it to L; if w1 = 0 the base normal is L and target 1's (unused) delta would turn it to -L,
 *             so a viewer that applies target 1 at weight 0, ignores the weights or applies the normal delta of the wrong target reads RED.
 *             (The normal delta must change the shading; with a fixed sun a state-independent base normal could not tell "delta ignored" from
 *             "delta applied" in the state that needs it.)
 * The plate's local frame is offset (see OFFX): that makes a viewer that fills omitted deltas with the base values visible as a displaced plate.
 * Mutants: no morph targets / no POSITION deltas / no NORMAL deltas, partial targets dropped (a viewer that only reads targets with all
 * attributes: caught only in variant=partial), targets without a POSITION delta dropped (Babylon.js behaviour reported in issue #301: caught
 * only in variant=partial), the two weights swapped, all weights forced to 1.
 */
import { ATLAS_TL, CHECK_Z, cornerUvs, FULL, geomImage, mutant, NEAREST_CLAMP, X_LAYER, X_TL } from "./common";
import { acc, L_HAT, litPlateMaterial, positions, STROKE_POINTS, vadd, vscale, vsub, vunit, zeros, B_C } from "./morphKit";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const H = 0.25;
const REST_X = -0.1;
/**
 * The plate's local frame sits OFFX to the right of its node (the node is translated by -OFFX): a viewer that fills a target's missing
 * POSITION with the BASE positions as if they were deltas (three.js GLTFLoader.addMorphTargets) adds OFFX-sized coordinates to the plate and
 * throws it out of its place, where the red X shows. With the plate around the node origin that error would only grow it and still cover the X.
 */
const OFFX = 0.7;
const SHIFT = 0.2;
const STATES = { w00: [0, 0], w01: [0, 1], w10: [1, 0], w11: [1, 1] } as const;
type State = keyof typeof STATES;
const DARK = vunit(vadd(vscale(L_HAT, -1), vscale(B_C, 0.03)));

export const morphPartial: FeatureModule = registerFeature({
  id: "mesh.morphPartial",
  group: "Mesh_MorphPartial",
  summary:
    "Partial morph targets: target 0 only POSITION, target 1 only NORMAL, in the four weight states [0,0] [0,1] [1,0] [1,1]; and the fallback variant with explicit zero accessors for the unused attributes (must look identical).",
  axes: [
    { name: "variant", values: ["partial", "fallback"] },
    { name: "state", values: Object.keys(STATES), describe: (v) => `weights [${STATES[v as State].join(", ")}]` }
  ],
  oracle: "reveal",
  lighting: "lit",
  sheet: false,
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=POSITION",
    "mesh.primitive.targets=NORMAL",
    "mesh.weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-missing-delta-zero",
    "behaviour.morph-normals-applied"
  ],
  coverWhere: {
    "behaviour.morph-missing-delta-zero": { variant: ["partial"] },
    "behaviour.morph-normals-applied": { state: ["w01", "w11"] }
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const [w0, w1] = STATES[p.state as State];
    const cx = REST_X + (w0 ? SHIFT : 0);
    const base = [[-H, -H, CHECK_Z], [H, -H, CHECK_Z], [H, H, CHECK_Z], [-H, H, CHECK_Z]].map((r) => [r[0] + REST_X + OFFX, r[1], r[2]]);
    const four = (v: number[]) => [0, 1, 2, 3].map(() => v);
    // the red X plate under the plate's CORRECT place for this state
    cell.addQuad({
      name: "x.plate", center: [cx, 0], size: [2 * H - 0.04, 2 * H - 0.04], layer: X_LAYER,
      material: { name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: X_TL
    });
    const n0 = w1 ? DARK : [...L_HAT];
    const d1 = w1 ? vsub(L_HAT, DARK) : vscale([...L_HAT], -2); // w1 = 0: applying the delta would give -L (dark)
    const attributes: Record<string, number> = {
      POSITION: positions(doc, base),
      NORMAL: acc(doc, four(n0)),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(FULL).flat())
    };
    const fallback = p.variant === "fallback";
    const t0: Record<string, number> = { POSITION: positions(doc, four([SHIFT, 0, 0])) };
    const t1: Record<string, number> = { NORMAL: acc(doc, four(d1)) };
    if (fallback) {
      t0.NORMAL = acc(doc, zeros(4, 3));
      t1.POSITION = positions(doc, zeros(4, 3));
    }
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: litPlateMaterial(cell, "lit"), mode: 4, targets: [t0, t1] }],
      weights: [w0, w1]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh, translation: [-OFFX, 0, 0] }));
    cell.addMarker({
      id: "check", oracle: "reveal", expected: "green", samplePoints: STROKE_POINTS,
      box: cell.boxOf([cx, 0], [2 * H, 2 * H], 2)
    });
  },
  mutants: [
    mutant({
      id: "ignores-morph-targets", description: "Viewer ignores morph targets",
      effective: (p) => p.state !== "w00",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-position-deltas", description: "Viewer ignores POSITION morph deltas (the plate stays at its rest place)",
      effective: (p) => STATES[p.state as State][0] === 1,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.POSITION))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-normal-deltas", description: "Viewer ignores NORMAL morph deltas (the base normal is shaded)",
      effective: (p) => STATES[p.state as State][1] === 1,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.NORMAL))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "drops-partial-targets", description: "Viewer only reads morph targets that list every attribute of the primitive: partial targets are dropped",
      effective: (p) => p.variant === "partial" && p.state !== "w00",
      rewrite: (j, p) => p.variant === "partial" && j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (pr.targets = pr.targets?.filter((t: any) => Object.keys(t).length >= Object.keys(pr.attributes).filter((a) => a === "POSITION" || a === "NORMAL").length)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "drops-targets-without-position", description: "Viewer only applies morph targets that have a POSITION delta (a NORMAL-only target is ignored; reported for Babylon.js in issue #301)",
      effective: (p) => p.variant === "partial" && STATES[p.state as State][1] === 1,
      rewrite: (j, p) => p.variant === "partial" && j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (pr.targets = pr.targets?.map((t: any) => (t.POSITION === undefined ? {} : t))))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "fills-missing-deltas-with-base", description: "Viewer fills the attribute a target omits with the BASE attribute and uses it as a delta (three.js): a target without POSITION adds the base positions again",
      effective: (p) => p.variant === "partial" && STATES[p.state as State][1] === 1,
      rewrite: (j, p) => p.variant === "partial" && j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        for (const a of ["POSITION", "NORMAL"]) if (t[a] === undefined) t[a] = pr.attributes[a];
      })))
    }),
    mutant({
      id: "swaps-weights", description: "Viewer reads the two weights in the wrong order (target 0 gets w1 and target 1 gets w0)",
      effective: (p) => p.state === "w01" || p.state === "w10",
      rewrite: (j) => j.meshes.forEach((m: any) => m.weights && m.weights.reverse()) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "applies-every-target-fully", description: "Viewer ignores the weights and applies every target at weight 1",
      effective: (p) => p.state !== "w11",
      rewrite: (j) => j.meshes.forEach((m: any) => m.weights && (m.weights = m.weights.map(() => 1))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
