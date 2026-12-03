/**
 * Mutants of the animation modules: JSON rewrites that make a document read the way a broken animation player reads it.
 * Two kinds:
 *   - direct: the bug IS a JSON difference (STEP read as LINEAR, normalized flag ignored, only the first channel kept,
 *     tangents ignored / unscaled, ...); output data is patched in the embedded buffer where needed;
 *   - baked: the bug is arithmetic in the player (nlerp or Euler lerp instead of slerp, no clamping, rebased time):
 *     every channel is resampled with the evaluator running that bug (src/oracle/animation.ts `AnimOptions`) and
 *     rewritten as dense LINEAR float keys, which any engine renders as the buggy player would have shown.
 * A real player's bug affects the reference channels too, so every rewrite is applied to all channels of all animations.
 */
import { dataUri } from "../../builder/bytes";
import { animationChannels, sampleChannel, type AnimOptions } from "../../oracle/animation";
import { b64decode, loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { mutant, type MutantSpec } from "../geom/common";
import type { Mutant, Params } from "../types";
import { encodeOut, type OutType } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
type J = any;

function outTypeOf(acc: J): OutType {
  if (!acc.normalized) return "float32";
  return ({ 5120: "snorm8", 5121: "unorm8", 5122: "snorm16", 5123: "unorm16" } as Record<number, OutType>)[acc.componentType] ?? "float32";
}

/** Mutable access to buffer 0 of an embedded glTF. */
export class Bin {
  private bytes: Uint8Array;
  constructor(readonly json: J) {
    this.bytes = b64decode(/^data:[^,]*,(.*)$/.exec(json.buffers[0].uri)![1]);
  }
  /** Overwrite an accessor's elements in place (tightly packed accessors only: animation data). */
  write(acc: number, flat: number[]): void {
    const a = this.json.accessors[acc];
    const v = this.json.bufferViews[a.bufferView];
    this.bytes.set(encodeOut(outTypeOf(a), flat).bytes, (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
  }
  /** Append float data as a new bufferView + accessor; returns the accessor index. */
  addAccessor(flat: number[], type: "SCALAR" | "VEC3" | "VEC4", dims: number, minmax = false): number {
    const enc = encodeOut("float32", flat);
    const off = Math.ceil(this.bytes.length / 4) * 4;
    const grown = new Uint8Array(off + enc.bytes.length);
    grown.set(this.bytes);
    grown.set(enc.bytes, off);
    this.bytes = grown;
    const bv = this.json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: enc.bytes.length }) - 1;
    const acc: Record<string, unknown> = { bufferView: bv, componentType: 5126, count: flat.length / dims, type };
    if (minmax) (acc.min = [Math.min(...flat)], (acc.max = [Math.max(...flat)]));
    return this.json.accessors.push(acc) - 1;
  }
  commit(): void {
    this.json.buffers[0] = { byteLength: this.bytes.length, uri: dataUri(this.bytes) };
  }
}

const forSamplers = (j: J, f: (s: J, anim: J) => void) => (j.animations ?? []).forEach((a: J) => (a.samplers ?? []).forEach((s: J) => f(s, a)));

export const stepAsLinear = (j: J): void => forSamplers(j, (s) => s.interpolation === "STEP" && (s.interpolation = "LINEAR"));
export const linearAsStep = (j: J): void => forSamplers(j, (s) => s.interpolation === "LINEAR" && (s.interpolation = "STEP"));
/** Samplers without an `interpolation` property (spec default: LINEAR) read as STEP. */
export const missingAsStep = (j: J): void => forSamplers(j, (s) => s.interpolation === undefined && (s.interpolation = "STEP"));
/** Only the first channel that uses each sampler is applied. */
export const firstChannelPerSampler = (j: J): void =>
  (j.animations ?? []).forEach((a: J) => {
    const seen = new Set<number>();
    a.channels = a.channels.filter((c: J) => !seen.has(c.sampler) && !!seen.add(c.sampler));
  });
export const noAnimations = (j: J): void => void delete j.animations;
/** Only the first channel that targets each node is applied (later channels of the same node are skipped). */
export const firstChannelOnly = (j: J): void =>
  (j.animations ?? []).forEach((a: J) => {
    const seen = new Set<number>();
    a.channels = a.channels.filter((c: J) => !seen.has(c.target.node) && !!seen.add(c.target.node));
  });
/** Signed normalized outputs read as unsigned (the sign is lost: negative components become large positives). */
export const snormAsUnsigned = (j: J): void => {
  const done = new Set<number>();
  forSamplers(j, (s) => {
    const a = j.accessors[s.output];
    if (done.has(s.output) || !a.normalized) return;
    done.add(s.output);
    if (a.componentType === 5120) a.componentType = 5121;
    else if (a.componentType === 5122) a.componentType = 5123;
  });
};
export const dropPath = (path: string) => (j: J): void => (j.animations ?? []).forEach((a: J) => (a.channels = a.channels.filter((c: J) => c.target.path !== path)));
/** Not decoding normalized integer outputs (raw integers used as floats). */
export const notNormalized = (j: J): void => forSamplers(j, (s) => delete j.accessors[s.output].normalized);
export const dropSingleKey = (j: J): void =>
  (j.animations ?? []).forEach((a: J) => (a.channels = a.channels.filter((c: J) => j.accessors[a.samplers[c.sampler].input].count > 1)));

/** Patch cubic samplers: keep value elements only (read as LINEAR), zero the tangents, or leave them unscaled by the key interval. */
export function patchCubic(j: J, how: "asLinear" | "zeroTangents" | "unscaled"): void {
  const bufs = loadBuffers(j);
  const bin = new Bin(j);
  const done = new Set<number>();
  forSamplers(j, (s) => {
    if (s.interpolation !== "CUBICSPLINE" || done.has(s.output)) return;
    done.add(s.output);
    const times = readAccessor(j, bufs, s.input).map((r) => r[0]);
    const rows = readAccessor(j, bufs, s.output);
    const K = times.length;
    const n = rows.length / (3 * K);
    const acc = j.accessors[s.output];
    const flat: number[] = [];
    for (let k = 0; k < K; k++) {
      const tdOut = k + 1 < K ? times[k + 1] - times[k] : 1; // out tangent of key k belongs to segment k
      const tdIn = k > 0 ? times[k] - times[k - 1] : 1; // in tangent of key k belongs to segment k-1
      const blocks = [0, 1, 2].map((w) => rows.slice((k * 3 + w) * n, (k * 3 + w + 1) * n));
      const scaled = (rs: number[][], f: number) => rs.map((r) => r.map((x) => x * f));
      if (how === "asLinear") flat.push(...blocks[1].flat());
      else if (how === "zeroTangents") flat.push(...blocks[0].flat().map(() => 0), ...blocks[1].flat(), ...blocks[2].flat().map(() => 0));
      else flat.push(...scaled(blocks[0], 1 / tdIn).flat(), ...blocks[1].flat(), ...scaled(blocks[2], 1 / tdOut).flat());
    }
    bin.write(s.output, flat);
    if (how === "asLinear") {
      acc.count = K * n;
      s.interpolation = "LINEAR";
    }
  });
  bin.commit();
}

/** Resample every channel with an evaluator running `o` and rewrite it as dense LINEAR float keys (`skipReference`: leave the X reference channels alone). */
export function bake(j: J, o: AnimOptions, skipReference = false): void {
  const bufs = loadBuffers(j);
  const read = (i: number) => readAccessor(j, bufs, i);
  const bin = new Bin(j);
  let end = 0;
  (j.animations ?? []).forEach((_: unknown, ai: number) => animationChannels(j, read, ai).forEach(({ data }) => (end = Math.max(end, data.times[data.times.length - 1]))));
  (j.animations ?? []).forEach((a: J, ai: number) => {
    const chans = animationChannels(j, read, ai);
    // animationChannels skips nothing in our documents, so indexes line up with a.channels
    chans.forEach(({ node, data }, ci) => {
      // skipReference: the bug is confined to the check side (the dense reference keys sit so close together that a missing near-parallel guard hides the X)
      if (skipReference && String(j.nodes[node].name ?? "").startsWith("x.")) return;
      const times = new Set<number>(data.times.map(Math.fround));
      for (let k = 0; k <= Math.floor(end * 60 + 1e-9); k++) times.add(Math.fround(k / 60));
      times.add(Math.fround(end));
      // STEP edges stay edges: a coincident key just before each one (as the references have), no grid point in between
      if (data.interp === "STEP")
        for (const e of data.times.slice(1).map(Math.fround)) {
          for (const g of [...times]) if (g !== e && Math.abs(g - e) < 2e-4) times.delete(g);
          times.add(Math.fround(e - 1e-4));
        }
      const ts = [...times].sort((x, y) => x - y).filter((t, i, arr) => i === 0 || t - arr[i - 1] > 2e-5);
      const dims = ({ translation: 3, rotation: 4, scale: 3, weights: 1 } as Record<string, number>)[data.path];
      const nd = j.nodes[node];
      const rest: number[] =
        data.path === "weights" ? nd.weights ?? j.meshes[nd.mesh]?.weights ?? new Array(data.n).fill(0)
          : nd[data.path] ?? (data.path === "rotation" ? [0, 0, 0, 1] : data.path === "scale" ? [1, 1, 1] : [0, 0, 0]);
      const flat: number[] = [];
      for (const t of ts) flat.push(...(sampleChannel(data, t, o) ?? rest));
      const type = data.path === "rotation" ? "VEC4" : data.path === "weights" ? "SCALAR" : "VEC3";
      const input = bin.addAccessor(ts, "SCALAR", 1, true);
      const output = bin.addAccessor(flat, type, dims);
      const sampler = a.samplers[a.channels[ci].sampler];
      sampler.input = input;
      sampler.output = output;
      sampler.interpolation = "LINEAR";
    });
  });
  bin.commit();
}

/** Effective-for predicates take the permutation params. */
export interface AnimMutantSpec extends Omit<MutantSpec, "rewrite" | "evalOptions"> {
  rewrite(j: J, p: Params): void;
}
export const animMutant = (s: AnimMutantSpec): Mutant => mutant(s);

/** The broken viewers shared by the modules, with the predicate saying when they are visible. */
export const STEP_AS_LINEAR = (effective: (p: Params) => boolean) =>
  animMutant({ id: "step-as-linear", description: "Viewer interpolates STEP samplers linearly", effective, rewrite: stepAsLinear });
export const LINEAR_AS_STEP = (effective: (p: Params) => boolean) =>
  animMutant({ id: "linear-as-step", description: "Viewer treats samplers with interpolation LINEAR as STEP", effective, rewrite: linearAsStep });
export const CUBIC_AS_LINEAR = (effective: (p: Params) => boolean) =>
  animMutant({ id: "cubic-as-linear", description: "Viewer reads CUBICSPLINE as LINEAR on the value elements, ignoring the tangents", effective, rewrite: (j) => patchCubic(j, "asLinear") });
export const CUBIC_ZERO_TANGENTS = (effective: (p: Params) => boolean) =>
  animMutant({ id: "cubic-tangents-zero", description: "Viewer evaluates the Hermite spline with zero tangents", effective, rewrite: (j) => patchCubic(j, "zeroTangents") });
export const CUBIC_UNSCALED = (effective: (p: Params) => boolean) =>
  animMutant({ id: "cubic-tangents-unscaled", description: "Viewer does not scale the tangents by the key interval t_d", effective, rewrite: (j) => patchCubic(j, "unscaled") });
export const ROT_NLERP = (effective: (p: Params) => boolean) =>
  animMutant({ id: "rotation-nlerp", description: "Viewer interpolates rotations with normalised lerp instead of slerp", effective, rewrite: (j) => bake(j, { rotation: "nlerp" }) });
export const ROT_EULER = (effective: (p: Params) => boolean) =>
  animMutant({ id: "rotation-euler-lerp", description: "Viewer interpolates rotations as lerp of XYZ Euler angles", effective, rewrite: (j) => bake(j, { rotation: "euler" }) });
export const ROT_NO_SHORTEST = (effective: (p: Params) => boolean) =>
  animMutant({ id: "rotation-no-shortest-path", description: "Viewer slerps without negating v_k+1 when the quaternion dot product is negative (long way round)", effective, rewrite: (j) => bake(j, { rotation: "noShortest" }) });
export const NOT_NORMALIZED = (effective: (p: Params) => boolean) =>
  animMutant({ id: "normalized-not-decoded", description: "Viewer reads normalized integer outputs as raw integers", effective, rewrite: notNormalized });
export const FIRST_CHANNEL_ONLY = (effective: (p: Params) => boolean) =>
  animMutant({ id: "first-channel-only", description: "Viewer applies only the first channel that targets a node", effective, rewrite: firstChannelOnly });
export const NOT_PLAYED = (effective: (p: Params) => boolean = () => true) =>
  animMutant({ id: "animation-not-played", description: "Viewer does not play the animation (rest pose)", effective, rewrite: noAnimations });
export const WEIGHTS_IGNORED = (effective: (p: Params) => boolean) =>
  animMutant({ id: "weights-channel-ignored", description: "Viewer ignores animation channels that target morph weights", effective, rewrite: dropPath("weights") });
export const NO_CLAMP = (effective: (p: Params) => boolean) =>
  animMutant({ id: "no-clamp-outside-keys", description: "Viewer leaves the property at its rest value outside a channel's key range instead of holding the end keys", effective, rewrite: (j) => bake(j, { clamp: "rest" }) });
export const REBASE_TIME = (effective: (p: Params) => boolean) =>
  animMutant({ id: "rebase-first-key-to-zero", description: "Viewer shifts every channel so its first key sits at time 0", effective, rewrite: (j) => bake(j, { rebaseTime: true }) });
export const SINGLE_KEY_IGNORED = (effective: (p: Params) => boolean) =>
  animMutant({ id: "single-key-ignored", description: "Viewer drops samplers that have only one keyframe", effective, rewrite: dropSingleKey });
export const SNORM_AS_UNSIGNED = (effective: (p: Params) => boolean) =>
  animMutant({ id: "snorm-read-as-unsigned", description: "Viewer reads signed normalized integer outputs as unsigned (the sign is lost)", effective, rewrite: snormAsUnsigned });
export const MISSING_AS_STEP = (effective: (p: Params) => boolean) =>
  animMutant({ id: "missing-interpolation-as-step", description: "Viewer treats a sampler without `interpolation` as STEP instead of LINEAR", effective, rewrite: missingAsStep });
export const FIRST_CHANNEL_PER_SAMPLER = (effective: (p: Params) => boolean) =>
  animMutant({ id: "first-channel-per-sampler-only", description: "Viewer applies only the first channel that refers to each sampler (a shared sampler drives one target)", effective, rewrite: firstChannelPerSampler });
