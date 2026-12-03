/**
 * Skin_MeshNode (skin.meshNode): a skinned primitive ignores the transform of the node that instantiates it, and of the
 * node's ancestors (Specification.adoc l.2261: "A skinned mesh primitive does not use the global transform of the node
 * that instantiates the mesh"; l.2281-2287 example: rotation of node 1 and scale of node 2 are ignored; Sample-Assets
 * issue #263). The l.993 note adds that a skinned mesh must not be optimised away because its node (or an ancestor) has
 * zero scale unless every joint is scaled to zero.
 *
 * The skin is the two-joint skin of skin.static (non-trivial joint transforms, inverse bind matrices and weights); the
 * plate is authored so that, with the mesh node's transform IGNORED, it lands on the red X. The mesh node (and/or its
 * parent) carries a transform that would move the plate away from the X if a viewer applied it. `placement`:
 *   rootTrs          scene root with translation + rotation + non-uniform scale
 *   matrix           scene root with the same transform given as `matrix`
 *   parent           identity mesh node under a transformed parent (translation + rotation + scale)
 *   underJoint       identity mesh node as a child of one of the skin's joints
 *   zeroScale        scene root with scale (0,0,0): still drawn (l.993)
 *   parentZeroScale  identity mesh node under a parent with scale (0,0,0): still drawn
 * gltf-validator warns on exactly these (NODE_SKINNED_MESH_LOCAL_TRANSFORMS / NODE_SKINNED_MESH_NON_ROOT): the warnings
 * are accepted in src/validate.ts, the assets are valid.
 */
import { clean, invert, mul, scaling, translation, transformPoint, type Mat4 } from "../../oracle/mat4";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { addCheckMarker, addXPlate, corners } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";
import { Bin } from "../anim/mutants";
import { addPlateMesh, addSkin, gmutant, blend, localMat, parentMap, R90, trsOf, worldOf, type Local, type V4 } from "./skinCommon";

const SKEL: Local = { t: [0.1, -0.05, 0] };
const JOINTS: Local[] = [{ t: [0.25, 0.15, 0] }, { t: [-0.2, 0.1, 0], r: R90 }];
const IBM: Mat4[] = [translation([-0.1, 0.05, 0]), scaling([1.25, 0.8, 1])];
const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const MESH_NODE: Local = { t: [0.3, -0.2, 0.1], r: qz(35), s: [1.5, 0.7, 1] };
const PARENT: Local = { t: [-0.35, 0.25, 0], r: qz(-60), s: [0.6, 1.4, 1] };
const ZERO: Local = { s: [0, 0, 0] };

const PLACEMENTS = ["rootTrs", "matrix", "parent", "underJoint", "zeroScale", "parentZeroScale"];

export const skinMeshNode: FeatureModule = registerFeature({
  id: "skin.meshNode",
  group: "Skin_MeshNode",
  summary: "A skinned primitive ignores the transform of its mesh node and of that node's ancestors: root TRS / matrix, transformed parent, child of a joint, zero scale (still drawn).",
  axes: [{ name: "placement", values: PLACEMENTS }],
  oracle: "occlude",
  covers: [
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "node.matrix", "node.scale",
    "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.skin-ignores-mesh-node-transform", "behaviour.skin-zero-scale-not-culled"
  ],
  coverWhere: {
    "node.matrix": { placement: ["matrix"] },
    "node.scale": { placement: ["rootTrs", "parent", "zeroScale", "parentZeroScale"] },
    "behaviour.skin-zero-scale-not-culled": { placement: ["zeroScale", "parentZeroScale"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const kit = addSkin(cell, { skel: SKEL, joints: JOINTS, ibm: IBM, skeletonSet: true });
    const vj = [[0], [1], [1], [0, 1]];
    const vw = [[1], [1], [1], [0.5, 0.5]];
    const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
    const local = target.map((c, i) => transformPoint(invert(blend(kit.N, vj[i], vw[i])), c).map((x) => Math.fround(clean(x))));
    const mesh = addPlateMesh(cell, { positions: local, joints: vj, weights: vw });
    const node: Record<string, unknown> = { name: "check.skinned", mesh, skin: kit.skin };
    const parentNode = (l: Local) => doc.push("nodes", { name: "skin.parent", ...trsOf(l), children: [] as number[] });
    switch (p.placement) {
      case "rootTrs":
        Object.assign(node, trsOf(MESH_NODE));
        cell.addRoot(doc.push("nodes", node));
        break;
      case "matrix":
        node.matrix = localMat(MESH_NODE).map(clean);
        cell.addRoot(doc.push("nodes", node));
        break;
      case "parent":
      case "parentZeroScale": {
        const par = parentNode(p.placement === "parent" ? PARENT : ZERO);
        doc.json.nodes[par].children = [doc.push("nodes", node)];
        cell.addChild(par);
        break;
      }
      case "underJoint":
        (doc.json.nodes[kit.joints[1]].children ??= []).push(doc.push("nodes", node));
        break;
      default: // zeroScale
        Object.assign(node, trsOf(ZERO));
        cell.addRoot(doc.push("nodes", node));
    }
    addCheckMarker(cell);
  },
  mutants: [
    gmutant({
      id: "mesh-node-transform-applied",
      description: "Viewer applies the skinned mesh node's global transform on top of the skin matrices (the spec says it is ignored)",
      effective: () => true,
      // baked: world' = nodeWorld * N  <=>  inverseBindMatrix' = inverse(joint world) * nodeWorld * joint world * inverseBindMatrix
      rewrite: (j) => {
        const bin = new Bin(j);
        const parent = parentMap(j);
        for (const [i, n] of j.nodes.entries()) {
          if (n.skin === undefined) continue;
          const sk = j.skins[n.skin];
          const nodeWorld = worldOf(j, i, parent);
          const old = readAccessor(j, loadBuffers(j), sk.inverseBindMatrices);
          bin.write(sk.inverseBindMatrices, sk.joints.flatMap((jn: number, k: number) => {
            const wj = worldOf(j, jn, parent);
            return [invert(wj), nodeWorld, wj, old[k]].reduce((a, b) => mul(a, b));
          }));
        }
        bin.commit();
      },
      evalOptions: { applyMeshNodeToSkinned: true }
    }),
    gmutant({
      id: "zero-scale-node-culled",
      description: "Viewer optimises away a mesh whose node (or an ancestor) has zero scale, although it is skinned (spec l.993: skinned meshes must not use this optimisation)",
      effective: (p) => p.placement === "zeroScale" || p.placement === "parentZeroScale",
      rewrite: (j) => j.nodes.forEach((n: any) => n.skin !== undefined && (delete n.mesh, delete n.skin)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    gmutant({
      id: "ignores-skin",
      description: "Viewer ignores the skin and draws the rigid mesh under the mesh node's transform",
      effective: () => true,
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (delete pr.attributes.JOINTS_0, delete pr.attributes.WEIGHTS_0))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    })
  ]
});
