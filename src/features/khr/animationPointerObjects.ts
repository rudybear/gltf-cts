/**
 * KHR_animation_pointer on Object Model properties beyond the node TRS channels (khr.animationPointer.objects): single weights elements, the translation of a
 * node that has `matrix`, and a node scale that changes sign at run time. Lockstep oracle of src/features/anim (./../anim/common.ts); the X plate is driven
 * by plain, extension-free node channels.
 *
 * Spec: Khronos/KHR_animation_pointer/README.md l.31-37 (any mutable Object Model property), l.41, l.70-86 (output types: float = SCALAR, float3 = VEC3).
 * ObjectModel.adoc (glTF specification/2.0): `/nodes/{}/weights/[]` is a mutable float, one element of the array (l.187); "if the static `matrix` property is
 * defined on the node object in JSON, the corresponding rotation and scale pointers are undefined; the translation pointer is always defined" (l.192-200):
 * the translation column of the matrix is animatable, rotation and scale are not. NOTE: `/meshes/{}/weights` is NOT an Object Model pointer (only
 * `/nodes/{}/weights`), so mesh default weights cannot be animated. core Specification.adoc l.2221 (a node's weights override its mesh's), the winding order
 * follows the determinant of the node's world matrix (a negative determinant reverses it).
 *
 * target=weightElements     `/nodes/N/weights/0` and `/nodes/N/weights/1` (one SCALAR channel per element, never the whole array in the same animation) drive the
 *                           two morph targets of the check plate; the X plate follows a node translation computed from the same weights. LINEAR or CUBICSPLINE.
 * target=matrixTranslation  the node has `matrix` (rotation 20 degrees and scale (1.15, 0.9) plus a translation) and ONLY `/nodes/N/translation` is animated:
 *                           the matrix's translation column follows the channel, its rotation and scale stay. The X plate is a plain TRS node.
 * target=negScalePointer    `/nodes/N/scale` through a pointer, STEP: scale.x is +1, then -1 from t = 1 s, then +1 again from 3 s. The plate is single-sided:
 *                           the winding order must be recomputed when the determinant changes sign DURING playback (an engine that decides the front face
 *                           once at load culls the mirrored plate and shows the X, or nothing).
 * target=negScalePlain      the same with a plain `target.node` channel (control: isolates the pointer from the sign change).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { bounds, cornerUvs, corners, atlasMaterial, ATLAS_TL, CHECK_TL, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { buildPair, PLATE_C, quatZX, segmentTimes, type Track } from "../anim/common";
import { mul, rotation, scaling, translation } from "../../oracle/mat4";
import { DX, DY } from "../anim/weights";
import { CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, Bin, animMutant, LINEAR_AS_STEP, STEP_AS_LINEAR } from "../anim/mutants";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { POINTER_EXT } from "./animationPointerNode";

const KEYS = [0, 1, 3];
const DURATION = 3;
const W_VALUES = [[0.8, 0.3], [-0.5, 0.9], [0.9, -0.4]];
const W_TAN_IN = [[0, 0], [0.5, -0.3], [0.9, -0.6]];
const W_TAN_OUT = [[0.9, 0.6], [0.7, 0.8], [0, 0]];
/** scale.x: positive, negative, positive (STEP). */
const S_VALUES = [[1, 1, 1], [-1, 1.1, 1], [1, 0.9, 1]];

const target = (p: Params) => String(p.target);
const isScale = (p: Params) => target(p).startsWith("negScale");
const T_VALUES = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
const M_R = quatZX(20, 0);
const M_S = [1.15, 0.9, 1];

/* eslint-disable @typescript-eslint/no-explicit-any */
const isPtr = (c: any) => c.target?.path === "pointer";
const ptrOf = (c: any): string => c.target.extensions.KHR_animation_pointer.pointer;

