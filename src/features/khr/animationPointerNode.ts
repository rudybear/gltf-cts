/**
 * KHR_animation_pointer, node properties (khr.animationPointer.node): the node TRS / morph weights of the check plate are
 * animated with pointer channels ("/nodes/N/translation" ...), the red X plate by plain, trivially correct node channels
 * (lockstep oracle of src/features/anim, see ./../anim/common.ts: the X's dense LINEAR reference is resampled with the CPU
 * evaluator, which treats a node pointer exactly like the unextended target: src/oracle/animation.ts `nodePointer`).
 *
 * Spec (Khronos/KHR_animation_pointer/README.md):
 *   l.31-37    the extension animates any mutable Object Model property, here the node properties
 *   l.41       the pointer MUST address a mutable property (ObjectModel.adoc l.170-217: /nodes/{}/translation|rotation|scale, /nodes/{}/weights)
 *   l.64-68    the SAME property must not be targeted twice in one animation (also not by a pointer and an unextended target):
 *              the "mixed" permutations animate different properties of one node, one by pointer, one by node.path
 *   l.70-86    output accessor type per Object Model type: float3 VEC3 (translation, scale), float4 VEC4 (rotation), float[] SCALAR (weights)
 *   l.88-96    float outputs: normalized integer accessors decode with the core animation equations, interpolation after conversion
 *   l.110-113  target.path "pointer", no node; a viewer without the extension ignores the channel (core spec: no node) so the check
 *              plate stays at its REST pose, displaced from the X: the fallback shows the red X
 *
 * Axes: path (translation, rotation, scale, weights) x interpolation (STEP, LINEAR, CUBICSPLINE) x output (float32, snorm8, unorm16;
 * normalized outputs only for rotation / weights, single node) x nodes: single (pointer only), mixed (pointer test channel + plain
 * node channels of the OTHER properties on the same node), pointers (all channels pointers), hierarchy (parent: pointer test channel;
 * child: plain node channel).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { atlasMaterial, ATLAS_TL, bounds, CHECK_TL, cornerUvs, corners, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import {
  buildPair, PLATE_C, quatZX, segmentTimes, type ChainNode, type OutType, type Track, type V3, type V4
} from "../anim/common";
import { DX, DY } from "../anim/weights";
import {
  CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, LINEAR_AS_STEP, NOT_NORMALIZED, ROT_NLERP, ROT_NO_SHORTEST, SNORM_AS_UNSIGNED, STEP_AS_LINEAR, animMutant
} from "../anim/mutants";

export const POINTER_EXT = "KHR_animation_pointer";
export const KEY_TIMES = [0, 1, 3];
const DURATION = 3;

const T_VALUES: V3[] = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
const T_TAN: { tanIn: V3[]; tanOut: V3[] } = { tanIn: [[0, 0, 0], [0.4, 0.2, 0], [0.2, 0.3, 0]], tanOut: [[0.1, 0.7, 0], [0.4, -0.6, 0], [0, 0, 0]] };
const S_VALUES: V3[] = [[0.85, 1.1, 1], [1.3, 0.85, 1], [0.95, 1.2, 1]];
const S_TAN: { tanIn: V3[]; tanOut: V3[] } = { tanIn: [[0, 0, 0], [0.9, 0.2, 0], [0.9, -1.2, 0]], tanOut: [[0.9, -0.7, 0], [-0.5, 1.6, 0], [0, 0, 0]] };
const R_SIGNED: V4[] = [quatZX(0, 0), quatZX(176, 40), quatZX(352, 0)];
const R_UNSIGNED: V4[] = [quatZX(0, 0), quatZX(170, 40), quatZX(60, 0)];
const negate = (q: V4): V4 => [-q[0], -q[1], -q[2], -q[3]];
const R_TAN = (vals: V4[]) => {
  const cap = (v: number[]) => v.map((x) => Math.max(-0.9, Math.min(0.9, x)));
  return {
    tanIn: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === 0 ? 0 : 0.8 * (vals[k][i] - vals[k - 1][i]))))),
    tanOut: vals.map((_, k) => cap(vals[k].map((_x, i) => (k === vals.length - 1 ? 0 : 0.7 * (vals[k + 1][i] - vals[k][i])))))
  };
};
const W_NEG = [[0.8, 0.3], [-0.5, 0.9], [0.9, -0.4]];
const W_POS = [[0.8, 0.3], [0.2, 0.9], [0.9, 0.1]];
const W_TAN_IN = [[0, 0], [0.5, -0.3], [0.9, -0.6]];
const W_TAN_OUT = [[0.9, 0.6], [0.7, 0.8], [0, 0]];

const unsigned = (p: Params) => p.output === "unorm8" || p.output === "unorm16";

/** The channel under test (a pointer channel). */
export function testTrack(p: Params): Track {
  const interp = p.interpolation as Track["interp"];
  const out = p.output as OutType;
  const cubic = interp === "CUBICSPLINE";
  const base = { interp, times: KEY_TIMES, out, pointer: true };
  if (p.path === "translation") return { ...base, path: "translation", values: T_VALUES, ...(cubic ? T_TAN : {}) };
  if (p.path === "scale") return { ...base, path: "scale", values: S_VALUES, ...(cubic ? S_TAN : {}) };
  if (p.path === "weights") return { ...base, path: "weights", values: unsigned(p) ? W_POS : W_NEG, ...(cubic ? { tanIn: W_TAN_IN, tanOut: W_TAN_OUT } : {}) };
  const vals = unsigned(p) ? R_UNSIGNED : cubic ? R_SIGNED : [R_SIGNED[0], R_SIGNED[1], negate(R_SIGNED[2])];
  return { ...base, path: "rotation", values: vals, ...(cubic ? R_TAN(vals) : {}) };
}

