/**
 * Shared machinery of the animation modules: the "lockstep" oracle.
 *
 * Animation must be judgeable in any viewer at any moment (looping or not, any speed, any start time), so no test
 * relies on "at t = 1 s the check covers the X". Instead a test is a pair of plates animated along the same world
 * space path in the SAME animation:
 *   - the red X plate ("x.anim") is driven by a trivially correct REFERENCE: dense LINEAR float keys (30 per second,
 *     plus the key times of the test channels, plus near-coincident key pairs t - 1e-4 / t at every STEP edge),
 *     resampled from the intended motion with the CPU evaluator (src/oracle/animation.ts);
 *   - the green check plate ("check.anim") is driven by the TEST channels (the feature under test) and is larger
 *     than the X by MARGIN on every side, which hides the small resampling error of the reference.
 * A correct viewer keeps the check over the X at every instant. A wrong interpolation / decoding / clamping makes the
 * plates diverge and the red X shows. A viewer that does not animate at all shows red too: the check node's REST
 * transform is displaced from where the X rests (the X rests at its t = 0 pose).
 *
 * Error bound of the reference: LINEAR resampling at step h of a motion with second derivative bounded by M deviates
 * at most M h^2 / 8 (h = 1/30 s: 1.4e-4 per unit of M); at key times of the test channels the reference is exact, so a
 * kink costs nothing. For the motions below (|M| <= ~6 plate units/s^2, rotation 4 rad/s^2 on a 0.2 lever arm) the
 * deviation stays under 1.2e-3, a tenth of MARGIN (0.02, scaled by the node scale >= 0.8: 0.016). tests/animation.test.ts
 * measures the real deviation on a 1/240 s grid and fails above MARGIN / 4.
 */
import { dataUri, f32 } from "../../builder/bytes";
import { CT, type Doc } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { animatedState, animationChannels, applySample, nodeWorldAt, sampleChannel, type AnimPath, type ChannelData, type Interp, type NodeAnim } from "../../oracle/animation";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { transformPoint, type Mat4 } from "../../oracle/mat4";
import type { SamplePoint, TimedFrame } from "../../oracle/types";
import { atlasMaterial, ATLAS_TL, CHECK_LAYER, CHECK_TL, SAMPLES_128, X_LAYER, X_TL } from "../geom/common";
import { LAYER_DZ } from "../../cell/cell";

export type { AnimPath, Interp };
export type V3 = [number, number, number];
export type V4 = [number, number, number, number];

/** Output accessor encodings (spec: rotation and weights outputs may be float or snorm/unorm 8/16 bit). */
export type OutType = "float32" | "snorm8" | "unorm8" | "snorm16" | "unorm16";
export const OUT_TYPES: OutType[] = ["float32", "snorm8", "unorm8", "snorm16", "unorm16"];

export const PLATE_X: [number, number] = [0.36, 0.2];
export const MARGIN = 0.015;
export const PLATE_C: [number, number] = [PLATE_X[0] + 2 * MARGIN, PLATE_X[1] + 2 * MARGIN];
/** Reference sampling rate and the offset of the near-coincident key pair at a STEP edge. */
export const REF_HZ = 30;
export const STEP_EPS = 1e-4;
/**
 * Plates sit well in front of the backplate (z 0): a rotation with an X tilt moves a plate's edges by up to
 * +-0.07 in z around its pivot, which must not dip behind the backplate. The check stays one layer above the X.
 */
export const ANIM_Z = 0.15;
export const X_Z = ANIM_Z + X_LAYER * LAYER_DZ;
export const CHECK_ANIM_Z = ANIM_Z + CHECK_LAYER * LAYER_DZ;

export const DIMS: Record<AnimPath, number> = { translation: 3, rotation: 4, scale: 3, weights: 1 };
const ACC_TYPE: Record<AnimPath, string> = { translation: "VEC3", rotation: "VEC4", scale: "VEC3", weights: "SCALAR" };

