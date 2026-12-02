/**
 * Camera_Orthographic (camera.orthographic): the orthographic projection (Specification.adoc "Orthographic Projection",
 * lines 3081-3095): `xmag` and `ymag` are the horizontal and vertical magnification, "half of the orthographic width" and
 * "half of the orthographic height" (3083).
 *
 * VIEW THROUGH THE ASSET'S CAMERA. Select glTF camera 0 (the manifest's `assetCamera`) at the manifest `viewport`
 * (its aspect equals xmag / ymag, so the spec's "aspect mismatch" freedom, adoc 3053, is never asked). Most viewers need the
 * user to pick the glTF camera (Sample Viewer: dropdown; three.js / Babylon.js: select it; model-viewer cannot).
 *
 * What the oracle checks. A grid of green ✓ tiles at four depths (1, 3, 8, 20) fills exactly x in [-xmag, xmag], y in
 * [-ymag, ymag]; tile size does NOT depend on depth. A red backdrop behind (depth 30) shows if the viewer's half-extents are too
 * large. Mutants: xmag / ymag read as FULL extents (the view is half as wide: ✓ borders are cut off), xmag and ymag swapped
 * (non-square shapes), the magnification doubled (red backdrop shows).
 */
import { checkGrid, VIEWPORTS, buildView, cameraJson, dropCellDecor, type CameraSpec, type ViewportName } from "./common";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const DEPTHS = [1, 3, 8, 20];
/** xmag : ymag = sx : sy equals the viewport's width : height (300x300, 500x300, 300x500). */
const SHAPES: Record<string, { sx: number; sy: number; viewport: ViewportName }> = {
  "3x3": { sx: 3, sy: 3, viewport: "square" },
  "5x3": { sx: 5, sy: 3, viewport: "landscape" },
  "3x5": { sx: 3, sy: 5, viewport: "portrait" }
};
const o0 = (j: GltfJson) => j.cameras[0].orthographic;
const specOf = (p: Params): Extract<CameraSpec, { type: "orthographic" }> => {
  const s = SHAPES[String(p.shape)];
  return { type: "orthographic", xmag: Number(p.scale) * s.sx, ymag: Number(p.scale) * s.sy, znear: 0.25, zfar: 50 };
};
const vpOf = (p: Params) => VIEWPORTS[SHAPES[String(p.shape)].viewport];

export const cameraOrthographic: FeatureModule = registerFeature({
  id: "camera.orthographic",
  group: "Camera_Orthographic",
  summary:
    "Orthographic camera: xmag / ymag are HALF extents; shapes 1:1, 5:3, 3:5 at two scales. " +
    "VIEW THROUGH glTF camera 0 (manifest `assetCamera`) at the manifest viewport; the green tiles fill exactly +-xmag / +-ymag.",
  axes: [
    { name: "shape", values: ["3x3", "5x3", "3x5"], describe: (v) => `xmag:ymag = ${String(v).replace("x", ":")}` },
    { name: "scale", values: [0.2, 1.2] }
  ],
  oracle: "occlude",
  covers: ["camera.type=orthographic", "camera.orthographic", "camera.orthographic.xmag", "camera.orthographic.ymag", "node.camera", "behaviour.camera-projection"],
  coverWhere: { "camera.orthographic.xmag": { shape: ["3x3", "5x3", "3x5"] } },
  camera: (p) => ({ assetCamera: 0, viewport: vpOf(p) }),
  sheet: false,
  build(p, cell) {
    const camera = specOf(p);
    cell.scene.doc.push("cameras", cameraJson(camera, "camera-0"));
    buildView(cell, { camera, cameraIndex: 0, rig: { chain: [{}] }, vp: vpOf(p), tiles: checkGrid(vpOf(p), DEPTHS), backdropDepth: 30, rearWall: true });
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    mutant({
      id: "mag-as-full-extent",
      description: "Viewer reads xmag / ymag as the FULL width / height instead of half (the view is half as wide and tall)",
      effective: () => true,
      rewrite: (j) => {
        o0(j).xmag /= 2;
        o0(j).ymag /= 2;
      }
    }),
    mutant({
      id: "mag-doubled",
      description: "Viewer doubles the magnification (reads the half extents as quarter extents: twice the view)",
      effective: () => true,
      rewrite: (j) => {
        o0(j).xmag *= 2;
        o0(j).ymag *= 2;
      }
    }),
    mutant({
      id: "xmag-ymag-swapped",
      description: "Viewer swaps xmag and ymag",
      effective: (p) => p.shape !== "3x3",
      rewrite: (j) => [o0(j).xmag, o0(j).ymag] = [o0(j).ymag, o0(j).xmag]
    })
  ]
});
