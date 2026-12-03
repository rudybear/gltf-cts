/**
 * Animation_Rotation (animation.rotation): every branch of the rotation interpolation maths, as lockstep pairs (./common.ts).
 * The X plate follows a dense LINEAR reference resampled from the spec evaluator, so the check plate has to move exactly as the
 * spec's slerp / CUBICSPLINE steps say. Related Sample-Assets issues: #317 (slerp branches), #316 (cubic spline).
 *
 * Spec (Specification.adoc): slerp l.3414-3445 (1 d = v_k . v_k+1, 2 negate d and v_k+1 when d < 0, 3 clamp d to [0,1],
 * 4 when 1 - d <= epsilon use lerp with the negated components of step 2 and renormalise, 5-6 acos / sin formula);
 * CUBICSPLINE l.3447-3503, rotation: "the quaternion is renormalized after interpolating its components" (l.3499), no
 * shortest-path negation anywhere in the cubic rule.
 *
 * case=dotZero         LINEAR. Keys 0, 180, 360 degrees about Z, stored as (0,0,0,1), (0,0,1,0), (0,0,0,-1): d = 0 EXACTLY on both
 *                      segments (l.3417: only d < 0 negates), so v_k+1 stays intact and the plate keeps turning the same way
 *                      (a viewer that negates at d = 0 goes back, one turn short, through -180 degrees).
 * case=antipodal       LINEAR. Keys A, -A, B (A tilted 25 degrees about X): d = -1 exactly; step 2 turns it into d = 1 and the
 *                      lerp of step 4 uses the NEGATED key (A -> A, no motion); without the negation slerp divides by sin(pi) = 0.
 * case=antipodalNear   LINEAR. Keys A, -A', B with A' = A turned a further 0.05 degrees: 1 - |d| = 1e-7 <= epsilon after the
 *                      negation. Step 4 lerps A -> A' (a hair of motion); lerping towards the STORED -A' passes through ~0 and
 *                      the renormalised result is an arbitrary rotation.
 * case=identical       LINEAR. Keys A, A (equal bits, with float32 components whose dot product is 1 + 1e-8: step 3's clamp),
 *                      A' (0.05 degrees on: step 4's lerp branch), B (a real move). acos(1 + eps) is NaN, and slerp at d = 1
 *                      is 0 / 0: the plate would vanish.
 * case=cubicNegDot     CUBICSPLINE. Keys Q0, -Q1, Q2 whose neighbouring dot products are -0.74 and -0.48 (outgoing and incoming
 *                      tangents differ). The Hermite of the COMPONENTS then runs the long way round (140 degrees at the middle
 *                      of segment 1, then back); a viewer that applies slerp's shortest-path negation to cubic keys (also
 *                      -a_k+1) takes the 80 degree short way. A viewer that skips the renormalisation shrinks the plate
 *                      (the raw component vector is only 0.35 long at its shortest).
 */
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { buildPair, quatZX, segmentTimes, type Track, type V4 } from "./common";
import { CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, NOT_PLAYED, animMutant, bake } from "./mutants";

const neg = (q: V4): V4 => [-q[0], -q[1], -q[2], -q[3]];
const f32q = (q: V4): V4 => q.map(Math.fround) as V4;
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** The first angle (degrees) whose float32 quaternion has a dot product with itself above 1 + 1e-9 (deterministic search). */
function overUnitKey(): V4 {
  for (let a = 30; a < 90; a += 0.25) {
    const q = f32q(quatZX(a, 25));
    if (dot(q, q) > 1 + 1e-9) return q;
  }
  throw new Error("no float32 quaternion with dot > 1 found");
}
const A_OVER = overUnitKey();
const A_ANG = 60;
const A = f32q(quatZX(A_ANG, 25));
const A_NEAR = f32q(quatZX(A_ANG + 0.05, 25));
const B = f32q(quatZX(150, 25));

interface Layout { times: number[]; values: V4[]; interp: "LINEAR" | "CUBICSPLINE" }
const LAYOUT: Record<string, Layout> = {
  dotZero: { times: [0, 1, 3], values: [[0, 0, 0, 1], [0, 0, 1, 0], [0, 0, 0, -1]], interp: "LINEAR" },
  antipodal: { times: [0, 1, 3], values: [A_OVER, neg(A_OVER), B], interp: "LINEAR" },
  antipodalNear: { times: [0, 1, 3], values: [A, neg(A_NEAR), B], interp: "LINEAR" },
  identical: { times: [0, 1, 2, 4], values: [A_OVER, A_OVER, f32q(quatZX(Math.atan2(A_OVER[2], A_OVER[3]) * 360 / Math.PI + 0.05, 25)), f32q(quatZX(150, 20))], interp: "LINEAR" },
  cubicNegDot: { times: [0, 1, 3], values: [f32q(quatZX(0, 0)), neg(f32q(quatZX(80, 30))), f32q(quatZX(200, 0))], interp: "CUBICSPLINE" }
};
const layout = (p: Params): Layout => LAYOUT[p.case as string];

