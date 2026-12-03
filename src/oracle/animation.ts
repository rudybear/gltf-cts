/**
 * CPU animation sampler (browser-safe): the value of every animated node property at time t, following
 * the glTF 2.0 spec section "Animations" (Specification.adoc: "Applying Animation Data" l.3322-3354,
 * "Computing Interpolated Values" l.3358-3480):
 *   - t before the first / after the last key of a channel's sampler: the first / last key's value;
 *   - t equal to a key time: that key's value; otherwise STEP / LINEAR / CUBICSPLINE between the two keys;
 *   - LINEAR on rotation is slerp (shortest path: negate v_k+1 when the dot is negative), CUBICSPLINE is
 *     Hermite in the keys' time interval (tangents are scaled by t_d) with a renormalised rotation result;
 *   - normalized integer outputs decode to floats (readAccessor does that), no other scaling;
 *   - every animation is evaluated against the same absolute time t (all animations "playing").
 * `AnimOptions` models broken viewers (nlerp, Euler lerp, no clamping, ...) for the mutants.
 */
import { identity, mul, rotation, scaling, translation, type Mat4 } from "./mat4";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Interp = "STEP" | "LINEAR" | "CUBICSPLINE";
export type AnimPath = "translation" | "rotation" | "scale" | "weights";

/**
 * Slerp bugs, one per branch of the spec's steps (l.3430-3445):
 * negateAtZero (negates when d <= 0, so orthogonal keys take the other way round), noClamp (d unclamped, the near-parallel
 * guard only covers d just below 1: d >= 1 reaches acos / 0 over 0), noLerpFallback (no near-parallel switch to lerp),
 * lerpNoNegate (the near-parallel lerp uses v_k+1 as stored although step 2 negated it).
 */
export type SlerpBug = "negateAtZero" | "noClamp" | "noLerpFallback" | "lerpNoNegate";

export interface AnimOptions {
  /** Animations that play (default: all). */
  animations?: number[];
  /** Rotation LINEAR interpolation: spec slerp, normalised lerp, lerp of XYZ Euler angles, or slerp without the shortest-path flip. */
  rotation?: "slerp" | "nlerp" | "euler" | "noShortest" | SlerpBug;
  /**
   * CUBICSPLINE rotation (l.3499: components interpolated, result renormalised, NO shortest-path negation):
   * "shortest" negates v_k+1 and its in-tangent when the dot product of the keys is negative (a slerp habit),
   * "noNormalize" leaves the Hermite result unnormalised.
   */
  cubicRotation?: "spec" | "shortest" | "noNormalize";
  /** Time outside [first, last] key: spec = hold the end value; "rest" = the property is left at its rest value. */
  clamp?: "spec" | "rest";
  /** Viewer rebases every channel so its first key sits at time 0 (samples at t + t_first). */
  rebaseTime?: boolean;
}

export interface NodeAnim {
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  weights?: number[];
}

const DIMS: Record<AnimPath, number> = { translation: 3, rotation: 4, scale: 3, weights: 1 };

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
const norm4 = (q: number[]) => {
  const l = Math.hypot(...q) || 1;
  return q.map((x) => x / l);
};

/** Quaternion (x, y, z, w) to XYZ Euler angles (three.js convention, intrinsic XYZ). */
export function quatToEuler([x, y, z, w]: number[]): number[] {
  const m = rotation([x, y, z, w]); // column-major
  const m11 = m[0], m12 = m[4], m13 = m[8], m22 = m[5], m23 = m[9], m32 = m[6], m33 = m[10];
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-m23, m33), ey, Math.atan2(-m12, m11)];
  return [Math.atan2(m32, m22), ey, 0];
}
export function eulerToQuat([a, b, c]: number[]): number[] {
  const [c1, c2, c3] = [Math.cos(a / 2), Math.cos(b / 2), Math.cos(c / 2)];
  const [s1, s2, s3] = [Math.sin(a / 2), Math.sin(b / 2), Math.sin(c / 2)];
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}