/** Plain LINEAR float companions for the other properties of the node. */
function companion(path: string, pointer: boolean): Track {
  const base = { interp: "LINEAR" as const, times: KEY_TIMES, pointer };
  if (path === "translation") return { ...base, path: "translation", values: [[-0.06, 0, 0], [0.06, 0.05, 0], [0, -0.04, 0]] };
  if (path === "scale") return { ...base, path: "scale", values: [[1, 1, 1], [1.08, 1.08, 1], [0.95, 0.95, 1]] };
  return { ...base, path: "rotation", values: [quatZX(0, 0), quatZX(35, 0), quatZX(10, 0)] };
}
const OTHERS: Record<string, string[]> = { translation: ["rotation", "scale"], rotation: ["translation", "scale"], scale: ["translation", "rotation"] };

function chainOf(p: Params): ChainNode[] {
  const test = testTrack(p);
  const path = p.path as string;
  if (p.nodes === "mixed") return [{ name: "leaf", tracks: [...OTHERS[path].map((o) => companion(o, false)), test] }];
  if (p.nodes === "pointers") return [{ name: "leaf", tracks: [...OTHERS[path].map((o) => companion(o, true)), test] }];
  if (p.nodes === "hierarchy") return [{ name: "parent", tracks: [test] }, { name: "leaf", tracks: [companion(path === "rotation" ? "translation" : "rotation", false)] }];
  return [{ name: "leaf", tracks: [test] }];
}

const isStep = (p: Params) => p.interpolation === "STEP";
const isCubic = (p: Params) => p.interpolation === "CUBICSPLINE";
const hasLinear = (p: Params) => p.interpolation === "LINEAR" || (p.nodes !== "single" && p.path !== "weights");
const linRot = (p: Params) => p.path === "rotation" && p.interpolation === "LINEAR";