const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
export const R90 = qz(90);

/** Store an accessor sparsely (Specification.adoc l.1531-1542). `base`: elements outside the sparse set come from a bufferView ("present", decoys at the replaced slots) or are all zeros ("absent": no bufferView). */
export interface SparseOpt {
  base: "present" | "absent";
  indexType: "u8" | "u16" | "u32";
}

/** Keys of one channel. `values[k]` is the flat value vector (n * dims numbers, n = morph target count for weights). */
export interface Track {
  path: AnimPath;
  interp: Interp;
  times: number[];
  values: number[][];
  /** CUBICSPLINE only: incoming / outgoing tangents per key (same shape as values; first in / last out are written as zeros). */
  tanIn?: number[][];
  tanOut?: number[][];
  out?: OutType;
  /** CUBICSPLINE only: write this value (instead of zeros) into every component of the unused first in-tangent and last out-tangent (the spec says they SHOULD be zero but are not used). */
  unusedEndTangents?: number;
  /** Leave `interpolation` out (spec default LINEAR). */
  omitInterp?: boolean;
  /** Reuse this input accessor instead of creating one (samplers sharing an input). */
  input?: number;
  /** Store the input / output accessor sparsely (accessor.sparse). */
  sparseInput?: SparseOpt;
  sparseOutput?: SparseOpt;
  /** Target the node property with a KHR_animation_pointer channel ("/nodes/N/<path>") instead of target.node + target.path. */
  pointer?: boolean;
  /** With `pointer`: the pointer string for the node carrying the track (default "/nodes/N/<path>"). */
  pointerTo?: (node: number) => string;
}