/** Spec slerp (l.3412-3446) with the shortest-path flip, the [0,1] clamp and the near-parallel lerp fallback. */
export function slerp(v0: number[], v1: number[], t: number, mode: NonNullable<AnimOptions["rotation"]> = "slerp"): number[] {
  if (mode === "euler") {
    const e0 = quatToEuler(v0);
    const e1 = quatToEuler(v1);
    return eulerToQuat(e0.map((x, i) => x + (e1[i] - x) * t));
  }
  let d = dot(v0, v1);
  let b = v1;
  if (mode !== "noShortest" && (mode === "negateAtZero" ? d <= 0 : d < 0)) {
    d = -d;
    b = v1.map((x) => -x);
  }
  if (mode === "nlerp") return norm4(v0.map((x, i) => (1 - t) * x + t * b[i]));
  if (mode !== "noClamp") d = Math.max(-1, Math.min(1, d));
  const guard = mode === "noLerpFallback" ? false : mode === "noClamp" ? d < 1 && 1 - d <= 1e-6 : 1 - d <= 1e-6;
  if (guard) {
    const c = mode === "lerpNoNegate" ? v1 : b;
    return norm4(v0.map((x, i) => (1 - t) * x + t * c[i]));
  }
  const a = Math.acos(d);
  const s = Math.sin(a);
  return v0.map((x, i) => (Math.sin(a * (1 - t)) / s) * x + (Math.sin(a * t) / s) * b[i]);
}

export interface ChannelData {
  times: number[];
  /** Output accessor elements in order (decoded floats), one number[] per element. */
  rows: number[][];
  interp: Interp;
  path: AnimPath;
  /** Array length of the animated property (morph target count for weights, else 1). */
  n: number;
  /** A channel on a single element of the weights array ("/nodes/N/weights/2"): the sampled value is that one weight, `n` is 1. */
  element?: number;
}

/**
 * Value of one channel at time t, or undefined when the property keeps its rest value (only with clamp "rest").
 * Returns a flat number[] of n * dims entries (weights: n entries).
 */
export function sampleChannel(ch: ChannelData, tIn: number, o: AnimOptions = {}): number[] | undefined {
  const { times, rows, interp, path, n } = ch;
  const K = times.length;
  const dims = DIMS[path];
  const per = interp === "CUBICSPLINE" ? 3 : 1;
  const get = (k: number, which: 0 | 1 | 2): number[] => {
    const out: number[] = [];
    // non-cubic: the only element of a key is its value
    for (let j = 0; j < n; j++) out.push(...(rows[(k * per + (per === 3 ? which : 0)) * n + j] ?? new Array(dims).fill(0)));
    return out;
  };
  const val = (k: number) => get(k, 1);
  const t = o.rebaseTime ? tIn + times[0] : tIn;
  if (t < times[0] || t > times[K - 1]) {
    if (o.clamp === "rest") return undefined;
    return val(t < times[0] ? 0 : K - 1);
  }
  let k = 0;
  while (k + 1 < K && times[k + 1] <= t) k++;
  if (k === K - 1 || t === times[k]) return val(k);
  const td = times[k + 1] - times[k];
  const u = (t - times[k]) / td;
  const v0 = val(k);
  const v1 = val(k + 1);
  if (interp === "STEP") return v0;
  const perElement = (f: (a: number[], b: number[], j: number) => number[]): number[] => {
    const out: number[] = [];
    for (let j = 0; j < n; j++) out.push(...f(v0.slice(j * dims, (j + 1) * dims), v1.slice(j * dims, (j + 1) * dims), j));
    return out;
  };
  if (interp === "LINEAR") {
    if (path === "rotation") return perElement((a, b) => slerp(a, b, u, o.rotation));
    return v0.map((x, i) => (1 - u) * x + u * v1[i]);
  }
  const b0 = get(k, 2); // outgoing tangent of key k
  let a1 = get(k + 1, 0); // incoming tangent of key k+1
  let v1c = v1;
  if (path === "rotation" && o.cubicRotation === "shortest" && dot(v0, v1) < 0) {
    v1c = v1.map((x) => -x);
    a1 = a1.map((x) => -x);
  }
  const [h00, h10, h01, h11] = [2 * u ** 3 - 3 * u ** 2 + 1, u ** 3 - 2 * u ** 2 + u, -2 * u ** 3 + 3 * u ** 2, u ** 3 - u ** 2];
  const r = v0.map((x, i) => h00 * x + h10 * b0[i] * td + h01 * v1c[i] + h11 * a1[i] * td);
  if (path === "rotation" && o.cubicRotation !== "noNormalize") return perElement((_a, _b, j) => norm4(r.slice(j * 4, j * 4 + 4)));
  return r;
}

