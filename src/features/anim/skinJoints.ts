/**
 * Animation_SkinJoints (animation.skinJoints): an ANIMATED skin whose `joints` list is not in hierarchy order and has a transformed non-joint node between
 * two joints (gap-audit row G38, Specification.adoc l.2107, l.2154-2162; the static twin is skin.joints `child-first`). Lockstep oracle (anim/common.ts).
 *
 * Hierarchy: skeleton root R -> joint A -> non-joint node X (translated, rotated, scaled) -> joint B; `skin.joints = [B, A]`, node A has the lower index.
 * The skinned check plate is weighted 100% to JOINTS_0 index 0, which is joint B (the LAST in hierarchy order). The animation moves the TOP of the chain:
 *   target = skeleton   the channel is on R (an ancestor of every joint)
 *   target = joint      the channel is on joint A (the parent joint)
 * so joint B's world matrix is  R(t) * A(t) * X * B  and a viewer must recompute it through the non-joint node X every frame (a stale or partial chain
 * leaves the plate behind). Skin matrix M(t) = world(B, t) * inverse(world(B, bind)); the red X plate follows a dense LINEAR reference of M(t).
 * Mutants: joints numbered by node index (JOINTS_0 = 0 would be joint A), the non-joint node's transform ignored, joint animation ignored, STEP / LINEAR swapped.
 */
