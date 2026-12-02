/**
 * Animation_Skin (animation.skin): animated joints of a skinned plate.
 *
 * The check plate is a skinned quad (one joint, weight 1; vertices authored at the bind pose so it lands on the
 * origin when every joint matrix is the identity). Its skin matrix is M(t) = world(J, t) * inverse(world(J, bind)).
 * The red X plate is a plain node driven by dense LINEAR translation + rotation channels equal to M(t) (computed by
 * the CPU evaluator from the same joint channels): lockstep, see ./common.ts. A rotating joint sits off the plate's
 * centre, so the plate orbits it (translation + rotation). `target` is the joint itself or its parent (the skeleton
 * root: "targets transforms of the nodes used as joints or ancestors of those nodes").
 *
 * Spec (Specification.adoc): animation of skinned meshes through joint nodes or their ancestors l.3096; skin matrices
 * (Skins section, `behaviour.skinning-joint-matrices`). The skinned mesh node is a scene root with an identity
 * transform (see skinStatic.ts). Key times 0, 1, 3 as in animation.trs.
 */
import { u8 } from "../../builder/bytes";
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { matrixToQuat, nodeWorldAt } from "../../oracle/animation";
import { clean, invert, mul, translation } from "../../oracle/mat4";
import { addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import {
  addTrack, CHECK_ANIM_Z, finishPair, getAnimation, PLATE_C, quatZX, segmentTimes, type Track, type V3
} from "./common";
import {
  CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, LINEAR_AS_STEP, NOT_PLAYED, STEP_AS_LINEAR, animMutant
} from "./mutants";

void addXPlate;
const SKEL_T: V3 = [0.04, -0.03, 0];
const J_T: V3 = [0.03, 0.07, 0];
const KEYS = [0, 1, 3];
const DURATION = 3;
const DELTA: V3[] = [[-0.2, -0.1, 0], [0.12, 0.12, 0], [0, -0.14, 0]];
const DELTA_TAN = { tanIn: [[0, 0, 0], [0.4, 0.2, 0], [0.2, 0.3, 0]], tanOut: [[0.1, 0.7, 0], [0.4, -0.6, 0], [0, 0, 0]] };
const ROT: number[][] = [quatZX(30, 0), quatZX(150, 0), quatZX(-40, 0)];
const ROT_TAN = {
  tanIn: ROT.map((v, k) => v.map((x, i) => (k === 0 ? 0 : 0.8 * (x - ROT[k - 1][i])))),
  tanOut: ROT.map((v, k) => v.map((x, i) => (k === ROT.length - 1 ? 0 : 0.7 * (ROT[k + 1][i] - x))))
};

function track(p: Params, base: V3): Track {
  const interp = p.interpolation as Track["interp"];
  const cubic = interp === "CUBICSPLINE";
  if (p.path === "translation") return { path: "translation", interp, times: KEYS, values: DELTA.map((d) => d.map((x, i) => x + base[i])), ...(cubic ? DELTA_TAN : {}) };
  return { path: "rotation", interp, times: KEYS, values: ROT, ...(cubic ? ROT_TAN : {}) };
}

export const animationSkin: FeatureModule = registerFeature({
  id: "animation.skin",
  group: "Animation_Skin",
  summary:
    "Animated joints of a skinned plate: translation or rotation of a joint node or of its parent (the skeleton root), STEP / LINEAR / CUBICSPLINE. The skinned check plate follows the joint matrices; the X plate follows a dense LINEAR reference of the same matrices.",
  axes: [
    { name: "target", values: ["joint", "ancestor"] },
    { name: "path", values: ["translation", "rotation"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=rotation",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation",
    "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.animation-skin-joints", "behaviour.animation-interpolation-math", "behaviour.animation-cubic-tangents"
  ],
  coverWhere: {
    "animation.channel.target.path=translation": { path: ["translation"] },
    "animation.channel.target.path=rotation": { path: ["rotation"] },
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "animation.sampler.interpolation=CUBICSPLINE": { interpolation: ["CUBICSPLINE"] },
    "behaviour.animation-cubic-tangents": { interpolation: ["CUBICSPLINE"] }
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const anim = getAnimation(doc);
    const jointNode = doc.push("nodes", { name: "skin.joint", translation: J_T });
    const skel = doc.push("nodes", { name: "skin.skeleton", translation: SKEL_T, children: [jointNode] });
    const target = p.target === "joint" ? jointNode : skel;
    const tr = track(p, p.target === "joint" ? J_T : SKEL_T);
    addTrack(doc, anim, target, tr);
    cell.addChild(skel);

    // skinned plate, authored at the bind pose (joint rest transforms): skin matrix = world(J) * IBM = identity there
    const bind = mul(translation([cell.origin[0], cell.origin[1], 0]), mul(translation(SKEL_T), translation(J_T)));
    const ibm = invert(bind);
    const q = corners(PLATE_C[0], CHECK_ANIM_Z, PLATE_C[1]).map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
    const b = bounds(q);
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(q.flat(), b.min, b.max),
      NORMAL: doc.addFloats(Array.from({ length: 4 }, () => [0, 0, 1]).flat(), "VEC3"),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()),
      JOINTS_0: doc.addAccessor({ bufferView: doc.addView(u8(new Array(16).fill(0)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" }),
      WEIGHTS_0: doc.addFloats(Array.from({ length: 4 }, () => [1, 0, 0, 0]).flat(), "VEC4")
    };
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4 }]
    });
    const skin = doc.push("skins", {
      name: "skin", joints: [jointNode], skeleton: skel,
      inverseBindMatrices: doc.addAccessor({ bufferView: doc.addView(f32(ibm.map(clean))), componentType: CT.f32, count: 1, type: "MAT4" })
    });
    cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));

    finishPair(cell, {
      tested: [{ node: target, tracks: [tr] }],
      duration: DURATION,
      times: this.times!(p),
      displace: false,
      xPaths: [["translation", "rotation"]],
      refAt: (_at, _nodes, t, snap) => {
        const W = nodeWorldAt(snap.json, snap.read, jointNode, t);
        const Wb = nodeWorldAt(snap.json, snap.read, jointNode, 0, { animations: [] });
        const M = mul(W, invert(Wb));
        return [{ translation: [M[12], M[13], M[14]], rotation: matrixToQuat(M) }];
      }
    });
  },
  mutants: [
    animMutant({
      id: "joint-animation-ignored",
      description: "Viewer ignores animation channels that target joint nodes (or their ancestors): the skin stays in its bind pose",
      effective: () => true,
      rewrite: (j) => {
        const parent = new Map<number, number>();
        j.nodes.forEach((n: any, i: number) => (n.children ?? []).forEach((c: number) => parent.set(c, i))); // eslint-disable-line @typescript-eslint/no-explicit-any
        const skinned = new Set<number>();
        for (const s of j.skins ?? []) for (const jn of s.joints) for (let n: number | undefined = jn; n !== undefined; n = parent.get(n)) skinned.add(n);
        j.animations.forEach((a: any) => (a.channels = a.channels.filter((c: any) => !skinned.has(c.target.node)))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    animMutant({
      id: "ignores-skin",
      description: "Viewer ignores the skin and draws the rigid mesh at its bind pose",
      effective: () => true,
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (delete pr.attributes.JOINTS_0, delete pr.attributes.WEIGHTS_0))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    STEP_AS_LINEAR((p) => p.interpolation === "STEP"),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR"),
    CUBIC_AS_LINEAR((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_ZERO_TANGENTS((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_UNSCALED((p) => p.interpolation === "CUBICSPLINE"),
    NOT_PLAYED()
  ]
});
