/**
 * KHR_node_visibility on cameras (ext.nodeVisibilityCamera). Spec: gltf/extensions/2.0/Khronos/KHR_node_visibility/README.md
 *   l.26      a hidden node renders none of its visual features; cameras, selectability and hoverability are NOT affected
 *
 * Design: the Camera_Pose peephole (src/features/camera/pose.ts): the check tiles are authored in view space under a node that carries the camera's global pose, so the
 * viewer must render through glTF camera 0 (manifest assetCamera) at the pose the camera node chain gives it. The camera node, or an ancestor of it, says
 * `visible: false`. A viewer that applies visibility to the camera (removes the hidden subtree from the scene graph, so the camera falls back to the default pose) sees the
 * tiles displaced: not green, the red backdrop shows.
 *   host=self      the camera node itself is hidden
 *   host=parent    the parent of the camera node is hidden (one transformed ancestor)
 *   host=deep      the grandparent is hidden, the camera node says `visible: true` explicitly (still hidden by inheritance; still renders)
 * Mutants (JSON rewrites): hidden-camera-reset-pose (the pose of the hidden chain is lost), hidden-ancestors-skipped (a hidden ancestor's transform is lost).
 */
import { mutant } from "../geom/common";
import { buildView, cameraJson, checkGrid, dropCellDecor, NODE_PREFIX, qAxis, qMul, VIEWPORTS, type CameraSpec, type Comp } from "../camera/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

export const EXT = "KHR_node_visibility";
const VP = VIEWPORTS.square;
const CAMERA: CameraSpec = { type: "perspective", yfov: 0.9, znear: 0.5, zfar: 100 };

const CHAINS: Record<string, Comp[]> = {
  self: [{ t: [-2, 1, 3], r: qMul(qAxis("y", 110), qAxis("x", -25)) }],
  parent: [{ t: [3, 0, -2], r: qAxis("y", 30) }, { t: [0.5, 0, 0], r: qAxis("x", -35) }],
  deep: [{ t: [3, 0, -2], r: qAxis("y", 30) }, { t: [0, 2, 0], r: qAxis("z", 20) }, { t: [0.5, 0, 0], r: qAxis("x", -35) }]
};
const chainNodes = (j: GltfJson): GltfJson[] => (j.nodes as GltfJson[]).filter((n) => new RegExp(`^${NODE_PREFIX}\\d$`).test(n.name ?? ""));
const strip = (n: GltfJson): void => { delete n.matrix; delete n.translation; delete n.rotation; delete n.scale; };

export const nodeVisibilityCameraModule: FeatureModule = registerFeature({
  id: "ext.nodeVisibilityCamera",
  group: "KHR_node_visibility_Camera",
  summary: "KHR_node_visibility: a camera (or an ancestor of it) with visible:false still renders: the peephole tiles seen through glTF camera 0 stay green (README l.26). VIEW THROUGH glTF camera 0 (manifest `assetCamera`).",
  axes: [{ name: "host", values: Object.keys(CHAINS) }],
  oracle: "occlude",
  extensionsUsed: [EXT],
  covers: [`${EXT}/behaviour.visibility-keeps-cameras`],
  coverNotes: { [`${EXT}/behaviour.visibility-keeps-cameras`]: "the camera node (or an ancestor) is hidden and the harness still renders through it; a viewer that drops hidden subtrees loses the camera's pose" },
  camera: () => ({ assetCamera: 0, viewport: VP }),
  sheet: false,
  build(p, cell) {
    cell.scene.doc.push("cameras", cameraJson(CAMERA, "camera-0"));
    buildView(cell, { camera: CAMERA, cameraIndex: 0, rig: { chain: CHAINS[String(p.host)] }, vp: VP, tiles: checkGrid(VP, [2, 5, 12, 30]), backdropDepth: 60, rearWall: true });
  },
  finalize(p, doc) {
    dropCellDecor(doc);
    const nodes = chainNodes(doc.json);
    (nodes[0].extensions ??= {})[EXT] = { visible: false };
    if (p.host === "deep") (nodes[nodes.length - 1].extensions ??= {})[EXT] = { visible: true };
  },
  mutants: [
    mutant({
      id: "hidden-camera-reset-pose",
      description: "Viewer removes the hidden subtree from the scene graph: the camera falls back to the default pose (the origin, looking down -Z)",
      effective: () => true,
      rewrite: (j) => chainNodes(j).forEach(strip)
    }),
    mutant({
      id: "hidden-ancestors-skipped",
      description: "Viewer skips the transform of a hidden node when it composes the camera's global matrix",
      effective: (p: Params) => p.host !== "self",
      rewrite: (j) => { const c = chainNodes(j); if (c.length > 1) strip(c[0]); }
    })
  ]
});