export interface Rest {
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

export const fr = (t: number): number => Math.fround(t);

export function encodeOut(out: OutType, v: number[]): { bytes: Uint8Array; componentType: number; normalized: boolean } {
  const q = (lo: number, hi: number, k: number) => v.map((x) => Math.max(lo, Math.min(hi, Math.round(x * k))));
  switch (out) {
    case "snorm8": return { bytes: Uint8Array.from(q(-127, 127, 127).map((x) => x & 255)), componentType: CT.i8, normalized: true };
    case "unorm8": return { bytes: Uint8Array.from(q(0, 255, 255)), componentType: CT.u8, normalized: true };
    case "snorm16": return { bytes: new Uint8Array(Int16Array.from(q(-32767, 32767, 32767)).buffer), componentType: CT.i16, normalized: true };
    case "unorm16": return { bytes: new Uint8Array(Uint16Array.from(q(0, 65535, 65535)).buffer), componentType: CT.u16, normalized: true };
    default: return { bytes: f32(v), componentType: CT.f32, normalized: false };
  }
}

const ICT = { u8: CT.u8, u16: CT.u16, u32: CT.u32 } as const;
const idxBytes = (t: SparseOpt["indexType"], ids: number[]): Uint8Array =>
  t === "u8" ? Uint8Array.from(ids) : t === "u16" ? new Uint8Array(Uint16Array.from(ids).buffer) : new Uint8Array(Uint32Array.from(ids).buffer);

/**
 * Elements to replace by sparse substitution: "absent" base: every element that is not all zeros; "present": the odd ones and
 * the last (the others come from the base). The base keeps a DECOY at every replaced slot, so a viewer that ignores `sparse`
 * reads wrong data; `decoy` maps an element to a different, equally valid one.
 */
export function sparseAccessorFields(
  doc: Doc, elems: number[][], out: OutType, opt: SparseOpt, decoy: (e: number[]) => number[]
): { fields: Record<string, unknown>; sparseIds: number[] } {
  const ids = elems.map((_, i) => i).filter((i) => (opt.base === "absent" ? elems[i].some((x) => x !== 0) : i % 2 === 1 || i === elems.length - 1));
  const sv = encodeOut(out, ids.flatMap((i) => elems[i]));
  const iv = doc.addView(idxBytes(opt.indexType, ids));
  const vv = doc.addView(sv.bytes);
  const fields: Record<string, unknown> = {
    sparse: { count: ids.length, indices: { bufferView: iv, componentType: ICT[opt.indexType] }, values: { bufferView: vv } }
  };
  if (opt.base === "present") {
    const base = encodeOut(out, elems.flatMap((e, i) => (ids.includes(i) ? decoy(e) : e)));
    fields.bufferView = doc.addView(base.bytes);
  }
  return { fields, sparseIds: ids };
}

const inputCache = new WeakMap<Doc, Map<string, number>>();
/** Float32 SCALAR input accessor with min / max (cached per document so tracks can share it by passing equal times). */
export function addInput(doc: Doc, times: number[], sparse?: SparseOpt): number {
  const key = times.join(",") + (sparse ? `|sparse:${sparse.base}:${sparse.indexType}` : "");
  const cache = inputCache.get(doc) ?? new Map<string, number>();
  inputCache.set(doc, cache);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const mm = { min: [Math.min(...times)], max: [Math.max(...times)] };
  const acc = sparse
    ? doc.addAccessor({ componentType: CT.f32, count: times.length, type: "SCALAR", ...mm, ...sparseAccessorFields(doc, times.map((x) => [x]), "float32", sparse, ([x]) => [x * 0.5]).fields })
    : doc.addAccessor({ bufferView: doc.addView(f32(times)), componentType: CT.f32, count: times.length, type: "SCALAR", ...mm });
  cache.set(key, acc);
  return acc;
}

/** The animation object at `index` (created on first use). One animation per asset unless a module asks for more. */
export function getAnimation(doc: Doc, index = 0): { channels: any[]; samplers: any[]; name?: string } { // eslint-disable-line @typescript-eslint/no-explicit-any
  while ((doc.json.animations?.length ?? 0) <= index) doc.push("animations", { name: `animation${doc.json.animations?.length ?? 0}`, samplers: [], channels: [] });
  return doc.json.animations[index];
}

/** Sampler (input + output accessors) for a track; returns the sampler index within the animation. */
export function addSampler(doc: Doc, anim: ReturnType<typeof getAnimation>, t: Track): number {
  const cubic = t.interp === "CUBICSPLINE";
  const flat: number[] = [];
  t.times.forEach((_, k) => {
    const junk = t.values[k].map(() => t.unusedEndTangents ?? 0);
    if (cubic) flat.push(...(k === 0 ? junk : t.tanIn![k]), ...t.values[k], ...(k === t.times.length - 1 ? junk : t.tanOut![k]));
    else flat.push(...t.values[k]);
  });
  const enc = encodeOut(t.out ?? "float32", flat);
  const dims = DIMS[t.path];
  const common = { componentType: enc.componentType, ...(enc.normalized ? { normalized: true } : {}), count: flat.length / dims, type: ACC_TYPE[t.path] };
  const output = doc.addAccessor(
    t.sparseOutput
      ? {
        ...common,
        ...sparseAccessorFields(doc, Array.from({ length: flat.length / dims }, (_, i) => flat.slice(i * dims, (i + 1) * dims)), t.out ?? "float32", t.sparseOutput, (e) => e.map((_, i) => e[(i + 1) % e.length])).fields
      }
      : { bufferView: doc.addView(enc.bytes), ...common }
  );
  const sampler: Record<string, unknown> = { input: t.input ?? addInput(doc, t.times, t.sparseInput), output };
  if (!t.omitInterp) sampler.interpolation = t.interp;
  anim.samplers.push(sampler);
  return anim.samplers.length - 1;
}
export function addChannel(anim: ReturnType<typeof getAnimation>, sampler: number, node: number, path: AnimPath): void {
  anim.channels.push({ sampler, target: { node, path } });
}
/** KHR_animation_pointer channel (spec README l.110: target.path "pointer", no node, the JSON pointer in the extension). */
export function addPointerChannel(anim: ReturnType<typeof getAnimation>, sampler: number, pointer: string): void {
  anim.channels.push({ sampler, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer } } } });
}
export function addTrack(doc: Doc, anim: ReturnType<typeof getAnimation>, node: number, t: Track): number {
  const s = addSampler(doc, anim, t);
  if (t.pointer) addPointerChannel(anim, s, t.pointerTo ? t.pointerTo(node) : `/nodes/${node}/${t.path}`);
  else addChannel(anim, s, node, t.path);
  return s;
}

