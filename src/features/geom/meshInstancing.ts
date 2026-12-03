/**
 * Mesh_Instancing (mesh.instancing): ONE mesh instantiated by two nodes (Specification.adoc l.2176: "The same mesh MAY be
 * instantiated by multiple nodes, which MAY specify different transforms, morph weights, and/or skins"; l.2221: the node's
 * `weights` override the mesh's default weights, absent node weights mean the mesh defaults). Engines cache at exactly this
 * joint (geometry, morph influences, skeleton), so any state shared between the instances shows.
 *
 * Two red X plates (0.4 wide) sit side by side; the two instances of the check plate mesh must each cover their own X.
 * `case`:
 *   transform          different node transforms: A translated, B translated + scaled (0.5, 1, 1)
 *   weights-nodes      one POSITION morph target; A.weights = [1], B.weights = [0.5]; no mesh weights
 *   weights-meshDefault mesh.weights = [0.5]; A.weights = [1] overrides, B has none and must use the mesh default (A's override must not leak)
 *   weights-zeroOverride mesh.weights = [1]; A.weights = [0] (an explicit zero overrides, "falsy zero"), B has none and uses 1
 *   skin-vs-rigid      the mesh has JOINTS_0 / WEIGHTS_0: node A has a skin, node B has none (rigid under its own node transform)
 *   two-skins          node A and node B use two different skins of the same mesh (joints on different X plates)
 * gltf-validator warns NODE_SKINNED_MESH_WITHOUT_SKIN on skin-vs-rigid (accepted in src/validate.ts).
 */
import { identity } from "../../oracle/mat4";
import { ATLAS_TL, CHECK_LAYER, CHECK_Z, corners, geomImage, NEAREST_CLAMP, SAMPLES_128, X_LAYER, X_TL } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addPlateMesh, addSkin, gmutant, type V3 } from "./skinCommon";
import type { CellBuilder } from "../../cell/cell";

const W = 0.43; // check plate side
const XS = 0.4; // X plate side
const XA: [number, number] = [-0.22, 0.1];
const XB: [number, number] = [0.22, -0.1];
const DELTA: V3 = [0.1, 0.25, 0];
const CASES = ["transform", "weights-nodes", "weights-meshDefault", "weights-zeroOverride", "skin-vs-rigid", "two-skins"];
/** Effective morph weights of instance A / B and the mesh default, per weights case. */
const WEIGHTS: Record<string, { mesh?: number; a: number; b: number; nodeA: boolean; nodeB: boolean }> = {
  "weights-nodes": { a: 1, b: 0.5, nodeA: true, nodeB: true },
  "weights-meshDefault": { mesh: 0.5, a: 1, b: 0.5, nodeA: true, nodeB: false },
  "weights-zeroOverride": { mesh: 1, a: 0, b: 1, nodeA: true, nodeB: false }
};
const isWeights = (p: Params) => String(p.case).startsWith("weights");
const isSkin = (p: Params) => p.case === "skin-vs-rigid" || p.case === "two-skins";