/* eslint-disable @typescript-eslint/no-explicit-any */
const pointerChannels = (j: any) => (j.animations ?? []).flatMap((a: any) => a.channels.filter((c: any) => c.target.path === "pointer"));
const tail = (c: any) => c.target.extensions.KHR_animation_pointer.pointer.split("/").pop();
const retarget = (c: any, f: (node: number, prop: string) => string) => {
  const m = /^\/nodes\/(\d+)\/(.+)$/.exec(c.target.extensions.KHR_animation_pointer.pointer)!;
  c.target.extensions.KHR_animation_pointer.pointer = f(Number(m[1]), m[2]);
};

/**
 * A viewer that does not match the output element type to the animated property (README l.70-86: float3 VEC3, float4 VEC4, float[] SCALAR): the channel's pointer is resolved to a
 * property of ANOTHER type (translation / scale -> rotation, rotation -> translation), i.e. VEC3 keys drive a float4 and VEC4 keys a float3. Engines derive the element size from the
 * target property or the data length, never from `accessor.type` (Babylon.js, Sample Renderer: see expected-failures.json), so re-declaring the accessor is not visible: the
 * mismatch is expressed through the pointer.
 */
export const retypeOutputs = (j: any): void => {
  for (const c of pointerChannels(j)) retarget(c, (n, prop) => (prop === "weights" ? `/nodes/${n}/weights` : `/nodes/${n}/${prop === "rotation" ? "translation" : "rotation"}`));
};