/** A glTF JSON clone with the buffer inlined, plus an accessor reader: what the CPU evaluator needs, usable mid-build. */
export interface Snapshot {
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  read: (accessor: number) => number[][];
}
export function snapshot(doc: Doc): Snapshot {
  const json = structuredClone(doc.json);
  const bin = doc.bin();
  json.buffers = [{ byteLength: bin.length, uri: dataUri(bin) }];
  const bufs = loadBuffers(json);
  return { json, read: (i) => readAccessor(json, bufs, i) };
}

/** Plate mesh: ✓ (PLATE_C, check tile) or ✗ (PLATE_X, X tile). */
export function plateMesh(cell: CellBuilder, kind: "check" | "x"): number {
  const mat = atlasMaterial(cell, ATLAS_TL);
  return kind === "check"
    ? cell.scene.quadMesh("check.plate", PLATE_C[0], PLATE_C[1], mat, CHECK_TL)
    : cell.scene.quadMesh("x.plate", PLATE_X[0], PLATE_X[1], mat, X_TL);
}

export interface ChainNode {
  name: string;
  /** Static transform (properties a track animates are displaced / overwritten by the pair builder). */
  rest?: Rest;
  /** TEST channels of this node (✓ side). */
  tracks: Track[];
  /** Extra node fields (e.g. `mesh` of the leaf). */
  extra?: Record<string, unknown>;
}

export interface PairSpec {
  /** ✓ side chain, root-most first; the last node is the plate leaf. */
  chain: ChainNode[];
  /** Mesh of the ✓ leaf (default: the plate mesh; weights: a morphing plate). */
  checkMesh?: number;
  /** Everything else is shared with `finishPair`. */
  duration?: number;
  anim?: number;
  refAt?: FinishSpec["refAt"];
  xPaths?: FinishSpec["xPaths"];
  xRest?: FinishSpec["xRest"];
  displace?: boolean;
  times: number[];
}

export interface FinishSpec {
  /** Nodes that carry test channels, with their tracks (already added to the animation by the caller). */
  tested: { node: number; tracks: Track[] }[];
  /** Animation length in seconds (default: the last key of the test tracks); the reference runs to it. */
  duration?: number;
  /** Index of the animation holding the pair (default 0). */
  anim?: number;
  /**
   * Pose of the X side at time t, one entry per X chain node (root-most first): by default the ✓ nodes' own animated
   * state (`at`), for weights / skin a function of the ✓ side's morph weights / joint matrices.
   */
  refAt?(at: (t: number) => Map<number, NodeAnim>, nodes: number[], t: number, snap: Snapshot): NodeAnim[];
  /** Animated paths per X chain node (default: those of refAt(0)). */
  xPaths?: AnimPath[][];
  /** Static rest of the X chain nodes (properties not animated); default none. */
  xRest?: Rest[];
  /** Displace the ✓ rest pose of animated TRS properties of `tested` nodes (default true). */
  displace?: boolean;
  /** Sample times the marker is judged at. */
  times: number[];
}

const displaced = (path: AnimPath, v: number[]): number[] => {
  if (path === "translation") return [v[0] + 0.14, v[1], v[2]];
  if (path === "scale") return [v[0] * 0.5, v[1] * 0.5, v[2]];
  if (path === "rotation") {
    // R90 * q
    const [x, y, z, w] = v;
    const [a, b, c, d] = R90;
    return [d * x + a * w + b * z - c * y, d * y + b * w + c * x - a * z, d * z + c * w + a * y - b * x, d * w - a * x - b * y - c * z];
  }
  return v;
};

