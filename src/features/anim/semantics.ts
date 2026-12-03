/**
 * Animation_Semantics (animation.semantics): rules of "Applying Animation Data" and the CUBICSPLINE layout that the other animation
 * modules designed around. Lockstep oracle (./common.ts): the red X is driven by dense LINEAR keys resampled from the spec evaluator.
 *
 * Spec (Specification.adoc): CUBICSPLINE element layout l.3236-3241 (the first in-tangent and the last out-tangent "are not used, and
 * thus they SHOULD be zero"), Hermite form l.3466-3470 ("a keyframe's incoming and outgoing derivatives do not have to match"),
 * animatable properties of a node with `matrix` l.3296-3303 (weights stay animatable on a morphed mesh: Sample-Assets #283 (a), glTF#2547),
 * node-less channel l.3305 (ignored) and "used samplers" l.3338, unreferenced properties keep their values l.3354.
 *
 * case=cubicTangents   translation CUBICSPLINE with DIFFERENT in and out tangents at the middle key (so swapped in / out, or one tangent
 *                      used for both sides, takes the other path) and a large garbage value (25) in the two UNUSED tangent slots (first
 *                      in-tangent, last out-tangent). Writing non-zero unused tangents violates a SHOULD of the spec but is valid and
 *                      the only way to see a viewer that reads the wrong slot of the first / last key.
 * case=staticRS        only `translation` is animated; the node's rest rotation (20 degrees) and scale (1.15, 0.9) must stay (l.3354). The X side animates
 *                      all three properties with channels, so a viewer that resets unanimated TRS to identity breaks only the check side.
 * case=staticTS        only rotation animated, rest translation and scale stay.
 * case=staticTR        only scale animated, rest translation and rotation stay.
 * case=nodeless        a second channel WITHOUT target.node (path translation, a sampler with keys up to 10 s and a far-off value) next to the lockstep pair:
 *                      it is ignored and its sampler is not "used" (l.3305, l.3338). The timeline length (loop point) is not judged (loops are unspecified).
 * case=weightsMatrix   weights animated on a node that ALSO has `matrix` (translation + rotation + scale), mesh with two morph targets (#283 (a)).
 * case=weightsTrs      the same node with the equivalent T / R / S properties (control: isolates `matrix` as the cause of a failure).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { mul, rotation, scaling, translation, type Mat4 } from "../../oracle/mat4";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { atlasMaterial, ATLAS_TL, bounds, CHECK_TL, cornerUvs, corners, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addSampler, buildPair, getAnimation, PLATE_C, quatZX, segmentTimes, type Track, type V3, type V4 } from "./common";
import { DX, DY } from "./weights";
import { Bin, NOT_PLAYED, WEIGHTS_IGNORED, animMutant } from "./mutants";

const KEYS = [0, 1, 3];
const DURATION = 3;

const T_VALUES: V3[] = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
/** In and out tangents differ strongly at the middle key; moderate so the spline stays on the backplate. */
const T_TAN = { tanIn: [[0, 0, 0], [0.35, 0.3, 0], [0.2, 0.15, 0]], tanOut: [[0.15, 0.3, 0], [-0.3, -0.35, 0], [0, 0, 0]] };
const JUNK = 25;
const R_REST: V4 = quatZX(20, 0);
const S_REST: V3 = [1.15, 0.9, 1];
const T_REST: V3 = [0.04, -0.03, 0];
const R_VALUES: V4[] = [quatZX(0, 0), quatZX(60, 30), quatZX(130, 0)];
const S_VALUES: V3[] = [[0.85, 1.1, 1], [1.3, 0.85, 1], [0.95, 1.2, 1]];
const W_VALUES = [[0.8, 0.3], [-0.5, 0.9], [0.9, -0.4]];

type Case = "cubicTangents" | "staticRS" | "staticTS" | "staticTR" | "nodeless" | "weightsMatrix" | "weightsTrs";
const caseOf = (p: Params) => p.case as Case;
const isStatic = (p: Params) => caseOf(p).startsWith("static");
const isWeights = (p: Params) => caseOf(p).startsWith("weights");

const lin = (path: "translation" | "rotation" | "scale", values: number[][]): Track => ({ path, interp: "LINEAR", times: KEYS, values });

/** The node's rest TRS in the weights cases (matrix form and its T / R / S equivalent). */
const W_T: V3 = [-0.02, -0.02, 0];
const W_R: V4 = quatZX(10, 0);
const W_S: V3 = [1, 0.85, 1];
const W_MATRIX: Mat4 = mul(translation(W_T), mul(rotation(W_R), scaling(W_S)));

