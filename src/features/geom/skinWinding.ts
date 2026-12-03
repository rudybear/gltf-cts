/**
 * Skin_Winding (skin.winding): the winding order of a SKINNED primitive follows the determinant of the global transform of
 * the node named by `skin.skeleton`, or, without `skeleton`, of the lowest common ancestor of the skin's joints
 * (Specification.adoc l.2254-2257). The instantiating node's own transform and determinant play no part (l.2261). A mesh whose
 * primitives carry JOINTS_0 / WEIGHTS_0 but whose node has NO `skin` is not skinned: the attributes are ignored and the node's
 * determinant decides (l.2205). Sample-Assets issue #312 (glTF issue #2695) asks for exactly these six node / joint
 * negative-scale combinations; the cells below cover them and add `skeleton` set vs unset and two joints under a common parent.
 *
 * The plate is SINGLE-SIDED and authored so that it is front-facing under the spec rule: the skin matrices are the identity at
 * the bind pose (inverse bind matrix = inverse of the joint's bind world, mirrored or not), so the plate's vertices are simply
 * the target square, and the index order is reversed exactly when the rule's determinant is negative. A viewer that takes the
 * winding from another node culls the plate and the red X shows.
 *
 * axes:  instance     skinned (node has `skin`) | rigid (mesh has JOINTS_0 / WEIGHTS_0, node has no `skin`)
 *        meshNode     pos | neg: the instantiating node's scale.x is +1 / -1 (skinned: ignored by the spec; rigid: the rule)
 *        jointMirror  none | joint | root | both: scale.x = -1 on joint 0 (local) and / or on the skeleton root (its parent)
 *        skeleton     set | unset (skin.skeleton = the root)
 *        joints       1 | 2 (two sibling joints: the lowest common ancestor is the root, not a joint)
 * Rule node: skeleton set -> root; unset -> the joint itself for one joint (#312: "a skin object that has a single joint
 * node"), the root for two joints.
 * gltf-validator warns NODE_SKINNED_MESH_WITHOUT_SKIN on the rigid cells and NODE_SKINNED_MESH_LOCAL_TRANSFORMS on skinned
 * cells with a mirrored mesh node; both are accepted in src/validate.ts (the node transform of a skinned mesh is ignored).
 */
import { invert, mul, transformPoint, type Mat4 } from "../../oracle/mat4";
import { addCheckMarker, addXPlate, corners } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addPlateMesh, addSkin, gmutant, localMat, originMat, reverseCheckIndices, trsOf, type Local } from "./skinCommon";

const MIRROR: [number, number, number] = [-1, 1, 1];
const SKEL_T: [number, number, number] = [0.1, -0.05, 0];
const J_T: [number, number, number][] = [[0.25, 0.15, 0], [-0.2, 0.1, 0]];
const RIGID_T: [number, number, number] = [0.12, -0.08, 0];

const skinned = (p: Params) => p.instance === "skinned";
const rootMirror = (p: Params) => p.jointMirror === "root" || p.jointMirror === "both";
const jointMirror = (p: Params) => p.jointMirror === "joint" || p.jointMirror === "both";
const sign = (neg: boolean): 1 | -1 => (neg ? -1 : 1);
/** Sign of the determinant the spec rule reads. */
export function ruleSign(p: Params): 1 | -1 {
  if (!skinned(p)) return sign(p.meshNode === "neg");
  const dRoot = sign(rootMirror(p));
  const dJoint0 = sign(rootMirror(p) !== jointMirror(p));
  return p.skeleton === "set" ? dRoot : p.joints === 1 ? dJoint0 : dRoot;
}

/** Winding mutants are baked: a viewer that reads the winding from the wrong node is a correct viewer rendering the plate with its index order reversed whenever the two signs differ. */
function windingMutant(id: string, description: string, broken: (p: Params) => number | undefined) {
  const differs = (p: Params) => {
    const b = broken(p);
    return b !== undefined && b !== ruleSign(p);
  };
  return gmutant({ id, description, effective: differs, rewrite: (j, p) => differs(p) && reverseCheckIndices(j) });
}