/** Reference sample times: 30 Hz grid, the test keys, and a near-coincident key pair before every STEP key. */
export function refTimes(duration: number, tracks: Track[]): number[] {
  const set = new Set<number>();
  const stepEdges: number[] = [];
  for (let k = 0; k <= Math.floor(duration * REF_HZ + 1e-9); k++) set.add(fr(k / REF_HZ));
  set.add(fr(duration));
  for (const tr of tracks) {
    tr.times.forEach((t, k) => {
      set.add(fr(t));
      if (tr.interp === "STEP" && k > 0) stepEdges.push(fr(t));
    });
  }
  for (const e of stepEdges) {
    for (const g of [...set]) if (g !== e && Math.abs(g - e) < 2 * STEP_EPS) set.delete(g);
    set.add(fr(e - STEP_EPS));
  }
  return [...set].filter((t) => t <= fr(duration)).sort((a, b) => a - b);
}

/** Effective channels of the ✓ side at time t (the spec's sampling, via the CPU evaluator). */
export function stateFn(snap: Snapshot, anim: number): (t: number) => Map<number, NodeAnim> {
  const chans = animationChannels(snap.json, snap.read, anim);
  return (t) => {
    const state = new Map<number, NodeAnim>();
    for (const { node, data } of chans) {
      const v = sampleChannel(data, t);
      if (!v) continue;
      const s = state.get(node) ?? {};
      applySample(s, data, v, snap.json.meshes?.[snap.json.nodes?.[node]?.mesh]?.primitives?.[0]?.targets?.length ?? 0);
      state.set(node, s);
    }
    return state;
  };
}

/** Pose matrix (cell-local, relative to the cell node) of a node at t in a snapshot. */
export const poseAt = (snap: Snapshot, node: number, t: number): Mat4 => nodeWorldAt(snap.json, snap.read, node, t);

/** Add the ✓ chain (holder, nodes, test channels) and finish the pair (reference X side, displaced rest, marker). */
export function buildPair(cell: CellBuilder, spec: PairSpec): { check: number[]; x: number[] } {
  const doc = cell.scene.doc;
  const anim = getAnimation(doc, spec.anim ?? 0);
  const leafIdx = spec.chain.length - 1;
  const holder = doc.push("nodes", { name: "check.holder", translation: [0, 0, CHECK_ANIM_Z], children: [] as number[] });
  const cn: number[] = [];
  spec.chain.forEach((c, i) => {
    const node: Record<string, unknown> = { name: i === leafIdx ? "check.anim" : `check.${c.name}`, ...restOf(c.rest), ...c.extra };
    if (i === leafIdx) node.mesh = spec.checkMesh ?? plateMesh(cell, "check");
    cn.push(doc.push("nodes", node));
  });
  [holder, ...cn].forEach((n, i, all) => i + 1 < all.length && (doc.json.nodes[n].children = [all[i + 1]]));
  spec.chain.forEach((c, i) => c.tracks.forEach((t) => addTrack(doc, anim, cn[i], t)));
  cell.addChild(holder);
  const x = finishPair(cell, {
    tested: spec.chain.map((c, i) => ({ node: cn[i], tracks: c.tracks })),
    duration: spec.duration, anim: spec.anim, refAt: spec.refAt, xPaths: spec.xPaths,
    xRest: spec.xRest ?? spec.chain.map((c) => c.rest ?? {}), displace: spec.displace, times: spec.times
  });
  return { check: cn, x };
}

/**
 * The reference side and the marker. The ✓ nodes and their test channels already exist in the document: sample them
 * (spec math, CPU evaluator), write the dense LINEAR reference channels on fresh X nodes, displace the ✓ rest pose and
 * register the marker with its frame at every sample time (the X's pose at t IS where the check must be).
 */