/** Morph plate as in animation.weights: two targets move all four vertices by (DX, 0) and (0, DY). */
function morphPlate(cell: Parameters<FeatureModule["build"]>[1]): number {
  const doc = cell.scene.doc;
  const q = corners(PLATE_C[0], 0, PLATE_C[1]);
  const b = bounds(q);
  const attributes: Record<string, number> = { POSITION: doc.addPositions(q.flat(), b.min, b.max), NORMAL: normalsZ(doc, 4), TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()) };
  const delta = (d: number[]) =>
    doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
  const targets = [[DX, 0, 0], [0, DY, 0]].map((d) => ({ POSITION: delta(d) }));
  return doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets }] });
}

/** M applied to a direction (no translation). */
const dirOf = (m: Mat4, v: number[]): number[] => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];

export const animationSemantics: FeatureModule = registerFeature({
  id: "animation.semantics",
  group: "Animation_Semantics",
  summary:
    "Animation rules the other modules designed around: CUBICSPLINE with different in / out tangents and non-zero unused end tangents, unanimated TRS properties keep their values, a channel without target.node is ignored, weights animate on a node with `matrix`. Lockstep oracle against a dense LINEAR reference.",
  axes: [{ name: "case", values: ["cubicTangents", "staticRS", "staticTS", "staticTR", "nodeless", "weightsMatrix", "weightsTrs"] }],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=rotation", "animation.channel.target.path=scale", "animation.channel.target.path=weights",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation", "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "node.matrix", "mesh.primitive.targets", "behaviour.animation-interpolation-math", "behaviour.animation-cubic-tangents", "behaviour.animation-morph-weights",
    "behaviour.animation-cubic-in-out-differ", "behaviour.animation-cubic-unused-tangents", "behaviour.animation-unanimated-retained",
    "behaviour.animation-channel-without-node", "behaviour.animation-weights-on-matrix-node"
  ],
  coverWhere: {
    "animation.channel.target.path=translation": { case: ["cubicTangents", "staticRS", "nodeless"] },
    "animation.channel.target.path=rotation": { case: ["staticTS"] },
    "animation.channel.target.path=scale": { case: ["staticTR"] },
    "animation.channel.target.path=weights": { case: ["weightsMatrix", "weightsTrs"] },
    "animation.sampler.interpolation=CUBICSPLINE": { case: ["cubicTangents"] },
    "animation.sampler.interpolation=LINEAR": { case: ["staticRS", "staticTS", "staticTR", "nodeless", "weightsMatrix", "weightsTrs"] },
    "node.matrix": { case: ["weightsMatrix"] },
    "mesh.primitive.targets": { case: ["weightsMatrix", "weightsTrs"] },
    "behaviour.animation-cubic-tangents": { case: ["cubicTangents"] },
    "behaviour.animation-morph-weights": { case: ["weightsMatrix", "weightsTrs"] },
    "behaviour.animation-cubic-in-out-differ": { case: ["cubicTangents"] },
    "behaviour.animation-cubic-unused-tangents": { case: ["cubicTangents"] },
    "behaviour.animation-unanimated-retained": { case: ["staticRS", "staticTS", "staticTR"] },
    "behaviour.animation-channel-without-node": { case: ["nodeless"] },
    "behaviour.animation-weights-on-matrix-node": { case: ["weightsMatrix"] }
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const times = this.times!(p);
    const c = caseOf(p);
    if (c === "cubicTangents") {
      buildPair(cell, { chain: [{ name: "leaf", tracks: [{ path: "translation", interp: "CUBICSPLINE", times: KEYS, values: T_VALUES, ...T_TAN, unusedEndTangents: JUNK }] }], duration: DURATION, times });
      return;
    }
    if (isStatic(p)) {
      const animated = c === "staticRS" ? "translation" : c === "staticTS" ? "rotation" : "scale";
      const rest: Record<string, number[]> = { translation: T_REST, rotation: R_REST, scale: S_REST };
      const track = animated === "translation" ? lin("translation", T_VALUES) : animated === "rotation" ? lin("rotation", R_VALUES) : lin("scale", S_VALUES);
      const staticRest = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== animated));
      buildPair(cell, {
        chain: [{ name: "leaf", rest: staticRest, tracks: [track] }],
        duration: DURATION, times,
        // the X side animates every property: a viewer that resets unanimated properties cannot disturb it
        refAt: (at, nodes, t) => [{ ...rest, ...(at(t).get(nodes[0]) ?? {}) }],
        xRest: [{}]
      });
      return;
    }
    if (c === "nodeless") {
      buildPair(cell, { chain: [{ name: "leaf", tracks: [lin("translation", T_VALUES)] }], duration: DURATION, times });
      const doc = cell.scene.doc;
      const anim = getAnimation(doc, 0);
      const s = addSampler(doc, anim, { path: "translation", interp: "LINEAR", times: [0, 10], values: [[0.3, 0.3, 0], [0.35, 0.3, 0]] });
      // right after the test channel (channel 0): the node-less channel sits between the check plate's channel and the X reference's
      anim.channels.splice(1, 0, { sampler: s, target: { path: "translation" } });
      return;
    }
    // weights on a node with matrix (or the equivalent TRS)
    const doc = cell.scene.doc;
    const mesh = morphPlate(cell);
    const matrix = c === "weightsMatrix";
    buildPair(cell, {
      chain: [{ name: "leaf", ...(matrix ? { extra: { matrix: W_MATRIX.map((x) => Math.round(x * 1e9) / 1e9) } } : { rest: { translation: W_T, rotation: W_R, scale: W_S } }), tracks: [{ path: "weights", interp: "LINEAR", times: KEYS, values: W_VALUES }] }],
      checkMesh: mesh, duration: DURATION, times,
      // the morph delta lives in the node's local space: world offset = T + R S (DX w0, DY w1)
      refAt: (at, nodes, t) => {
        const w = at(t).get(nodes[0])?.weights ?? [];
        const d = dirOf(W_MATRIX, [DX * (w[0] ?? 0), DY * (w[1] ?? 0), 0]);
        return [{ translation: [W_T[0] + d[0], W_T[1] + d[1], W_T[2] + d[2]], rotation: W_R, scale: W_S }];
      },
      xRest: [{}]
    });
    void doc;
  },
  mutants: [
    animMutant({
      id: "cubic-in-out-swapped",
      description: "Viewer reads the in- and out-tangent of every key the wrong way round (out, value, in)",
      effective: (p) => caseOf(p) === "cubicTangents",
      rewrite: (j) => swapTangents(j, "all")
    }),
    animMutant({
      id: "cubic-unused-tangents-read",
      description: "Viewer reads the unused first in-tangent as the first key's out-tangent and the unused last out-tangent as the last key's in-tangent (wrong slot at the two ends)",
      effective: (p) => caseOf(p) === "cubicTangents",
      rewrite: (j) => swapTangents(j, "ends")
    }),
    animMutant({
      id: "cubic-single-tangent",
      description: "Viewer uses the key's out-tangent for both sides of the key (ignores that in and out may differ)",
      effective: (p) => caseOf(p) === "cubicTangents",
      rewrite: (j) => swapTangents(j, "outBoth")
    }),
    animMutant({
      id: "unanimated-trs-reset",
      description: "Viewer resets the node properties that no channel animates to the identity (translation 0, rotation 0, scale 1) once the node has any channel",
      effective: (p) => isStatic(p) || caseOf(p) === "weightsTrs",
      rewrite: (j) => {
        const animated = new Map<number, Set<string>>();
        for (const a of j.animations ?? []) for (const c of a.channels) if (c.target.node !== undefined) animated.set(c.target.node, (animated.get(c.target.node) ?? new Set()).add(c.target.path));
        for (const [n, paths] of animated) for (const k of ["translation", "rotation", "scale"]) if (!paths.has(k)) delete j.nodes[n][k];
      }
    }),
    animMutant({
      id: "nodeless-channel-reuses-previous-node",
      description: "Viewer keeps the previous channel's node while parsing: a channel without target.node animates the node of the channel before it",
      effective: (p) => caseOf(p) === "nodeless",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => a.channels.forEach((c: any, i: number) => c.target.node === undefined && i > 0 && (c.target.node = a.channels[i - 1].target.node))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    animMutant({
      id: "nodeless-channel-aborts-animation",
      description: "Viewer drops the whole animation when one channel has no target.node",
      effective: (p) => caseOf(p) === "nodeless",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => a.channels.some((c: any) => c.target.node === undefined) && (a.channels = [])) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    animMutant({
      id: "weights-rejected-on-matrix-node",
      description: "Viewer drops weights channels of nodes that define `matrix` (it thinks a matrix node has no animatable properties)",
      effective: (p) => caseOf(p) === "weightsMatrix",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !(c.target.path === "weights" && j.nodes[c.target.node]?.matrix)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    WEIGHTS_IGNORED(isWeights),
    NOT_PLAYED()
  ]
});

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Patch CUBICSPLINE outputs (blocks in / value / out per key): swap in and out everywhere ("all"), only at the two ends ("ends"), or copy out over in ("outBoth"). */
function swapTangents(j: any, how: "all" | "ends" | "outBoth"): void {
  const bufs = loadBuffers(j);
  const bin = new Bin(j);
  const done = new Set<number>();
  for (const a of j.animations ?? [])
    for (const s of a.samplers) {
      if (s.interpolation !== "CUBICSPLINE" || done.has(s.output)) continue;
      done.add(s.output);
      const rows = readAccessor(j, bufs, s.output);
      const K = j.accessors[s.input].count;
      const flat: number[] = [];
      for (let k = 0; k < K; k++) {
        const [i, v, o] = [rows[3 * k], rows[3 * k + 1], rows[3 * k + 2]];
        if (how === "all") flat.push(...o, ...v, ...i);
        else if (how === "ends") flat.push(...(k === K - 1 ? o : i), ...v, ...(k === 0 ? i : o));
        else flat.push(...(k === 0 ? i : o), ...v, ...o);
      }
      bin.write(s.output, flat);
    }
  bin.commit();
}