/** Tangents: a fraction of the key difference, per component within +-0.9; in and out differ. */
function tangents(vals: V4[]) {
  const cap = (v: number[]) => v.map((x) => Math.max(-0.9, Math.min(0.9, x)));
  return {
    tanIn: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === 0 ? 0 : 0.8 * (vals[k][i] - vals[k - 1][i]))))),
    tanOut: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === vals.length - 1 ? 0 : 0.7 * (vals[k + 1][i] - vals[k][i])))))
  };
}

function track(p: Params): Track {
  const L = layout(p);
  return { path: "rotation", interp: L.interp, times: L.times, values: L.values, ...(L.interp === "CUBICSPLINE" ? tangents(L.values) : {}) };
}

const cubic = (p: Params) => p.case === "cubicNegDot";
const m = (id: string, description: string, effective: (p: Params) => boolean, o: Parameters<typeof bake>[1], skipReference = false) =>
  animMutant({ id, description, effective, rewrite: (j) => bake(j, o, skipReference) });


export const animationRotation: FeatureModule = registerFeature({
  id: "animation.rotation",
  group: "Animation_Rotation",
  summary:
    "Rotation interpolation branches: slerp with orthogonal keys (d = 0), antipodal keys (d = -1), near-identical keys (lerp fallback), identical keys (clamp of d > 1), and CUBICSPLINE with a negative dot product (long path, renormalised). Lockstep oracle against a dense LINEAR reference.",
  axes: [{ name: "case", values: ["dotZero", "antipodal", "antipodalNear", "identical", "cubicNegDot"] }],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=rotation", "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation",
    "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "behaviour.animation-interpolation-math", "behaviour.animation-rotation-slerp", "behaviour.animation-cubic-tangents",
    "behaviour.animation-slerp-dot-zero", "behaviour.animation-slerp-dot-clamp", "behaviour.animation-slerp-near-parallel-lerp",
    "behaviour.animation-slerp-negated-lerp", "behaviour.animation-cubic-rotation-long-path", "behaviour.animation-cubic-rotation-renormalised"
  ],
  coverWhere: {
    "animation.sampler.interpolation=LINEAR": { case: ["dotZero", "antipodal", "antipodalNear", "identical"] },
    "animation.sampler.interpolation=CUBICSPLINE": { case: ["cubicNegDot"] },
    "behaviour.animation-cubic-tangents": { case: ["cubicNegDot"] },
    "behaviour.animation-slerp-dot-zero": { case: ["dotZero"] },
    "behaviour.animation-slerp-dot-clamp": { case: ["identical"] },
    "behaviour.animation-slerp-near-parallel-lerp": { case: ["antipodalNear", "identical"] },
    "behaviour.animation-slerp-negated-lerp": { case: ["antipodal", "antipodalNear"] },
    "behaviour.animation-cubic-rotation-long-path": { case: ["cubicNegDot"] },
    "behaviour.animation-cubic-rotation-renormalised": { case: ["cubicNegDot"] }
  },
  times: (p) => {
    const L = layout(p as Params);
    // t = 0.5 of the first segment: where lerping towards the stored (not negated) antipodal key passes through ~0
    return segmentTimes(L.times, L.times[L.times.length - 1], p.case === "antipodal" || p.case === "antipodalNear" ? [0.3, 0.5, 0.75] : [0.3, 0.75]);
  },
  build(p, cell) {
    const L = layout(p);
    buildPair(cell, { chain: [{ name: "leaf", tracks: [track(p)] }], duration: L.times[L.times.length - 1], times: this.times!(p) });
  },
  mutants: [
    m("slerp-negates-at-zero", "Viewer negates v_k+1 when d <= 0 instead of d < 0: orthogonal keys turn the other way round", (p) => p.case === "dotZero", { rotation: "negateAtZero" }),
    m("slerp-no-shortest-path", "Viewer slerps without negating v_k+1 when d < 0", (p) => p.case === "antipodal" || p.case === "antipodalNear", { rotation: "noShortest" }),
    m("slerp-lerp-without-negation", "Viewer's near-parallel lerp uses v_k+1 as stored although step 2 negated it", (p) => p.case === "antipodal" || p.case === "antipodalNear", { rotation: "lerpNoNegate" }),
    m("slerp-no-clamp", "Viewer does not clamp d to [0,1] and its near-parallel test only covers d just below 1: acos(1 + eps) is NaN", (p) => p.case === "identical" || p.case === "antipodal", { rotation: "noClamp" }, true),
    m("slerp-no-lerp-fallback", "Viewer has no switch to lerp near d = 1: slerp at d = 1 is 0 / 0 (NaN)", (p) => p.case === "identical" || p.case === "antipodal", { rotation: "noLerpFallback" }, true),
    m("cubic-rotation-shortest-path", "Viewer applies slerp's shortest-path negation (v_k+1 and its in-tangent) to CUBICSPLINE rotation keys", cubic, { cubicRotation: "shortest" }),
    m("cubic-rotation-not-renormalised", "Viewer leaves the Hermite rotation unnormalised", cubic, { cubicRotation: "noNormalize" }),
    CUBIC_AS_LINEAR(cubic),
    CUBIC_ZERO_TANGENTS(cubic),
    CUBIC_UNSCALED(cubic),
    NOT_PLAYED()
  ]
});