export const animationPointerNode: FeatureModule = registerFeature({
  id: "khr.animationPointer.node",
  group: "KHR_animation_pointer",
  summary:
    "KHR_animation_pointer on node properties: translation / rotation / scale / morph weights animated through pointer channels (STEP, LINEAR, CUBICSPLINE, normalized outputs; alone, next to node channels, all-pointer, parent + child). Lockstep oracle: the X plate follows the same motion through plain node channels; a viewer without the extension leaves the check plate at its rest pose.",
  axes: [
    { name: "path", values: ["translation", "rotation", "scale", "weights"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "snorm8", "unorm16"] },
    { name: "nodes", values: ["single", "mixed", "pointers", "hierarchy"], describe: (v) => (v === "hierarchy" ? "parent pointer + child node channel" : v === "mixed" ? "pointer + node channels on one node" : String(v)) }
  ],
  valid: (p) => {
    if (p.output !== "float32" && (p.path === "translation" || p.path === "scale")) return "only rotation and weights outputs may be normalized integers";
    if (p.output !== "float32" && p.nodes !== "single") return "normalized outputs are tested on a single node";
    if (p.path === "weights" && p.nodes !== "single") return "weights are tested on a single node";
    if (unsigned(p) && p.interpolation === "CUBICSPLINE") return "unsigned outputs cannot hold the negative tangents of a cubic spline";
    return true;
  },
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [POINTER_EXT],
  covers: [`${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.node-trs-equivalence`, `${POINTER_EXT}/behaviour.integer-output-conversion`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`, `${POINTER_EXT}/behaviour.output-accessor-type-matches`],
  coverWhere: {
    [`${POINTER_EXT}/behaviour.node-trs-equivalence`]: { path: ["translation", "rotation", "scale"] },
    [`${POINTER_EXT}/behaviour.integer-output-conversion`]: { output: ["snorm8", "unorm16"] }
  },
  coverNotes: {
    [`${POINTER_EXT}/behaviour.output-accessor-type-matches`]: "translation / scale use VEC3, rotation VEC4, weights SCALAR accessors (README l.70-86); mutant output-type-mismatch drives a property of another type with them",
    [`${POINTER_EXT}/behaviour.unsupported-channels-ignored`]: "a viewer without the extension ignores the node-less pointer channels (README l.112-113): the check plate stays at its displaced rest pose and the X shows"
  },
  times: () => segmentTimes(KEY_TIMES, DURATION),
  build(p, cell) {
    if (p.path !== "weights") {
      buildPair(cell, { chain: chainOf(p), duration: DURATION, times: this.times!(p) });
      return;
    }
    // morph plate (as animation.weights): two targets move all four vertices, position = (DX w0, DY w1)
    const doc = cell.scene.doc;
    const q = corners(PLATE_C[0], 0, PLATE_C[1]);
    const b = bounds(q);
    const attributes: Record<string, number> = { POSITION: doc.addPositions(q.flat(), b.min, b.max), NORMAL: normalsZ(doc, 4), TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()) };
    const delta = (d: number[]) =>
      doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
    const targets = [[DX, 0, 0], [0, DY, 0]].map((d) => ({ POSITION: delta(d) }));
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets }]
    });
    buildPair(cell, {
      chain: [{ name: "leaf", tracks: [testTrack(p)] }], checkMesh: mesh, duration: DURATION, times: this.times!(p), xPaths: [["translation"]],
      refAt: (at, nodes, t) => {
        const w = at(t).get(nodes[0])?.weights ?? [];
        return [{ translation: [DX * (w[0] ?? 0), DY * (w[1] ?? 0), 0] }];
      }
    });
  },
  mutants: [
    animMutant({
      id: "pointer-channels-ignored",
      description: "Viewer without KHR_animation_pointer: the node-less pointer channels are dropped (core spec), the check plate stays at its rest pose",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => c.target.path !== "pointer")))
    }),
    animMutant({
      id: "pointer-wrong-property",
      description: "Viewer resolves /nodes/N/translation to the node's scale and /nodes/N/scale to its translation (property names mixed up)",
      effective: (p) => p.path === "translation" || p.path === "scale" || p.nodes === "pointers",
      rewrite: (j) => {
        for (const c of pointerChannels(j)) {
          const t = tail(c);
          if (t === "translation" || t === "scale") retarget(c, (n, prop) => `/nodes/${n}/${prop === "translation" ? "scale" : "translation"}`);
        }
      }
    }),
    animMutant({
      id: "pointer-node-index-offset",
      description: "Viewer resolves /nodes/N against the wrong node list (index N + 1)",
      effective: () => true,
      rewrite: (j) => pointerChannels(j).forEach((c: any) => retarget(c, (n, prop) => `/nodes/${n + 1}/${prop}`))
    }),
    animMutant({
      id: "pointer-first-channel-only",
      description: "Viewer applies only the first pointer channel of an animation",
      effective: (p) => p.nodes === "pointers",
      rewrite: (j) =>
        (j.animations ?? []).forEach((a: any) => {
          let seen = false;
          a.channels = a.channels.filter((c: any) => c.target.path !== "pointer" || (!seen && (seen = true)));
        })
    }),
    animMutant({
      id: "pointer-weights-ignored",
      description: "Viewer supports pointer channels on node TRS only, not on /nodes/N/weights",
      effective: (p) => p.path === "weights",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => c.target.path !== "pointer" || tail(c) !== "weights")))
    }),
    { ...animMutant({
      id: "output-type-mismatch",
      description: "Viewer does not match the keyframe element type to the animated property: the pointer of a VEC3 channel (translation / scale) is resolved to the float4 rotation and the pointer of a VEC4 channel to the float3 translation",
      effective: (p) => p.path !== "weights",
      rewrite: retypeOutputs
    }), covers: [`${POINTER_EXT}/behaviour.output-accessor-type-matches`] },
    STEP_AS_LINEAR(isStep),
    LINEAR_AS_STEP(hasLinear),
    CUBIC_AS_LINEAR(isCubic),
    CUBIC_ZERO_TANGENTS(isCubic),
    CUBIC_UNSCALED(isCubic),
    ROT_NLERP(linRot),
    ROT_NO_SHORTEST((p) => linRot(p) && !unsigned(p)),
    SNORM_AS_UNSIGNED((p) => p.output === "snorm8"),
    // a raw-integer rotation spline is a uniformly scaled quaternion: the Hermite result is renormalised, so it still points the right way
    NOT_NORMALIZED((p) => p.output !== "float32" && !(p.path === "rotation" && isCubic(p)))
  ]
});