function xPlate(cell: CellBuilder, name: string, center: [number, number], size: [number, number]): void {
  cell.addQuad({ name, center, size, layer: X_LAYER, material: { name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: X_TL });
}

export const meshInstancing: FeatureModule = registerFeature({
  id: "mesh.instancing",
  group: "Mesh_Instancing",
  summary: "One mesh, two nodes: different transforms, per-node morph weights over the mesh default (incl. explicit zero), skinned on one node and rigid on the other, two skins on one mesh.",
  axes: [{ name: "case", values: CASES }],
  oracle: "occlude",
  covers: [
    "node.mesh", "node.weights", "mesh.weights", "mesh.primitive.targets", "mesh.primitive.targets=POSITION", "node.skin", "skin.joints", "skin.inverseBindMatrices",
    "node.scale", "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.mesh-instancing-transforms", "behaviour.mesh-instancing-weights", "behaviour.node-weights-override-mesh-weights", "behaviour.skin-shared-instances", "behaviour.skin-attributes-without-skin-rigid"
  ],
  coverWhere: {
    "node.weights": { case: ["weights-nodes", "weights-meshDefault", "weights-zeroOverride"] },
    "mesh.weights": { case: ["weights-meshDefault", "weights-zeroOverride"] },
    "mesh.primitive.targets": { case: ["weights-nodes", "weights-meshDefault", "weights-zeroOverride"] },
    "mesh.primitive.targets=POSITION": { case: ["weights-nodes", "weights-meshDefault", "weights-zeroOverride"] },
    "node.skin": { case: ["skin-vs-rigid", "two-skins"] },
    "skin.joints": { case: ["skin-vs-rigid", "two-skins"] },
    "skin.inverseBindMatrices": { case: ["skin-vs-rigid", "two-skins"] },
    "node.scale": { case: ["transform"] },
    "mesh.primitive.attributes=JOINTS_0": { case: ["skin-vs-rigid", "two-skins"] },
    "mesh.primitive.attributes=WEIGHTS_0": { case: ["skin-vs-rigid", "two-skins"] },
    "behaviour.mesh-instancing-transforms": { case: ["transform"] },
    "behaviour.mesh-instancing-weights": { case: ["weights-nodes", "weights-meshDefault", "weights-zeroOverride"] },
    "behaviour.node-weights-override-mesh-weights": { case: ["weights-meshDefault", "weights-zeroOverride"] },
    "behaviour.skin-shared-instances": { case: ["skin-vs-rigid", "two-skins"] },
    "behaviour.skin-attributes-without-skin-rigid": { case: ["skin-vs-rigid"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    const sizeB: [number, number] = p.case === "transform" ? [XS / 2, XS] : [XS, XS];
    xPlate(cell, "x.plate.a", XA, [XS, XS]);
    xPlate(cell, "x.plate.b", XB, sizeB);
    const plate = corners(W, 0).map((c) => [...c]);
    const nodes: number[] = [];
    if (p.case === "transform") {
      const mesh = addPlateMesh(cell, { positions: plate });
      nodes.push(doc.push("nodes", { name: "check.a", mesh, translation: [XA[0], XA[1], CHECK_Z] }));
      nodes.push(doc.push("nodes", { name: "check.b", mesh, translation: [XB[0], XB[1], CHECK_Z], scale: [0.5, 1, 1] }));
      nodes.forEach((n) => cell.addChild(n));
    } else if (isWeights(p)) {
      const w = WEIGHTS[p.case as string];
      const mesh = addPlateMesh(cell, { positions: plate, targets: [plate.map(() => [...DELTA])], ...(w.mesh !== undefined ? { weightsDefault: [w.mesh] } : {}) });
      const at = (x: [number, number], eff: number): V3 => [x[0] - eff * DELTA[0], x[1] - eff * DELTA[1], CHECK_Z];
      nodes.push(doc.push("nodes", { name: "check.a", mesh, translation: at(XA, w.a), ...(w.nodeA ? { weights: [w.a] } : {}) }));
      nodes.push(doc.push("nodes", { name: "check.b", mesh, translation: at(XB, w.b), ...(w.nodeB ? { weights: [w.b] } : {}) }));
      nodes.forEach((n) => cell.addChild(n));
    } else {
      // skinned instance(s): world = joint world * plate; the skeleton root carries the plate's centre (IBM = identity)
      const vj = [[0], [0], [0], [0]];
      const vw = [[1], [1], [1], [1]];
      const mesh = addPlateMesh(cell, { positions: plate, joints: vj, weights: vw });
      const kitA = addSkin(cell, { skel: { t: [XA[0], XA[1], CHECK_Z] }, joints: [{}], ibm: [identity()], skeletonSet: true, name: "skin" });
      nodes.push(doc.push("nodes", { name: "check.a", mesh, skin: kitA.skin }));
      cell.addRoot(nodes[0]);
      if (p.case === "two-skins") {
        const kitB = addSkin(cell, { skel: { t: [XB[0], XB[1], CHECK_Z] }, joints: [{}], ibm: [identity()], skeletonSet: true, name: "skin2" });
        nodes.push(doc.push("nodes", { name: "check.b", mesh, skin: kitB.skin }));
        cell.addRoot(nodes[1]);
      } else {
        nodes.push(doc.push("nodes", { name: "check.b", mesh, translation: [XB[0], XB[1], CHECK_Z] })); // rigid: no skin
        cell.addChild(nodes[1]);
      }
    }
    const marker = (id: string, center: [number, number], size: [number, number]) =>
      cell.addMarker({ id, oracle: "occlude", box: cell.boxOf(center, size, CHECK_LAYER), expected: "green", samplePoints: SAMPLES_128 });
    marker("check.a", XA, [W, W]);
    marker("check.b", XB, [p.case === "transform" ? W / 2 : W, W]);
  },
  mutants: [
    gmutant({
      id: "instances-share-first-transform",
      description: "Viewer gives every instance of a mesh the first instance's node transform",
      effective: (p) => p.case === "transform",
      rewrite: (j) => {
        const [a, b] = checkNodes(j);
        for (const k of ["translation", "rotation", "scale", "matrix"]) (a[k] === undefined ? delete b[k] : (b[k] = structuredClone(a[k])));
      }
    }),
    gmutant({
      id: "instances-share-first-weights",
      description: "Viewer shares the first instance's morph weights with every instance of the mesh",
      effective: (p) => isWeights(p),
      rewrite: (j) => {
        const [a, b] = checkNodes(j);
        b.weights = structuredClone(a.weights);
      }
    }),
    gmutant({
      id: "instances-share-last-weights",
      description: "Viewer lets the last instance's morph weights (or the mesh defaults) win for every instance of the mesh",
      effective: (p) => isWeights(p),
      rewrite: (j) => {
        const [a, b] = checkNodes(j);
        a.weights = structuredClone(b.weights ?? j.meshes[b.mesh].weights ?? [0]);
      }
    }),
    gmutant({
      id: "ignores-node-weights",
      description: "Viewer ignores node.weights (uses the mesh's default weights, or zeros)",
      effective: (p) => isWeights(p),
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    gmutant({
      id: "ignores-mesh-weights",
      description: "Viewer ignores mesh.weights on instances that carry no node weights",
      effective: (p) => p.case === "weights-meshDefault" || p.case === "weights-zeroOverride",
      rewrite: (j) => j.meshes.forEach((m: any) => delete m.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    gmutant({
      id: "instances-share-first-skin",
      description: "Viewer binds every instance of the mesh to the first instance's skin (skinned state shared between instances)",
      effective: (p) => isSkin(p),
      rewrite: (j) => {
        const [a, b] = checkNodes(j);
        b.skin = a.skin;
      }
    }),
    gmutant({
      id: "instances-share-last-skin",
      description: "Viewer lets the last instance's skin (or its absence) win for every instance of the mesh",
      effective: (p) => isSkin(p),
      rewrite: (j) => {
        const [a, b] = checkNodes(j);
        if (b.skin === undefined) delete a.skin;
        else a.skin = b.skin;
      }
    }),
    gmutant({
      id: "ignores-skin",
      description: "Viewer ignores skins: both instances are rigid under their node transforms",
      effective: (p) => isSkin(p),
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.skin) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const checkNodes = (j: any): [any, any] => [j.nodes.find((n: any) => n.name === "check.a"), j.nodes.find((n: any) => n.name === "check.b")];
