/**
 * Skin_MorphOrder (skin.morphOrder): morph target displacements are applied BEFORE skinning and node transforms
 * (Specification.adoc l.2005: "Displacements for POSITION, NORMAL, and TANGENT attributes are applied before any
 * transformation matrices affecting the mesh vertices, such as skinning or node transforms").
 *
 * One skinned plate with one POSITION morph target. A joint is rotated and / or scaled away from its bind pose, so the
 * vertex's blended skin matrix S has a non-identity linear part. The final position is S (P + w d). The plate is authored
 * so that this lands on the red X: P = S^-1 C - w d for the target corner C. A viewer that skins first and then adds the
 * (unskinned) delta gets S P + w d = C + (I - S_lin) w d, which is displaced by a rotation / scale of the delta.
 *
 * axes: skinMatrix   rotate | scale | both: joint 0 (and joint 1) rotated / scaled relative to the bind pose (POSE)
 *       joints       1 | 2 (vertices BR, TR use joint 1, TL blends both)
 *       weightsOn    mesh (mesh.weights) | node (node.weights)
 * The skinned mesh node is a scene root with an identity transform (no validator warning).
 */
import { clean, invert, transformPoint } from "../../oracle/mat4";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { addCheckMarker, addXPlate, corners } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { Bin } from "../anim/mutants";
import { addPlateMesh, addSkin, gmutant, blend, linear3, skinMatrices, trsOf, type Local, type V3, type V4 } from "./skinCommon";

const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const SKEL_T: V3 = [0.1, -0.05, 0];
const J_T: V3[] = [[0.25, 0.15, 0], [-0.2, 0.1, 0]];
const POSED_J1: V3 = [-0.15, 0.06, 0];
const DELTA: V3 = [1, 0.7, 0];
const W = 0.5;
/** Pose of joint 0 / joint 1 relative to the bind pose, chosen so that the wrong order displaces every vertex (also the blended one) by at least 0.2 units (checked numerically when the numbers were picked). */
const POSE: Record<string, { r?: V4; s?: V3 }[]> = {
  rotate: [{ r: qz(70) }, { r: qz(-50) }],
  scale: [{ s: [0.6, 1.5, 1] }, { s: [0.5, 0.5, 1] }],
  both: [{ r: qz(40), s: [1.4, 0.8, 1] }, { r: qz(40), s: [0.5, 1, 1] }]
};

export const skinMorphOrder: FeatureModule = registerFeature({
  id: "skin.morphOrder",
  group: "Skin_MorphOrder",
  summary: "A skinned, morphed plate: the morph delta is applied before skinning (a rotated / scaled joint turns / stretches the delta), one or two joints, default weights on mesh or node.",
  axes: [
    { name: "skinMatrix", values: ["rotate", "scale", "both"] },
    { name: "joints", values: [1, 2] },
    { name: "weightsOn", values: ["mesh", "node"] }
  ],
  oracle: "occlude",
  covers: [
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "mesh.primitive.targets", "mesh.primitive.targets=POSITION", "mesh.weights", "node.weights",
    "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.morph-before-skin", "behaviour.morph-weighted-sum"
  ],
  coverWhere: {
    "mesh.weights": { weightsOn: ["mesh"] },
    "node.weights": { weightsOn: ["node"] },
    "behaviour.morph-weighted-sum": { weightsOn: ["mesh", "node"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const nj = p.joints as number;
    const poses = POSE[p.skinMatrix as string];
    const bind: Local[] = J_T.slice(0, nj).map((t) => ({ t }));
    const posed: Local[] = bind.map((b, i) => ({ t: i === 0 ? b.t : POSED_J1, ...poses[i] }));
    const kit = addSkin(cell, { skel: { t: SKEL_T }, joints: posed, bind, skeletonSet: true });
    const vj = nj === 2 ? [[0], [1], [1], [0, 1]] : [[0], [0], [0], [0]];
    const vw = nj === 2 ? [[1], [1], [1], [0.5, 0.5]] : [[1], [1], [1], [1]];
    const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
    // S (P + w d) = C  =>  P = S^-1 C - w d
    const positions = target.map((c, i) => transformPoint(invert(blend(kit.N, vj[i], vw[i])), c).map((x, k) => Math.fround(clean(x - W * DELTA[k]))));
    const mesh = addPlateMesh(cell, {
      positions, joints: vj, weights: vw, targets: [target.map(() => [...DELTA])], ...(p.weightsOn === "mesh" ? { weightsDefault: [W] } : {})
    });
    const node: Record<string, unknown> = { name: "check.skinned", mesh, skin: kit.skin, ...trsOf({}) };
    if (p.weightsOn === "node") node.weights = [W];
    cell.addRoot(doc.push("nodes", node));
    addCheckMarker(cell);
  },
  mutants: [
    gmutant({
      id: "morph-after-skinning",
      description: "Viewer skins the base mesh first and adds the morph displacement afterwards (the spec: displacements are applied before skinning)",
      effective: () => true,
      // baked: S P + w d  =  S (P + w d')  with  d' = lin(S)^-1 d, per vertex
      rewrite: (j) => {
        const bin = new Bin(j);
        for (const n of j.nodes) {
          if (n.skin === undefined || n.mesh === undefined) continue;
          const N = skinMatrices(j, n.skin);
          for (const pr of j.meshes[n.mesh].primitives) {
            const bufs = loadBuffers(j);
            const J = readAccessor(j, bufs, pr.attributes.JOINTS_0);
            const Wt = readAccessor(j, bufs, pr.attributes.WEIGHTS_0);
            for (const t of pr.targets ?? []) {
              const d = readAccessor(j, bufs, t.POSITION);
              const out = d.map((v, i) => {
                const S = new Array<number>(16).fill(0);
                for (let k = 0; k < 4; k++) if (Wt[i][k]) N[J[i][k]].forEach((x, m) => (S[m] += Wt[i][k] * x));
                return transformPoint(invert(linear3(S)), v);
              });
              bin.write(t.POSITION, out.flat());
              const a = j.accessors[t.POSITION];
              a.min = [0, 1, 2].map((c) => Math.min(...out.map((v) => v[c])));
              a.max = [0, 1, 2].map((c) => Math.max(...out.map((v) => v[c])));
            }
          }
        }
        bin.commit();
      }
    }),
    gmutant({
      id: "ignores-morph-targets",
      description: "Viewer ignores morph targets on a skinned mesh (and with them the default weights)",
      effective: () => true,
      rewrite: (j) => {
        j.meshes.forEach((m: any) => (m.primitives.forEach((pr: any) => delete pr.targets), delete m.weights)); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.nodes.forEach((n: any) => delete n.weights); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    gmutant({
      id: "ignores-skin",
      description: "Viewer ignores the skin and draws the morphed rigid mesh (invisible where the inverse of a pure scale happens to cover the X anyway: not claimed there)",
      effective: (p: Params) => p.skinMatrix !== "scale",
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (delete pr.attributes.JOINTS_0, delete pr.attributes.WEIGHTS_0))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    gmutant({
      id: "ignores-node-weights",
      description: "Viewer ignores node.weights of a skinned mesh (uses mesh.weights, or zeros)",
      effective: (p: Params) => p.weightsOn === "node",
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