export const animationPointerObjects: FeatureModule = registerFeature({
  id: "khr.animationPointer.objects",
  group: "KHR_animation_pointer_objects",
  summary:
    "KHR_animation_pointer on single morph weights (/nodes/N/weights/I), on the translation of a node that has `matrix`, and on a node scale that flips sign during playback (winding recomputed at run time), with a plain-channel control. Lockstep oracle: the X plate follows the same motion through plain node channels.",
  axes: [
    { name: "target", values: ["weightElements", "matrixTranslation", "negScalePointer", "negScalePlain"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] }
  ],
  valid: (p) => {
    if (isScale(p)) return p.interpolation === "STEP" ? true : "the sign flip is tested with STEP keys (no degenerate zero scale between keys)";
    if (target(p) === "matrixTranslation") return p.interpolation === "LINEAR" ? true : "the matrix node is tested with LINEAR keys";
    return p.interpolation === "STEP" ? "weight elements are tested with LINEAR and CUBICSPLINE" : true;
  },
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [POINTER_EXT],
  covers: [
    `${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`,
    `${POINTER_EXT}/behaviour.weights-element-pointer`, `${POINTER_EXT}/behaviour.matrix-node-translation`, `${POINTER_EXT}/behaviour.node-scale-sign-flip`, "behaviour.negative-determinant-winding"
  ],
  coverWhere: {
    [`${POINTER_EXT}/behaviour.weights-element-pointer`]: { target: ["weightElements"] },
    [`${POINTER_EXT}/behaviour.matrix-node-translation`]: { target: ["matrixTranslation"] },
    [`${POINTER_EXT}/behaviour.node-scale-sign-flip`]: { target: ["negScalePointer"] },
    "behaviour.negative-determinant-winding": { target: ["negScalePointer", "negScalePlain"] }
  },
  coverNotes: {
    [`${POINTER_EXT}/behaviour.unsupported-channels-ignored`]: "a viewer without the extension ignores the node-less pointer channels (README l.112-113): the check plate stays at its displaced rest pose and the X shows"
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const times = this.times!(p);
    if (isScale(p)) {
      const track: Track = { path: "scale", interp: "STEP", times: KEYS, values: S_VALUES, ...(target(p) === "negScalePointer" ? { pointer: true } : {}) };
      buildPair(cell, { chain: [{ name: "leaf", tracks: [track] }], duration: DURATION, times });
      return;
    }
    if (target(p) === "matrixTranslation") {
      // rest translation column displaced from the t = 0 pose by hand (a `translation` property next to `matrix` would be invalid)
      const t0 = T_VALUES[0];
      const m = mul(translation([t0[0] + 0.14, t0[1], t0[2]]), mul(rotation(M_R), scaling(M_S))).map((x) => Math.round(x * 1e9) / 1e9);
      buildPair(cell, {
        chain: [{ name: "leaf", extra: { matrix: m }, tracks: [{ path: "translation", interp: "LINEAR", times: KEYS, values: T_VALUES, pointer: true }] }],
        duration: DURATION, times, displace: false, xRest: [{ rotation: M_R, scale: M_S }],
        refAt: (at, nodes, t) => [{ translation: at(t).get(nodes[0])!.translation, rotation: M_R, scale: M_S }]
      });
      return;
    }
    const doc = cell.scene.doc;
    const q = corners(PLATE_C[0], 0, PLATE_C[1]);
    const b = bounds(q);
    const attributes: Record<string, number> = { POSITION: doc.addPositions(q.flat(), b.min, b.max), NORMAL: normalsZ(doc, 4), TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()) };
    const delta = (d: number[]) =>
      doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
    const targets = [[DX, 0, 0], [0, DY, 0]].map((d) => ({ POSITION: delta(d) }));
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets }] });
    const cubic = p.interpolation === "CUBICSPLINE";
    const element = (j: number): Track => ({
      path: "weights", interp: p.interpolation as Track["interp"], times: KEYS, values: W_VALUES.map((r) => [r[j]]), pointer: true, pointerTo: (n) => `/nodes/${n}/weights/${j}`,
      ...(cubic ? { tanIn: W_TAN_IN.map((r) => [r[j]]), tanOut: W_TAN_OUT.map((r) => [r[j]]) } : {})
    });
    buildPair(cell, {
      chain: [{ name: "leaf", tracks: [element(0), element(1)] }],
      checkMesh: mesh, duration: DURATION, times, xPaths: [["translation"]],
      refAt: (at, nodes, t) => {
        const w = at(t).get(nodes[0])?.weights ?? [];
        return [{ translation: [DX * (w[0] ?? 0), DY * (w[1] ?? 0), 0] }];
      }
    });
  },
  mutants: [
    animMutant({
      id: "pointer-channels-ignored",
      description: "Viewer without KHR_animation_pointer: the node-less pointer channels are dropped, the check plate stays at its rest pose",
      effective: (p) => target(p) !== "negScalePlain",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c))))
    }),
    animMutant({
      id: "weights-element-pointer-unresolved",
      description: "Viewer resolves /nodes/N/weights (the whole array) only: a pointer to one element (/nodes/N/weights/I) is not mapped",
      effective: (p) => target(p) === "weightElements",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c) || !/\/weights\/\d+$/.test(ptrOf(c)))))
    }),
    animMutant({
      id: "weights-element-index-ignored",
      description: "Viewer writes every element pointer to element 0 (the index is dropped): the second morph target never moves",
      effective: (p) => target(p) === "weightElements",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => a.channels.filter(isPtr).forEach((c: any) => (c.target.extensions.KHR_animation_pointer.pointer = ptrOf(c).replace(/\/weights\/\d+$/, "/weights/0"))))
    }),
    animMutant({
      id: "matrix-node-translation-unresolved",
      description: "Viewer treats /nodes/N/translation as undefined for a node that defines `matrix` (it also drops the always-defined translation pointer)",
      effective: (p) => target(p) === "matrixTranslation",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !(isPtr(c) && j.nodes[Number(/^\/nodes\/(\d+)\//.exec(ptrOf(c))?.[1])]?.matrix))))
    }),
    animMutant({
      id: "winding-fixed-at-load",
      description: "Viewer decides the front-face winding once at load from the rest scale: a plate whose scale turns negative during playback is culled (modelled by collapsing the negative scale)",
      effective: isScale,
      rewrite: (j) => {
        const bufs = loadBuffers(j);
        const bin = new Bin(j);
        const done = new Set<number>();
        for (const a of j.animations ?? [])
          for (const c of a.channels) {
            if (!(c.target.path === "scale" || (isPtr(c) && ptrOf(c).endsWith("/scale")))) continue;
            // confined to the check side (a real viewer culls the X plate too; the unit-test oracle needs the X as the yardstick)
            const node = isPtr(c) ? Number(/^\/nodes\/(\d+)\//.exec(ptrOf(c))![1]) : c.target.node;
            if (!String(j.nodes[node].name ?? "").startsWith("check.")) continue;
            const out = a.samplers[c.sampler].output;
            if (done.has(out)) continue;
            done.add(out);
            bin.write(out, readAccessor(j, bufs, out).flatMap((r) => r.map((x, i) => (i === 0 && x < 0 ? 1e-4 : x))));
          }
        bin.commit();
      }
    }),
    STEP_AS_LINEAR((p) => isScale(p)),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR"),
    CUBIC_AS_LINEAR((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_ZERO_TANGENTS((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_UNSCALED((p) => p.interpolation === "CUBICSPLINE")
  ]
});