export function finishPair(cell: CellBuilder, spec: FinishSpec): number[] {
  const doc = cell.scene.doc;
  const anim = getAnimation(doc, spec.anim ?? 0);
  const cn = spec.tested.map((t) => t.node);
  const tracks = spec.tested.flatMap((t) => t.tracks);
  const lastKey = Math.max(...tracks.map((t) => t.times[t.times.length - 1]));
  const duration = fr(spec.duration ?? lastKey);
  const snap = snapshot(doc);
  const at = stateFn(snap, spec.anim ?? 0);
  const refAt = (t: number): NodeAnim[] => (spec.refAt ? spec.refAt(at, cn, t, snap) : cn.map((n) => at(t).get(n) ?? {}));
  const ref0 = refAt(0);

  const xHolder = doc.push("nodes", { name: "x.holder", translation: [0, 0, X_Z], children: [] as number[] });
  const xn: number[] = [];
  const paths: AnimPath[][] = spec.xPaths ?? ref0.map((r) => (Object.keys(r) as AnimPath[]).filter((p) => p !== "weights"));
  const nx = paths.length;
  for (let i = 0; i < nx; i++) {
    const rest: Rest = { ...spec.xRest?.[i] };
    for (const p of paths[i]) (rest as Record<string, number[]>)[p] = ref0[i][p]!;
    const node: Record<string, unknown> = { name: i === nx - 1 ? "x.anim" : `x.${i}`, ...restOf(rest) };
    if (i === nx - 1) node.mesh = plateMesh(cell, "x");
    xn.push(doc.push("nodes", node));
  }
  [xHolder, ...xn].forEach((n, i, all) => i + 1 < all.length && (doc.json.nodes[n].children = [all[i + 1]]));
  cell.addChild(xHolder);
  const times = refTimes(duration, tracks);
  const refStates = times.map((t) => refAt(t));
  for (let i = 0; i < nx; i++)
    for (const p of paths[i])
      addTrack(doc, anim, xn[i], { path: p, interp: "LINEAR", times, values: times.map((_, k) => (p === "rotation" ? norm(refStates[k][i][p]!) : refStates[k][i][p]!)) });

  // ✓ rest pose displaced from the X's rest pose (a viewer that does not animate shows the X)
  if (spec.displace !== false)
    spec.tested.forEach(({ node, tracks: ts }) => {
      for (const t of ts) {
        if (t.path === "weights") continue;
        (doc.json.nodes[node] as Record<string, number[]>)[t.path] = displaced(t.path, at(0).get(node)![t.path]!);
      }
    });

  // marker: the check plate's pose at t is the X's pose at t (X nodes are final, so snapshot again)
  const snap2 = snapshot(doc);
  const xLeaf = xn[nx - 1];
  const timed: TimedFrame[] = spec.times.map((t) => frame(cell, poseAt(snap2, xLeaf, t), t));
  const first = timed.find((f) => f.time === 0) ?? frame(cell, poseAt(snap2, xLeaf, 0), 0);
  cell.addMarker({ id: "check", oracle: "occlude", box: first.box, expected: "green", samplePoints: first.samplePoints, timed });
  return xn;
}

const norm = (q: number[]): number[] => {
  const l = Math.hypot(...q) || 1;
  return q.map((x) => x / l);
};
const restOf = (r: Rest = {}): Record<string, number[]> => {
  const o: Record<string, number[]> = {};
  if (r.translation) o.translation = r.translation;
  if (r.rotation) o.rotation = r.rotation;
  if (r.scale) o.scale = r.scale;
  return o;
};

/**
 * Sample points on the check plate's rim, RIM_INSET inside its edge (plate-local coordinates): the four corners, five
 * points along each long edge, three along each short edge. The X plate lies MARGIN inside the check's edge, so any
 * misplacement that lets the X show at the plate's edge puts a rim point of the expected pose off the plate.
 */
