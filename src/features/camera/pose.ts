/**
 * Camera_Pose (camera.pose): `node.camera` and the camera node's transform (Specification.adoc "Cameras", lines 2971-3003).
 *
 * A node with `camera` instantiates the camera. The camera looks down the node's local -Z with +X right and +Y up (2988).
 * The view matrix is derived from the rotation and translation components of the node's GLOBAL matrix (3001); a scale in the
 * camera's ancestry is NOT part of the view (with positive scale factors and no rotation of the camera node inside the scaled frame
 * the rotation is still unambiguous, 2990-2999).
 *
 * VIEW THROUGH THE ASSET'S CAMERA: select glTF camera 0 (manifest `assetCamera`), viewport 300x300 (see Camera_Perspective).
 *
 * The pieces (✓ grid at four depths, red backdrop, red wall behind the camera) are authored in view space and hung under a node
 * whose matrix is exactly the camera's global pose, built through a DIFFERENT path (one matrix) than the camera's own chain of
 * TRS / matrix nodes. They line up only if the viewer composes the chain correctly:
 *   identity      camera node without a transform (reference pose);
 *   translated    translation only;
 *   rotated       translation + a rotation about Y and X (the camera does not look down -Z of the world);
 *   parent        the camera under TWO transformed parents (one given as a matrix);
 *   scaledParent  the camera under a rotated parent with a positive NON-uniform scale (2, 0.5, 3): the view must ignore the scale.
 * Mutants: ancestors' transforms dropped, the camera node's own transform dropped, a camera looking down +Z (red wall), the
 * scale kept in the view (evaluator-only), a rotation read as (w, x, y, z).
 */
import { qAxis, qMul, checkGrid, VIEWPORTS, buildView, cameraJson, dropCellDecor, NODE_PREFIX, type CameraSpec, type Comp } from "./common";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const VP = VIEWPORTS.square;
const YFOV = 0.9;
const MAG = 2;

const CHAINS: Record<string, Comp[]> = {
  identity: [{}],
  translated: [{ t: [1.5, -0.75, 4] }],
  rotated: [{ t: [-2, 1, 3], r: qMul(qAxis("y", 110), qAxis("x", -25)) }],
  parent: [{ t: [3, 0, -2], r: qAxis("y", 30) }, { matrix: true, t: [0, 2, 0], r: qAxis("z", 20) }, { t: [0.5, 0, 0], r: qAxis("x", -35) }],
  scaledParent: [{ t: [-1, 1, 2], r: qMul(qAxis("z", 40), qAxis("y", -60)), s: [2, 0.5, 3] }, { t: [0.5, 0, 1] }]
};
const isOrtho = (p: Params) => p.projection === "orthographic";
const specOf = (p: Params): CameraSpec =>
  isOrtho(p) ? { type: "orthographic", xmag: MAG, ymag: MAG, znear: 0.25, zfar: 100 } : { type: "perspective", yfov: YFOV, znear: 0.5, zfar: 100 };
const chainNodes = (j: GltfJson) => (j.nodes as { name?: string }[]).filter((n) => /^cam\.p\d$/.test(n.name ?? ""));
const strip = (n: Record<string, unknown>) => (delete n.matrix, delete n.translation, delete n.rotation, delete n.scale);
void NODE_PREFIX;

export const cameraPose: FeatureModule = registerFeature({
  id: "camera.pose",
  group: "Camera_Pose",
  summary:
    "Camera node pose: identity / translated / rotated / under two transformed parents / under a non-uniformly scaled parent (scale must not enter the view), perspective and orthographic. " +
    "VIEW THROUGH glTF camera 0 (manifest `assetCamera`).",
  axes: [
    { name: "pose", values: ["identity", "translated", "rotated", "parent", "scaledParent"] },
    { name: "projection", values: ["perspective", "orthographic"] }
  ],
  oracle: "occlude",
  covers: [
    "node.camera", "camera.type=perspective", "camera.type=orthographic", "behaviour.camera-projection", "node.translation", "node.rotation", "node.matrix", "node.scale",
    "behaviour.node-transform-order", "behaviour.camera-view-matrix"
  ],
  coverWhere: {
    "camera.type=perspective": { projection: ["perspective"] },
    "camera.type=orthographic": { projection: ["orthographic"] },
    "node.translation": { pose: ["translated", "rotated", "parent", "scaledParent"] },
    "node.rotation": { pose: ["rotated", "parent", "scaledParent"] },
    "node.matrix": { pose: ["parent"] },
    "node.scale": { pose: ["scaledParent"] },
    "behaviour.node-transform-order": { pose: ["rotated", "parent", "scaledParent"] }
  },
  coverNotes: {
    "node.scale": "a camera's ancestor scale: the view matrix is rotation + translation only, so the scale must not reach the view",
    "node.camera": "camera node chain; with several cameras see camera.multiple"
  },
  camera: () => ({ assetCamera: 0, viewport: VP }),
  sheet: false,
  build(p, cell) {
    const camera = specOf(p);
    cell.scene.doc.push("cameras", cameraJson(camera, "camera-0"));
    const depths = isOrtho(p) ? [1, 3, 8, 20] : [2, 5, 12, 30];
    buildView(cell, { camera, cameraIndex: 0, rig: { chain: CHAINS[String(p.pose)] }, vp: VP, tiles: checkGrid(VP, depths), backdropDepth: 60, rearWall: true });
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    mutant({
      id: "ignores-parent-transforms",
      description: "Viewer drops the transforms of the camera node's ancestors",
      effective: (p) => p.pose === "parent" || p.pose === "scaledParent",
      rewrite: (j) => chainNodes(j).slice(0, -1).forEach(strip as never)
    }),
    mutant({
      id: "ignores-camera-node-transform",
      description: "Viewer drops the camera node's own transform (the camera sits where its parents put it)",
      effective: (p) => p.pose !== "identity",
      rewrite: (j) => strip(chainNodes(j).at(-1) as never)
    }),
    mutant({
      id: "looks-down-plus-z",
      description: "Viewer's camera looks down the node's +Z axis instead of -Z",
      effective: () => true,
      rewrite: (j) => {
        // rotate the camera 180 degrees about its own Y: a child node (rotation about Y) takes over the camera
        const nodes = j.nodes as Record<string, unknown>[];
        const cam = chainNodes(j).at(-1) as Record<string, unknown>;
        nodes.push({ name: "cam.flip", camera: cam.camera, rotation: [0, 1, 0, 0] });
        delete cam.camera;
        cam.children = [nodes.length - 1];
      }
    }),
    mutant({
      id: "view-keeps-scale",
      description: "Viewer builds the view matrix as the inverse of the camera's full global matrix, scale included (the spec uses rotation and translation only)",
      effective: (p) => p.pose === "scaledParent",
      evalOptions: { viewKeepsScale: true }
    }),
    mutant({
      id: "quaternion-wxyz",
      description: "Viewer reads node rotations as (w, x, y, z)",
      effective: (p) => p.pose === "rotated" || p.pose === "parent" || p.pose === "scaledParent",
      rewrite: (j) => chainNodes(j).forEach((n) => { const r = (n as { rotation?: number[] }).rotation; if (r) (n as { rotation?: number[] }).rotation = [r[3], r[0], r[1], r[2]]; })
    })
  ]
});
