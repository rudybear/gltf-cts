/**
 * Animation_Sparse (animation.sparse): the animation sampler's input and / or output accessor is SPARSE.
 * Specification.adoc l.1531-1542 ("Sparse Accessor Usage"): substitution applies to ANY accessor, and an animation
 * sampler reads its accessors like every other consumer. Lockstep oracle (./common.ts): the X reference is sampled from
 * the same keys stored densely, so the check plate only keeps up when sparse substitution was applied.
 *
 * which=input|output|both   which sampler accessor is stored sparsely. The input (times 0, 1, 3) uses UNSIGNED_BYTE sparse
 *                           indices, the output UNSIGNED_SHORT ones, so a wrong index type shows on either.
 * base=present|absent       present: the base bufferView holds the elements outside the sparse set and a DECOY at every
 *                           replaced slot (times halved; output components rotated), so a viewer that ignores `sparse` reads
 *                           wrong keys. absent: no base bufferView, every non-zero element comes from the sparse values and
 *                           the zero elements (first key time, the zero tangent slots of a cubic spline) from the zero default.
 * path=translation|rotation, interpolation=LINEAR|CUBICSPLINE (the element layout of the cubic spline, three elements per key,
 *                           is substituted element by element), output=float32|snorm16 (rotation only: a normalized-integer
 *                           sparse values array, decoded with the accessor's `normalized`).
 */
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { buildPair, quatZX, segmentTimes, type SparseOpt, type OutType, type Track, type V3, type V4 } from "./common";
import { NOT_PLAYED, animMutant } from "./mutants";

const TIMES = [0, 1, 3];
const DURATION = 3;
const T_VALUES: V3[] = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
const T_TAN = { tanIn: [[0, 0, 0], [0.4, 0.2, 0], [0.2, 0.3, 0]], tanOut: [[0.1, 0.7, 0], [0.4, -0.6, 0], [0, 0, 0]] };
const R_LIN: V4[] = [quatZX(0, 0), quatZX(176, 40), quatZX(352, 0).map((x) => -x) as V4];
const R_CUB: V4[] = [quatZX(0, 0), quatZX(176, 40), quatZX(352, 0)];
const cap = (v: number[]) => v.map((x) => Math.max(-0.9, Math.min(0.9, x)));
const R_TAN = {
  tanIn: R_CUB.map((_, k) => cap(R_CUB[k].map((_x, i) => (k === 0 ? 0 : 0.8 * (R_CUB[k][i] - R_CUB[k - 1][i]))))),
  tanOut: R_CUB.map((_, k) => cap(R_CUB[k].map((_x, i) => (k === 2 ? 0 : 0.7 * (R_CUB[k + 1][i] - R_CUB[k][i])))))
};

const input = (p: Params) => p.which === "input" || p.which === "both";
const output = (p: Params) => p.which === "output" || p.which === "both";

function track(p: Params): Track {
  const interp = p.interpolation as Track["interp"];
  const cubic = interp === "CUBICSPLINE";
  const base = p.base as SparseOpt["base"];
  const sparseInput: SparseOpt | undefined = input(p) ? { base, indexType: "u8" } : undefined;
  const sparseOutput: SparseOpt | undefined = output(p) ? { base, indexType: "u16" } : undefined;
  const common = { interp, times: TIMES, out: p.output as OutType, ...(sparseInput ? { sparseInput } : {}), ...(sparseOutput ? { sparseOutput } : {}) };
  if (p.path === "translation") return { ...common, path: "translation", values: T_VALUES, ...(cubic ? T_TAN : {}) };
  return { ...common, path: "rotation", values: cubic ? R_CUB : R_LIN, ...(cubic ? R_TAN : {}) };
}

/** Sparse accessors the sampler channels of the CHECK node use (the X reference is dense). */
const sparseAccessors = (j: any, which: "input" | "output"): any[] => // eslint-disable-line @typescript-eslint/no-explicit-any
  (j.animations ?? []).flatMap((a: any) => a.samplers.map((s: any) => j.accessors[which === "input" ? s.input : s.output]).filter((acc: any) => acc.sparse)); // eslint-disable-line @typescript-eslint/no-explicit-any