export const RIM_INSET = 0.01;
function rimPoints(): [number, number][] {
  const [hx, hy] = [PLATE_C[0] / 2 - RIM_INSET, PLATE_C[1] / 2 - RIM_INSET];
  const pts: [number, number][] = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
  for (let i = 1; i <= 5; i++) pts.push([-hx + (2 * hx * i) / 6, -hy], [-hx + (2 * hx * i) / 6, hy]);
  for (let i = 1; i <= 3; i++) pts.push([-hx, -hy + (2 * hy * i) / 4], [hx, -hy + (2 * hy * i) / 4]);
  return pts;
}

/** World AABB + sample points of the ✓ plate whose cell-local pose is M. */
export function frame(cell: CellBuilder, M: Mat4, time: number): TimedFrame {
  const [hw, hh] = [PLATE_C[0] / 2, PLATE_C[1] / 2];
  const world = (x: number, y: number): [number, number] => {
    const p = transformPoint(M, [x, y, 0]);
    return [p[0] + cell.origin[0], p[1] + cell.origin[1]];
  };
  const corners = [world(-hw, -hh), world(hw, -hh), world(hw, hh), world(-hw, hh)];
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
  const minX = Math.min(...corners.map((c) => c[0])), maxX = Math.max(...corners.map((c) => c[0]));
  const minY = Math.min(...corners.map((c) => c[1])), maxY = Math.max(...corners.map((c) => c[1]));
  const toFrac = ([x, y]: [number, number]): SamplePoint => ({ s: r6((x - minX) / (maxX - minX)), t: r6((maxY - y) / (maxY - minY)) });
  const samples: SamplePoint[] = [
    ...SAMPLES_128.map((s) => toFrac(world((s.s - 0.5) * PLATE_C[0], (0.5 - s.t) * PLATE_C[1]))),
    ...rimPoints().map(([x, y]) => toFrac(world(x, y)))
  ];
  return {
    time,
    box: { min: [r6(minX), r6(minY), CHECK_ANIM_Z], max: [r6(maxX), r6(maxY), CHECK_ANIM_Z] },
    samplePoints: samples
  };
}

/**
 * Sample times for a track layout: 0, a few interior points of every segment, and shortly before the end. Never the
 * exact end: a STEP channel's last key is an exact key time there, where the Khronos Sample Renderer returns the
 * PREVIOUS key's value (see expected-failures.json), and the reference ramps over STEP_EPS at every edge.
 */
export function segmentTimes(keys: number[], duration: number, fracs = [0.3, 0.75]): number[] {
  const set = new Set<number>([0, fr(duration - 0.05)]);
  const k = [...new Set([0, ...keys, duration])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < k.length; i++) for (const f of fracs) set.add(fr(Math.round((k[i] + (k[i + 1] - k[i]) * f) * 1000) / 1000));
  return [...set].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------------------------------------------------
// Key data

/** Quaternion Rz(a) * Rx(b), angles in degrees; every component is >= 0 for a, b in [0, 180] (representable as unorm). */
export function quatZX(aDeg: number, bDeg: number): V4 {
  const [a, b] = [(aDeg * Math.PI) / 360, (bDeg * Math.PI) / 360];
  const [s1, c1, s2, c2] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b)];
  return [c1 * s2, s1 * s2, s1 * c2, c1 * c2];
}

/** Catmull-Rom style tangents (derivative per second) of keys: central difference, one-sided at the ends. */
export function tangentsOf(times: number[], values: number[][], scale = 0.5): { tanIn: number[][]; tanOut: number[][] } {
  const n = times.length;
  const m = values.map((v, k) => {
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
    return v.map((_, i) => ((values[b][i] - values[a][i]) / (times[b] - times[a])) * scale);
  });
  return { tanIn: m, tanOut: m };
}

export const cleanNum = (x: number, d = 6): number => Math.round(x * 10 ** d) / 10 ** d;

/** Decoded view of one accessor for tests. */
export function channelsOf(snap: Snapshot, anim = 0): ChannelData[] {
  return animationChannels(snap.json, snap.read, anim).map((c) => c.data);
}
void animatedState;
