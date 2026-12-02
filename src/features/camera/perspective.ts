/**
 * Camera_Perspective (camera.perspective): the perspective projection, finite and infinite (Specification.adoc
 * "Projection Matrices", lines 3006-3080).
 *
 * VIEW THROUGH THE ASSET'S CAMERA. Open the asset and select glTF camera 0 (the manifest's `assetCamera`) at the viewport
 * size in the manifest (`viewport`: square 300x300, landscape 500x300, portrait 300x500). In most viewers choosing the camera
 * is a user action (Khronos Sample Viewer: camera dropdown; three.js / Babylon.js: select the glTF camera; model-viewer
 * cannot). Through the free camera this asset is a stack of unrelated quads.
 *
 * What the oracle checks. Green ✓ tiles are placed at four depths (2, 5, 12, 30) and each is sized so that it spans an exact
 * NDC rectangle of the CORRECT view, edge to edge. They line up into a full green frame only when
 *  - `yfov` is the VERTICAL field of view in radians (adoc 3059, 3070): a degrees reading, a horizontal-FOV reading or an
 *    ignored yfov moves the tile frames away from their sample points (too narrow) or exposes the red backdrop (too wide);
 *  - the effective aspect ratio is `aspectRatio` when present and the viewport's when absent (adoc 3061, 3072). The harness
 *    viewport has the aspect the asset declares, so the case "given and different from the viewport" (where the spec lets the
 *    viewer crop or scale, adoc 3053) is never asked. Mutants: a fixed 1:1 ratio, a given ratio inverted;
 *  - `zfar` may be absent (infinite projection, adoc 3013): the same picture must render without it.
 * A red backdrop behind the tiles (depth 60) shows where the view is too wide; a red wall behind the camera shows if it looks
 * down +Z. A too-narrow view cannot show red (every pixel is a ray of the correct view), it shows tile interiors instead.
 */
import { checkGrid, VIEWPORTS, buildView, cameraJson, dropCellDecor, type ViewportName } from "./common";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const DEPTHS = [2, 5, 12, 30];
const ZNEAR = 0.5;
const ZFAR = 100;
const BACKDROP = 60;
export const vpOf = (p: Params) => VIEWPORTS[p.viewport as ViewportName];
export const aspectOfParams = (p: Params) => vpOf(p).width / vpOf(p).height;
const cam0 = (j: GltfJson) => j.cameras[0].perspective;

export const cameraPerspective: FeatureModule = registerFeature({
  id: "camera.perspective",
  group: "Camera_Perspective",
  summary:
    "Perspective camera: yfov (radians, vertical), aspectRatio given / absent, zfar finite / absent (infinite projection), viewports 1:1, 5:3, 3:5. " +
    "VIEW THROUGH glTF camera 0 (manifest `assetCamera`) at the manifest viewport; green tiles at 4 depths fill the frame only for a correct projection.",
  axes: [
    { name: "yfov", values: [0.4, 0.9, 1.6], describe: (v) => `${v} rad` },
    { name: "viewport", values: ["square", "landscape", "portrait"] },
    { name: "aspectRatio", values: ["given", "absent"] },
    { name: "zfar", values: ["finite", "absent"] }
  ],
  oracle: "occlude",
  covers: [
    "camera.type=perspective", "camera.perspective", "camera.perspective.yfov", "camera.perspective.aspectRatio",
    "camera.perspective.znear", "camera.perspective.zfar", "node.camera", "behaviour.camera-projection", "behaviour.camera-aspect-ratio"
  ],
  coverWhere: {
    "camera.perspective.aspectRatio": { aspectRatio: ["given"] },
    "camera.perspective.zfar": { zfar: ["finite"] },
    // znear is only exercised (red) by the clipping module; here it is implicit
    "camera.perspective.znear": "implicit"
  },
  coverNotes: {
    "camera.perspective.aspectRatio": "given = viewport aspect (the spec leaves any other combination to the viewer); mutants render 1:1 or invert the ratio",
    "camera.perspective.zfar": "finite only here; the infinite projection (absent zfar) is checked by camera.clipping"
  },
  camera: (p) => ({ assetCamera: 0, viewport: vpOf(p) }),
  sheet: false,
  build(p, cell) {
    const vp = vpOf(p);
    const camera = { type: "perspective" as const, yfov: Number(p.yfov), aspect: p.aspectRatio === "given" ? aspectOfParams(p) : undefined, znear: ZNEAR, zfar: p.zfar === "finite" ? ZFAR : undefined };
    cell.scene.doc.push("cameras", cameraJson(camera, "camera-0"));
    buildView(cell, { camera, cameraIndex: 0, rig: { chain: [{}] }, vp, tiles: checkGrid(vp, DEPTHS), backdropDepth: BACKDROP, rearWall: true });
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    mutant({
      id: "yfov-as-degrees",
      description: "Viewer reads yfov (radians) as degrees: a field of view of a fraction of a degree",
      effective: () => true,
      rewrite: (j) => (cam0(j).yfov = (cam0(j).yfov * Math.PI) / 180)
    }),
    mutant({
      id: "yfov-as-horizontal",
      description: "Viewer treats yfov as the HORIZONTAL field of view (the vertical one follows from the aspect ratio)",
      effective: (p) => aspectOfParams(p) !== 1,
      rewrite: (j, p) => (cam0(j).yfov = 2 * Math.atan(Math.tan(cam0(j).yfov / 2) / aspectOfParams(p)))
    }),
    mutant({
      id: "yfov-ignored",
      description: "Viewer ignores yfov and uses its own default field of view (45 degrees)",
      effective: () => true,
      rewrite: (j) => (cam0(j).yfov = Math.PI / 4)
    }),
    mutant({
      id: "aspect-fixed-1",
      description: "Viewer renders a 1:1 aspect ratio stretched to the viewport (an absent aspectRatio is not taken from the viewport, a given one is ignored)",
      effective: (p) => aspectOfParams(p) !== 1,
      rewrite: (j) => (cam0(j).aspectRatio = 1)
    }),
    mutant({
      id: "aspect-inverted",
      description: "Viewer reads aspectRatio as height / width",
      effective: (p) => p.aspectRatio === "given" && aspectOfParams(p) !== 1,
      rewrite: (j) => cam0(j).aspectRatio !== undefined && (cam0(j).aspectRatio = 1 / cam0(j).aspectRatio)
    })
  ]
});