/** Decoded output / input readers of the evaluator (accessor index -> elements). */
export type ReadAccessor = (index: number) => number[][];

/** Node property targeted by a KHR_animation_pointer channel ("/nodes/3/translation" -> node 3, path translation), if it is one. */
export function nodePointer(target: any): { node: number; path: AnimPath; element?: number } | undefined {
  if (target?.path !== "pointer") return undefined;
  const m = /^\/nodes\/(\d+)\/(translation|rotation|scale|weights(?:\/\d+)?)$/.exec(target.extensions?.KHR_animation_pointer?.pointer ?? "");
  if (!m) return undefined;
  const [path, element] = m[2].split("/");
  return { node: Number(m[1]), path: path as AnimPath, ...(element !== undefined ? { element: Number(element) } : {}) };
}

/** Merge one sampled channel value into a node's animated state (a weights element writes one slot of the array, sized by the mesh's targets). */
export function applySample(state: NodeAnim, data: ChannelData, v: number[], targets: number): void {
  if (data.element !== undefined) {
    const w = state.weights ?? new Array(targets).fill(0);
    w[data.element] = v[0];
    state.weights = w;
  } else state[data.path] = v;
}

/**
 * Channels of one animation as sampler data, in channel order (skipping channels without a node or with a bad sampler).
 * KHR_animation_pointer channels that address a node's translation / rotation / scale / weights count as node channels
 * (the same property, the pointer is only another spelling of the target).
 */
export function animationChannels(json: any, read: ReadAccessor, animation: number): { node: number; data: ChannelData }[] {
  const a = json.animations?.[animation];
  const out: { node: number; data: ChannelData }[] = [];
  for (const ch of a?.channels ?? []) {
    const ptr = nodePointer(ch.target);
    const node = ptr ? ptr.node : ch.target?.node;
    const s = a.samplers?.[ch.sampler];
    const path = (ptr ? ptr.path : ch.target?.path) as AnimPath;
    if (node === undefined || !s || !(path in DIMS)) continue;
    const mesh = json.nodes?.[node]?.mesh;
    const n = path === "weights" && ptr?.element === undefined ? (json.meshes?.[mesh]?.primitives?.[0]?.targets?.length ?? 0) : 1;
    out.push({ node, data: { times: read(s.input).map((r) => r[0]), rows: read(s.output), interp: s.interpolation ?? "LINEAR", path, n, ...(ptr?.element !== undefined ? { element: ptr.element } : {}) } });
  }
  return out;
}

/**
 * KHR_animation_pointer channels that are NOT node TRS / weights (material, texture transform, visibility ...): the pointer
 * and a ChannelData of `n` float components (sampled with sampleChannel like morph weights: path "weights", n = component
 * count of the output accessor; bool / int outputs decode to numbers). Spec: pointer README l.64-102.
 */