export const skinWinding: FeatureModule = registerFeature({
  id: "skin.winding",
  group: "Skin_Winding",
  summary: "Winding of single-sided skinned primitives: the determinant of the skeleton node or of the joints' lowest common ancestor decides (issue #312); skin attributes without a skin are rigid.",
  axes: [
    { name: "instance", values: ["skinned", "rigid"] },
    { name: "meshNode", values: ["pos", "neg"] },
    { name: "jointMirror", values: ["none", "joint", "root", "both"] },
    { name: "skeleton", values: ["unset", "set"] },
    { name: "joints", values: [1, 2] }
  ],
  valid(p) {
    if (p.instance === "rigid") return p.jointMirror === "none" && p.skeleton === "unset" && p.joints === 1 ? true : "a rigid instance has no skin: joint axes do not apply";
    if (p.joints === 2) return p.skeleton === "unset" && (p.jointMirror === "joint" || p.jointMirror === "root") ? true : "two joints: only the lowest-common-ancestor cases";
    return true;
  },
  oracle: "occlude",
  covers: [
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "node.scale",
    "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.skin-winding-from-skeleton-determinant", "behaviour.skin-winding-from-lca-determinant",
    "behaviour.skin-winding-ignores-mesh-node", "behaviour.skin-attributes-without-skin-rigid", "behaviour.negative-determinant-winding"
  ],
  coverWhere: {
    "node.skin": { instance: ["skinned"] },
    "skin.joints": { instance: ["skinned"] },
    "skin.inverseBindMatrices": { instance: ["skinned"] },
    "skin.skeleton": { instance: ["skinned"], skeleton: ["set"] },
    "mesh.primitive.attributes=JOINTS_0": { instance: ["skinned"] },
    "mesh.primitive.attributes=WEIGHTS_0": { instance: ["skinned"] },
    "behaviour.skinning-joint-matrices": { instance: ["skinned"] },
    "behaviour.skin-winding-from-skeleton-determinant": { instance: ["skinned"], skeleton: ["set"] },
    "behaviour.skin-winding-from-lca-determinant": { instance: ["skinned"], skeleton: ["unset"] },
    "behaviour.skin-winding-ignores-mesh-node": { instance: ["skinned"], meshNode: ["neg"] },
    "behaviour.skin-attributes-without-skin-rigid": { instance: ["rigid"] },
    "behaviour.negative-determinant-winding": { instance: ["rigid"], meshNode: ["neg"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
    const vj = p.joints === 2 ? [[0], [1], [1], [0]] : [[0], [0], [0], [0]];
    const vw = [[1], [1], [1], [1]];
    const meshNodeLocal: Local = p.meshNode === "neg" ? { s: MIRROR } : {};
    if (skinned(p)) {
      const nj = p.joints as number;
      const kit = addSkin(cell, {
        skel: { t: SKEL_T, ...(rootMirror(p) ? { s: MIRROR } : {}) },
        joints: J_T.slice(0, nj).map((t, i): Local => ({ t, ...(i === 0 && jointMirror(p) ? { s: MIRROR } : {}) })),
        skeletonSet: p.skeleton === "set"
      });
      // identity skin matrices at the bind pose: the plate's vertices are the world-space target
      const mesh = addPlateMesh(cell, { positions: target, joints: vj, weights: vw, reverse: ruleSign(p) < 0 });
      const node: Record<string, unknown> = { name: "check.skinned", mesh, skin: kit.skin, ...trsOf(meshNodeLocal) };
      cell.addRoot(doc.push("nodes", node));
    } else {
      const local: Local = { t: RIGID_T, ...(p.meshNode === "neg" ? { s: MIRROR } : {}) };
      const world: Mat4 = mul(originMat(cell), localMat(local));
      const positions = target.map((c) => transformPoint(invert(world), c));
      const mesh = addPlateMesh(cell, { positions, joints: vj, weights: vw, reverse: ruleSign(p) < 0 });
      cell.addChild(doc.push("nodes", { name: "check.rigid", mesh, ...trsOf(local) })); // no `skin`
    }
    addCheckMarker(cell);
  },
  mutants: [
    windingMutant("winding-from-mesh-node", "Viewer takes the winding of a skinned primitive from the instantiating node's determinant (the spec: the skeleton node / the joints' common ancestor)", (p) =>
      skinned(p) ? sign(p.meshNode === "neg") : undefined),
    windingMutant("winding-never-flipped", "Viewer never reverses the winding of skinned primitives (always counter-clockwise front faces)", (p) => (skinned(p) ? 1 : undefined)),
    windingMutant("winding-always-flipped", "Viewer always reverses the winding of skinned primitives", (p) => (skinned(p) ? -1 : undefined)),
    windingMutant("winding-ignores-skeleton", "Viewer ignores `skin.skeleton` and always uses the first joint's determinant", (p) =>
      skinned(p) && p.skeleton === "set" ? sign(rootMirror(p) !== jointMirror(p)) : undefined),
    windingMutant("winding-from-first-joint", "Viewer takes the winding from joint 0 instead of the joints' lowest common ancestor", (p) =>
      skinned(p) && p.skeleton === "unset" ? sign(rootMirror(p) !== jointMirror(p)) : undefined),
    windingMutant("negative-determinant-ignored", "Viewer ignores the node determinant for a rigid mesh (skin attributes without a skin)", (p) => (!skinned(p) ? 1 : undefined)),
    gmutant({
      id: "skin-attributes-make-it-skinned",
      description: "Viewer treats a primitive with JOINTS_0 / WEIGHTS_0 as skinned although its node has no skin: node transform ignored, skinned winding rule",
      effective: (p) => !skinned(p),
      rewrite: (j, p) => {
        if (skinned(p)) return;
        for (const n of j.nodes) {
          if (n.mesh === undefined || n.skin !== undefined || j.meshes[n.mesh].primitives[0].attributes.JOINTS_0 === undefined) continue;
          for (const k of ["translation", "rotation", "scale", "matrix"]) delete n[k];
        }
      }
    })
  ]
});