import { f32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { matrixToQuat, nodeWorldAt } from "../../oracle/animation";
import { clean, invert, mul, translation } from "../../oracle/mat4";
import { atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs } from "../geom/common";
import { localMat, type Local } from "../geom/skinCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addTrack, CHECK_ANIM_Z, finishPair, getAnimation, PLATE_C, quatZX, segmentTimes, type Track, type V3 } from "./common";
import { LINEAR_AS_STEP, NOT_PLAYED, STEP_AS_LINEAR, animMutant } from "./mutants";

const KEYS = [0, 1, 3];
const DURATION = 3;
const SKEL_T: V3 = [0.04, -0.03, 0];
const A_T: V3 = [0.03, 0.07, 0];
const X_LOCAL: Local = { t: [-0.06, 0.05, 0], r: quatZX(30, 0) as [number, number, number, number], s: [1.3, 0.8, 1] };
const B_T: V3 = [0.05, -0.04, 0];
const DELTA: V3[] = [[-0.2, -0.1, 0], [0.12, 0.12, 0], [0, -0.14, 0]];
const ROT: number[][] = [quatZX(30, 0), quatZX(150, 0), quatZX(-40, 0)];

function track(p: Params, base: V3): Track {
  const interp = p.interpolation as Track["interp"];
  if (p.path === "translation") return { path: "translation", interp, times: KEYS, values: DELTA.map((d) => d.map((x, i) => x + base[i])) };
  return { path: "rotation", interp, times: KEYS, values: ROT };
}
/* eslint-disable @typescript-eslint/no-explicit-any */
const nodeNamed = (j: any, n: string): any => j.nodes.find((x: any) => x.name === n);

export const animationSkinJoints: FeatureModule = registerFeature({
  id: "animation.skinJoints",
  group: "Animation_SkinJoints",
  summary:
    "An animated skin whose `joints` list is child-first (JOINTS_0 = 0 is the deepest joint) with a transformed non-joint node between two joints; the skeleton root or the parent joint is animated (translation / rotation, STEP / LINEAR). Lockstep oracle.",
  axes: [
    { name: "target", values: ["skeleton", "joint"] },
    { name: "path", values: ["translation", "rotation"] },
    { name: "interpolation", values: ["STEP", "LINEAR"] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=rotation",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation", "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR",
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "node.children", "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.animation-skin-joints", "behaviour.skin-joints-arbitrary-order"
  ],
  coverWhere: {
    "animation.channel.target.path=translation": { path: ["translation"] },
    "animation.channel.target.path=rotation": { path: ["rotation"] },
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] }
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const anim = getAnimation(doc);
    const R = doc.push("nodes", { name: "skin.skeleton", translation: SKEL_T, children: [] as number[] });
    const A = doc.push("nodes", { name: "skin.jointA", translation: A_T, children: [] as number[] });
    const X = doc.push("nodes", { name: "skin.between", translation: X_LOCAL.t, rotation: X_LOCAL.r, scale: X_LOCAL.s, children: [] as number[] });
    const B = doc.push("nodes", { name: "skin.jointB", translation: B_T });
    doc.json.nodes[R].children = [A];
    doc.json.nodes[A].children = [X];
    doc.json.nodes[X].children = [B];
    const target = p.target === "skeleton" ? R : A;
    const tr = track(p, p.target === "skeleton" ? SKEL_T : A_T);
    addTrack(doc, anim, target, tr);
    cell.addChild(R);

    // plate authored at the bind pose (the nodes' rest transforms): the skin matrix of joint B is the identity there
    const org = mul(translation([cell.origin[0], cell.origin[1], 0]), localMat({ t: SKEL_T }));
    const bindB = mul(org, mul(localMat({ t: A_T }), mul(localMat(X_LOCAL), localMat({ t: B_T }))));
    const bindA = mul(org, localMat({ t: A_T }));
    const ibm = [invert(bindB), invert(bindA)]; // skin.joints = [B, A]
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
      name: "skin", joints: [B, A], skeleton: R,
      inverseBindMatrices: doc.addAccessor({ bufferView: doc.addView(f32(ibm.flatMap((m) => m.map(clean)))), componentType: CT.f32, count: 2, type: "MAT4" })
    });
    cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));

    finishPair(cell, {
      tested: [{ node: target, tracks: [tr] }],
      duration: DURATION,
      times: this.times!(p),
      displace: false,
      xPaths: [["translation", "rotation"]],
      refAt: (_at, _nodes, t, snap) => {
        const W = nodeWorldAt(snap.json, snap.read, B, t);
        const Wb = nodeWorldAt(snap.json, snap.read, B, 0, { animations: [] });
        const M = mul(W, invert(Wb));
        return [{ translation: [M[12], M[13], M[14]], rotation: matrixToQuat(M) }];
      }
    });
  },
  mutants: [
    animMutant({
      id: "joints-numbered-by-node-index",
      description: "Viewer numbers the joints by node index instead of the order of `skin.joints`: JOINTS_0 = 0 selects joint A (and inverse bind matrix 0 belongs to the wrong node)",
      effective: () => true,
      rewrite: (j) => j.skins.forEach((s: any) => s.joints.sort((a: number, b: number) => a - b))
    }),
    animMutant({
      id: "non-joint-node-transform-ignored",
      description: "Viewer builds a joint's world matrix from its joint ancestors only: the non-joint node between the joints is skipped",
      effective: () => true,
      rewrite: (j) => ["translation", "rotation", "scale", "matrix"].forEach((k) => delete nodeNamed(j, "skin.between")[k])
    }),
    animMutant({
      id: "joint-animation-ignored",
      description: "Viewer ignores animation channels that target joint nodes or their ancestors: the skin stays in its bind pose",
      effective: () => true,
      rewrite: (j) => {
        const skinned = new Set<number>(j.nodes.map((_: unknown, i: number) => i).filter((i: number) => ["skin.skeleton", "skin.jointA", "skin.jointB", "skin.between"].includes(j.nodes[i].name)));
        j.animations.forEach((a: any) => (a.channels = a.channels.filter((c: any) => !skinned.has(c.target.node))));
      }
    }),
    animMutant({
      id: "ignores-skin", description: "Viewer ignores the skin and draws the rigid mesh at its bind pose", effective: () => true,
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin);
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (delete pr.attributes.JOINTS_0, delete pr.attributes.WEIGHTS_0)));
      }
    }),
    STEP_AS_LINEAR((p) => p.interpolation === "STEP"),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR"),
    NOT_PLAYED()
  ]
});
