/**
 * Camera_Multiple (camera.multiple): several cameras in one asset; which one a viewer renders through is the viewer's / the
 * user's choice (Specification.adoc 2983: a node containing `camera` instantiates it; nothing says which one is active). The
 * manifest names the glTF camera the test is about (`assetCamera` = `pick`, an index into `cameras`).
 *
 * VIEW THROUGH glTF camera `pick`, viewport 300x300. Cameras (in `cameras` order): 0 perspective (yfov 0.9, aspectRatio 1,
 * finite), 1 orthographic (xmag = ymag = 2.5), 2 perspective (yfov 0.5, no aspectRatio, no zfar: infinite). Camera i stands in its
 * own booth, 300 units apart along X, looking in its own direction (rotated 90 degrees about Y per booth index). The booth of the
 * picked camera holds the green ✓ grid calibrated to that camera; every other booth holds a red ✗ grid. So:
 *  - a viewer that renders the wrong camera (always camera 0, the last one) shows ✗;
 *  - a viewer that confuses the camera INDEX with the order of the camera-bearing NODES shows ✗ (axis `order=reversed` creates the
 *    booth nodes in the opposite order of the cameras array);
 *  - each camera's own parameters are exercised too (a perspective, an orthographic, an infinite one).
 */
import { checkGrid, VIEWPORTS, buildView, cameraJson, dropCellDecor, qAxis, type CameraSpec } from "./common";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const VP = VIEWPORTS.square;
const CAMERAS: CameraSpec[] = [
  { type: "perspective", yfov: 0.9, aspect: 1, znear: 0.5, zfar: 100 },
  { type: "orthographic", xmag: 2.5, ymag: 2.5, znear: 0.25, zfar: 100 },
  { type: "perspective", yfov: 0.5, znear: 0.5 }
];
const pick = (p: Params) => Number(p.pick);
const count = (p: Params) => Number(p.count);
const camNodes = (j: GltfJson): number[] => (j.nodes as { camera?: number }[]).flatMap((n, i) => (n.camera !== undefined ? [i] : []));
/** Swap the camera indices a and b on the nodes that instantiate them. */
const swapCameras = (j: GltfJson, a: number, b: number) => (j.nodes as { camera?: number }[]).forEach((n) => { if (n.camera === a) n.camera = b; else if (n.camera === b) n.camera = a; });
const rank = (p: Params): number[] => Array.from({ length: count(p) }, (_, r) => (p.order === "reversed" ? count(p) - 1 - r : r));

export const cameraMultiple: FeatureModule = registerFeature({
  id: "camera.multiple",
  group: "Camera_Multiple",
  summary:
    "Several cameras (perspective, orthographic, infinite perspective) in separate booths; the picked camera's booth shows green tiles, the others red X. " +
    "VIEW THROUGH glTF camera `pick` (manifest `assetCamera`); node order can be the reverse of the cameras array.",
  axes: [
    { name: "count", values: [2, 3] },
    { name: "pick", values: [0, 1, 2] },
    { name: "order", values: ["forward", "reversed"] }
  ],
  valid: (p) => (pick(p) >= count(p) ? "pick must be a camera index" : true),
  oracle: "occlude",
  covers: [
    "node.camera", "camera.type=perspective", "camera.type=orthographic", "camera.perspective", "camera.orthographic", "camera.perspective.yfov", "camera.perspective.aspectRatio",
    "camera.perspective.znear", "camera.perspective.zfar", "camera.orthographic.xmag", "camera.orthographic.ymag", "camera.orthographic.znear", "camera.orthographic.zfar", "behaviour.camera-projection"
  ],
  coverWhere: {
    "camera.type=perspective": { pick: ["0", "2"] },
    "camera.type=orthographic": { pick: ["1"] },
    "camera.perspective": { pick: ["0", "2"] },
    "camera.orthographic": { pick: ["1"] },
    "camera.perspective.yfov": { pick: ["0", "2"] },
    "camera.perspective.aspectRatio": { pick: ["0"] },
    "camera.perspective.znear": { pick: ["0", "2"] },
    "camera.perspective.zfar": { pick: ["0", "2"] },
    "camera.orthographic.xmag": { pick: ["1"] },
    "camera.orthographic.ymag": { pick: ["1"] },
    "camera.orthographic.znear": { pick: ["1"] },
    "camera.orthographic.zfar": { pick: ["1"] }
  },
  coverNotes: { "node.camera": "which camera index a viewer renders through; a viewer that renders another one shows red X" },
  camera: (p) => ({ assetCamera: pick(p), viewport: VP }),
  sheet: false,
  build(p, cell) {
    const n = count(p);
    const doc = cell.scene.doc;
    CAMERAS.slice(0, n).forEach((c, i) => doc.push("cameras", cameraJson(c, `camera-${i}`)));
    const order = Array.from({ length: n }, (_, i) => (p.order === "reversed" ? n - 1 - i : i));
    for (const i of order) {
      const c = CAMERAS[i];
      const ortho = c.type === "orthographic";
      const good = i === pick(p);
      buildView(cell, {
        camera: c, cameraIndex: i, vp: VP, prefix: `b${i}.`,
        rig: { chain: [{ t: [300 * i, 0, 0], ...(i ? { r: qAxis("y", 90 * i) } : {}) }] },
        tiles: checkGrid(VP, ortho ? [1, 3, 8, 20] : [2, 5, 12, 30], good ? "check" : "cross", `c${i}.`),
        backdropDepth: good ? (ortho ? 30 : 60) : undefined,
        rearWall: good
      });
    }
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    mutant({
      id: "always-camera-0",
      description: "Viewer renders through camera 0 whatever was selected",
      effective: (p) => pick(p) !== 0,
      rewrite: (j, p) => swapCameras(j, pick(p), 0)
    }),
    mutant({
      id: "last-camera",
      description: "Viewer renders through the last camera whatever was selected",
      effective: (p) => pick(p) !== count(p) - 1,
      rewrite: (j, p) => swapCameras(j, pick(p), count(p) - 1)
    }),
    mutant({
      id: "camera-index-as-node-order",
      description: "Viewer takes camera k to be the k-th camera-bearing node instead of cameras[k]",
      effective: (p) => rank(p)[pick(p)] !== pick(p),
      rewrite: (j) => camNodes(j).forEach((ni, r) => ((j.nodes as { camera?: number }[])[ni].camera = r))
    })
  ]
});