export const animationSparse: FeatureModule = registerFeature({
  id: "animation.sparse",
  group: "Animation_Sparse",
  summary:
    "Sparse animation sampler accessors: input, output or both stored sparsely, with and without a base bufferView, translation / rotation, LINEAR / CUBICSPLINE, float and normalized-integer sparse values. Lockstep oracle against a dense reference.",
  axes: [
    { name: "which", values: ["input", "output", "both"] },
    { name: "base", values: ["present", "absent"] },
    { name: "path", values: ["translation", "rotation"] },
    { name: "interpolation", values: ["LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "snorm16"] }
  ],
  valid: (p) => {
    if (p.output === "snorm16" && p.path !== "rotation") return "normalized outputs are rotation (or weights) only";
    if (p.output === "snorm16" && !output(p)) return "the output type only matters when the output accessor is sparse";
    if (p.output === "snorm16" && p.interpolation !== "LINEAR") return "normalized sparse values are tested with LINEAR rotation";
    return true;
  },
  oracle: "occlude",
  sheet: false,
  covers: [
    "accessor.sparse", "accessor.sparse.count", "accessor.sparse.indices", "accessor.sparse.values",
    "accessor.sparse.indices.bufferView", "accessor.sparse.values.bufferView", "accessor.sparse.indices.componentType",
    "accessor.sparse.indices.componentType=5121", "accessor.sparse.indices.componentType=5123",
    "animation.sampler.input", "animation.sampler.output", "animation.channel.sampler", "animation.channel.target",
    "animation.channel.target.node", "animation.channel.target.path", "animation.channel.target.path=translation",
    "animation.channel.target.path=rotation", "animation.sampler.interpolation", "animation.sampler.interpolation=LINEAR",
    "animation.sampler.interpolation=CUBICSPLINE", "accessor.normalized",
    "behaviour.sparse-substitution", "behaviour.sparse-without-bufferview-zero-filled", "behaviour.sparse-any-accessor",
    "behaviour.sparse-animation-input", "behaviour.sparse-animation-output", "behaviour.sparse-normalized-values"
  ],
  coverWhere: {
    "accessor.sparse.indices.componentType=5121": { which: ["input", "both"] },
    "accessor.sparse.indices.componentType=5123": { which: ["output", "both"] },
    "animation.channel.target.path=translation": { path: ["translation"] },
    "animation.channel.target.path=rotation": { path: ["rotation"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "animation.sampler.interpolation=CUBICSPLINE": { interpolation: ["CUBICSPLINE"] },
    "accessor.normalized": { output: ["snorm16"] },
    "behaviour.sparse-without-bufferview-zero-filled": { base: ["absent"] },
    "behaviour.sparse-animation-input": { which: ["input", "both"] },
    "behaviour.sparse-animation-output": { which: ["output", "both"] },
    "behaviour.sparse-normalized-values": { output: ["snorm16"] }
  },
  times: () => segmentTimes(TIMES, DURATION),
  build(p, cell) {
    buildPair(cell, { chain: [{ name: "leaf", tracks: [track(p)] }], duration: DURATION, times: this.times!(p) });
  },
  mutants: [
    animMutant({
      id: "ignores-sparse",
      description: "Viewer ignores accessor.sparse on animation accessors: it reads only the base data (zeros without a bufferView, the decoys with one)",
      effective: () => true,
      rewrite: (j) => (["input", "output"] as const).forEach((w) => sparseAccessors(j, w).forEach((a) => delete a.sparse))
    }),
    animMutant({
      id: "ignores-sparse-on-input",
      description: "Viewer applies sparse substitution to the sampler output but not to the sampler input (key times)",
      effective: (p) => input(p),
      rewrite: (j) => sparseAccessors(j, "input").forEach((a) => delete a.sparse)
    }),
    animMutant({
      id: "ignores-sparse-on-output",
      description: "Viewer applies sparse substitution to the sampler input but not to the sampler output (key values)",
      effective: (p) => output(p),
      rewrite: (j) => sparseAccessors(j, "output").forEach((a) => delete a.sparse)
    }),
    animMutant({
      id: "ignores-sparse-base",
      description: "Viewer applies the sparse values onto zeros instead of the base bufferView data",
      effective: (p) => p.base === "present" && output(p),
      rewrite: (j) => (["input", "output"] as const).forEach((w) => sparseAccessors(j, w).forEach((a) => delete a.bufferView))
    }),
    animMutant({
      id: "sparse-indices-as-u16",
      description: "Viewer reads UNSIGNED_BYTE sparse indices as UNSIGNED_SHORT",
      effective: (p) => input(p),
      rewrite: (j) => sparseAccessors(j, "input").forEach((a) => (a.sparse.indices.componentType = 5123))
    }),
    animMutant({
      id: "sparse-indices-as-u32",
      description: "Viewer reads UNSIGNED_SHORT sparse indices as UNSIGNED_INT",
      effective: (p) => output(p),
      rewrite: (j) => sparseAccessors(j, "output").forEach((a) => (a.sparse.indices.componentType = 5125))
    }),
    animMutant({
      id: "sparse-normalized-not-decoded",
      description: "Viewer reads the sparse values of a normalized-integer accessor as raw integers",
      effective: (p) => p.output === "snorm16",
      rewrite: (j) => sparseAccessors(j, "output").forEach((a) => delete a.normalized)
    }),
    NOT_PLAYED()
  ]
});