export function pointerChannels(json: any, read: ReadAccessor, animation: number): { pointer: string; data: ChannelData }[] {
  const a = json.animations?.[animation];
  const out: { pointer: string; data: ChannelData }[] = [];
  for (const ch of a?.channels ?? []) {
    if (ch.target?.path !== "pointer" || nodePointer(ch.target)) continue;
    const pointer = ch.target.extensions?.KHR_animation_pointer?.pointer;
    const s = a.samplers?.[ch.sampler];
    if (typeof pointer !== "string" || !s) continue;
    const rows = read(s.output);
    const comps = rows[0]?.length ?? 1;
    out.push({
      pointer,
      data: { times: read(s.input).map((r) => r[0]), rows: rows.flatMap((r) => r.map((x) => [x])), interp: s.interpolation ?? "LINEAR", path: "weights", n: comps }
    });
  }
  return out;
}

/** Every animated node property at time t (later animations / channels overwrite earlier ones on the same target). */
export function animatedState(json: any, read: ReadAccessor, t: number, o: AnimOptions = {}): Map<number, NodeAnim> {
  const state = new Map<number, NodeAnim>();
  (json.animations ?? []).forEach((_: unknown, ai: number) => {
    if (o.animations && !o.animations.includes(ai)) return;
    for (const { node, data } of animationChannels(json, read, ai)) {
      const v = sampleChannel(data, t, o);
      if (!v) continue;
      const s = state.get(node) ?? {};
      applySample(s, data, v, json.meshes?.[json.nodes?.[node]?.mesh]?.primitives?.[0]?.targets?.length ?? 0);
      state.set(node, s);
    }
  });
  return state;
}

/** Local matrix of a node with animated overrides (T * R * S, or its matrix). */
export function localWith(node: any, anim?: NodeAnim): Mat4 {
  if (node.matrix) {
    // KHR_animation_pointer: /nodes/N/translation is always defined, even with `matrix` (ObjectModel.adoc): it replaces the matrix's translation column
    const m: Mat4 = [...node.matrix];
    if (anim?.translation) [m[12], m[13], m[14]] = anim.translation;
    return m;
  }
  return mul(
    translation(anim?.translation ?? node.translation ?? [0, 0, 0]),
    mul(rotation(anim?.rotation ?? node.rotation ?? [0, 0, 0, 1]), scaling(anim?.scale ?? node.scale ?? [1, 1, 1]))
  );
}

/** World matrix of a node (relative to its root: the cell's own offset is not part of it) at time t. */
export function nodeWorldAt(json: any, read: ReadAccessor, node: number, t: number, o: AnimOptions = {}): Mat4 {
  const state = animatedState(json, read, t, o);
  const parent = new Map<number, number>();
  (json.nodes ?? []).forEach((n: any, i: number) => (n.children ?? []).forEach((c: number) => parent.set(c, i)));
  const chain: number[] = [];
  for (let i: number | undefined = node; i !== undefined; i = parent.get(i)) chain.unshift(i);
  return chain.reduce((m, i) => mul(m, localWith(json.nodes[i], state.get(i))), identity());
}

/** Rotation part of a rotation + translation matrix as a unit quaternion (x, y, z, w). */
export function matrixToQuat(m: Mat4): number[] {
  const [m11, m21, m31, m12, m22, m32, m13, m23, m33] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const tr = m11 + m22 + m33;
  let q: number[];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m32 - m23) / s, (m13 - m31) / s, (m21 - m12) / s, 0.25 * s];
  } else if (m11 > m22 && m11 > m33) {
    const s = Math.sqrt(1 + m11 - m22 - m33) * 2;
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = Math.sqrt(1 + m22 - m11 - m33) * 2;
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = Math.sqrt(1 + m33 - m11 - m22) * 2;
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  return norm4(q);
}

/** Longest animation, in seconds: the max element of every used sampler's input accessor (spec: "Applying Animation Data"). */
export function animationDuration(json: any, read: ReadAccessor): number {
  let d = 0;
  (json.animations ?? []).forEach((_: unknown, ai: number) => {
    for (const { data } of animationChannels(json, read, ai)) d = Math.max(d, data.times[data.times.length - 1] ?? 0);
  });
  return d;
}
