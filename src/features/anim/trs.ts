/**
 * Animation_Node (animation.trs): translation / rotation / scale channels with STEP / LINEAR / CUBICSPLINE, rotation
 * outputs in float and normalized 8/16-bit integers, one or several channels on a node, animated parent + child.
 * Lockstep oracle, see ./common.ts: the red X is driven by dense LINEAR float keys resampled from the intended
 * motion, the green check by the channel under test.
 *
 * Spec (Specification.adoc, "Animations"): sampler interpolation l.3150-3160, output accessor types l.3300-3320
 * (rotation: float32 / snorm8 / unorm8 / snorm16 / unorm16), CUBICSPLINE element layout in / value / out per key
 * l.3190-3230, applying data and clamping l.3322-3354, STEP l.3380, LINEAR l.3390, slerp with the shortest-path
 * flip and the epsilon fallback l.3407-3446, Hermite with tangents scaled by t_d and renormalised rotation l.3447-3477.
 *
 * Key times are 0, 1, 3 (non-uniform, so a tangent not scaled by t_d shows in the 2 s segment). path=rotation uses two
 * key sets: with signed components the third key is stored as -q (dot < 0 against the second key: the shortest path
 * must flip it) and the spans are > 150 degrees (slerp, nlerp and Euler lerp all differ); with unsigned components
 * (unorm outputs cannot hold negatives) all keys have non-negative components. Rotations are about Z with an X tilt
 * (<= 45 degrees: the plate stays front-facing and in front of the X).
 */
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import {
  buildPair, fr, quatZX, segmentTimes, type ChainNode, type OutType, type Track, type V3, type V4
} from "./common";
import {
  CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, FIRST_CHANNEL_ONLY, LINEAR_AS_STEP, NOT_PLAYED,
  ROT_EULER, ROT_NLERP, ROT_NO_SHORTEST, SNORM_AS_UNSIGNED, STEP_AS_LINEAR, animMutant, dropPath
} from "./mutants";

export const KEY_TIMES = [0, 1, 3];
const DURATION = 3;

const T_VALUES: V3[] = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
const T_TAN: { tanIn: V3[]; tanOut: V3[] } = {
  tanIn: [[0, 0, 0], [0.4, 0.2, 0], [0.2, 0.3, 0]],
  tanOut: [[0.1, 0.7, 0], [0.4, -0.6, 0], [0, 0, 0]]
};
const S_VALUES: V3[] = [[0.85, 1.1, 1], [1.3, 0.85, 1], [0.95, 1.2, 1]];
const S_TAN: { tanIn: V3[]; tanOut: V3[] } = {
  tanIn: [[0, 0, 0], [0.9, 0.2, 0], [0.9, -1.2, 0]],
  tanOut: [[0.9, -0.7, 0], [-0.5, 1.6, 0], [0, 0, 0]]
};
const R_SIGNED: V4[] = [quatZX(0, 0), quatZX(176, 40), quatZX(352, 0)];
const R_UNSIGNED: V4[] = [quatZX(0, 0), quatZX(170, 40), quatZX(60, 0)];
const negate = (q: V4): V4 => [-q[0], -q[1], -q[2], -q[3]];
/** Rotation tangents: a fraction of the key difference, every component kept within +-0.9 so snorm outputs can store them. */
const R_TAN = (vals: V4[]) => {
  const cap = (v: number[]) => v.map((x) => Math.max(-0.9, Math.min(0.9, x)));
  return {
    tanIn: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === 0 ? 0 : 0.8 * (vals[k][i] - vals[k - 1][i]))))),
    tanOut: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === vals.length - 1 ? 0 : 0.7 * (vals[k + 1][i] - vals[k][i])))))
  };
};

const isRot = (p: Params) => p.path === "rotation";
const unsigned = (p: Params) => p.output === "unorm8" || p.output === "unorm16";

/** The channel under test. */
function testTrack(p: Params): Track {
  const interp = p.interpolation as Track["interp"];
  const out = p.output as OutType;
  const cubic = interp === "CUBICSPLINE";
  const base = { interp, times: KEY_TIMES, out };
  if (p.path === "translation") return { ...base, path: "translation", values: T_VALUES, ...(cubic ? T_TAN : {}) };
  if (p.path === "scale") return { ...base, path: "scale", values: S_VALUES, ...(cubic ? S_TAN : {}) };
  const vals = unsigned(p) ? R_UNSIGNED : cubic ? R_SIGNED : [R_SIGNED[0], R_SIGNED[1], negate(R_SIGNED[2])];
  return { ...base, path: "rotation", values: vals, ...(cubic ? R_TAN(vals) : {}) };
}

/** Plain LINEAR float companions for the other paths (multiple channels on one node / child of an animated parent). */
function companion(path: string): Track {
  const base = { interp: "LINEAR" as const, times: KEY_TIMES };
  if (path === "translation") return { ...base, path: "translation", values: [[-0.06, 0, 0], [0.06, 0.05, 0], [0, -0.04, 0]] };
  if (path === "scale") return { ...base, path: "scale", values: [[1, 1, 1], [1.08, 1.08, 1], [0.95, 0.95, 1]] };
  return { ...base, path: "rotation", values: [quatZX(0, 0), quatZX(35, 0), quatZX(10, 0)] };
}
const OTHERS: Record<string, string[]> = { translation: ["rotation", "scale"], rotation: ["translation", "scale"], scale: ["translation", "rotation"] };

function chainOf(p: Params): ChainNode[] {
  const test = testTrack(p);
  if (p.nodes === "multi") return [{ name: "leaf", tracks: [...OTHERS[p.path as string].map(companion), test] }];
  if (p.nodes === "hierarchy") return [{ name: "parent", tracks: [test] }, { name: "leaf", tracks: [companion(p.path === "rotation" ? "translation" : "rotation")] }];
  return [{ name: "leaf", tracks: [test] }];
}

const isStep = (p: Params) => p.interpolation === "STEP";
const isLinear = (p: Params) => p.interpolation === "LINEAR";
const hasLinear = (p: Params) => isLinear(p) || p.nodes !== "single";
const isCubic = (p: Params) => p.interpolation === "CUBICSPLINE";
const linRot = (p: Params) => isRot(p) && isLinear(p);

export const animationTrs: FeatureModule = registerFeature({
  id: "animation.trs",
  group: "Animation_Node",
  summary:
    "Animated translation / rotation / scale: STEP, LINEAR, CUBICSPLINE; rotation outputs float and normalized 8/16-bit; one channel, several channels on a node, animated parent + child. Lockstep oracle: the check plate follows the test channel, the X plate a dense LINEAR reference of the same motion.",
  axes: [
    { name: "path", values: ["translation", "rotation", "scale"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "snorm8", "unorm8", "snorm16", "unorm16"] },
    { name: "nodes", values: ["single", "multi", "hierarchy"], describe: (v) => (v === "hierarchy" ? "parent+child" : String(v)) }
  ],
  valid: (p) => {
    if (p.output !== "float32" && p.path !== "rotation") return "only rotation outputs may be normalized integers";
    if (p.output !== "float32" && p.nodes !== "single") return "normalized outputs are tested on a single node";
    if (unsigned(p) && p.interpolation === "CUBICSPLINE") return "unsigned outputs cannot hold the negative tangents of a cubic spline";
    return true;
  },
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=rotation", "animation.channel.target.path=scale",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation",
    "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "accessor.normalized", "accessor.componentType=5120", "accessor.componentType=5122",
    "behaviour.animation-interpolation-math", "behaviour.animation-rotation-slerp", "behaviour.animation-cubic-tangents",
    "behaviour.animation-normalized-outputs", "behaviour.animation-multiple-channels", "behaviour.animation-hierarchy"
  ],
  coverWhere: {
    "animation.channel.target.path=translation": { path: ["translation"] },
    "animation.channel.target.path=rotation": { path: ["rotation"] },
    "animation.channel.target.path=scale": { path: ["scale"] },
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "animation.sampler.interpolation=CUBICSPLINE": { interpolation: ["CUBICSPLINE"] },
    "accessor.normalized": { output: ["snorm8", "unorm8", "snorm16", "unorm16"] },
    "accessor.componentType=5120": { output: ["snorm8"] },
    "accessor.componentType=5122": { output: ["snorm16"] },
    "behaviour.animation-rotation-slerp": { path: ["rotation"], interpolation: ["LINEAR"], output: ["float32", "snorm8", "snorm16"] },
    "behaviour.animation-cubic-tangents": { interpolation: ["CUBICSPLINE"] },
    "behaviour.animation-normalized-outputs": { output: ["snorm8", "unorm8", "snorm16", "unorm16"] },
    "behaviour.animation-multiple-channels": { nodes: ["multi"] },
    "behaviour.animation-hierarchy": { nodes: ["hierarchy"] }
  },
  times: () => segmentTimes(KEY_TIMES, DURATION),
  build(p, cell) {
    buildPair(cell, { chain: chainOf(p), duration: DURATION, times: this.times!(p) });
  },
  mutants: [
    STEP_AS_LINEAR(isStep),
    LINEAR_AS_STEP(hasLinear),
    CUBIC_AS_LINEAR(isCubic),
    CUBIC_ZERO_TANGENTS(isCubic),
    CUBIC_UNSCALED(isCubic),
    ROT_NLERP(linRot),
    ROT_EULER(linRot),
    ROT_NO_SHORTEST((p) => linRot(p) && !unsigned(p)),
    SNORM_AS_UNSIGNED((p) => p.output === "snorm8" || p.output === "snorm16"),
    FIRST_CHANNEL_ONLY((p) => p.nodes === "multi"),
    animMutant({
      id: "parent-channels-ignored",
      description: "Viewer applies channels only to leaf nodes: the animated parent keeps its rest pose",
      effective: (p) => p.nodes === "hierarchy",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !(j.nodes[c.target.node].children?.length)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    animMutant({
      id: "scale-channels-ignored",
      description: "Viewer ignores animation channels that target scale",
      effective: (p) => p.path === "scale" || p.nodes === "multi",
      rewrite: dropPath("scale")
    }),
    NOT_PLAYED()
  ]
});
void fr;
