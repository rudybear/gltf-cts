/**
 * Camera_Clipping (camera.clipping): `znear`, `zfar` and the INFINITE perspective projection when `zfar` is undefined
 * (Specification.adoc 3013, 3056-3078 for perspective, 3081-3095 for orthographic: znear >= 0, zfar > znear).
 *
 * VIEW THROUGH THE ASSET'S CAMERA: select glTF camera 0 (manifest `assetCamera`), viewport 300x300 (see Camera_Perspective).
 *
 * The frame is three rows of three tiles. Depths are view-space distances along the camera's -Z.
 *  - Row 1, "near": a red ✗ tile at 0.8 * znear (slightly closer than the near plane) in front of a green ✓ tile that is
 *    well inside the range. A correct viewer clips the ✗ and shows the ✓; a viewer that ignores znear shows red.
 *    Orthographic with znear = 0 ("nearKind=small"): the ✗ is BEHIND the camera (depth -0.3) and must be clipped as well.
 *  - Row 2, "inside": ✓ tiles just beyond znear (1.25 * znear), at 20, and just inside zfar (0.95 * zfar). A viewer whose
 *    planes are too tight loses one: its tile reads "not green".
 *  - Row 3, "far": with a finite zfar (40) red ✗ tiles at 1.1, 1.5 and 3 times zfar. A correct viewer clips them, the region
 *    shows only the background (no green required, NO RED allowed: `forbidRed`); a viewer that ignores zfar shows red.
 *    With `zfar` absent (infinite projection, perspective only): ✓ tiles at depth 1e3, 1e5 and 5e6; a viewer that
 *    substitutes a finite far plane loses them (they read "not green": the background shows, red is not possible there).
 *
 * Engines differ here: three.js GLTFLoader replaces an absent zfar with 2e6 (a finite plane), Babylon.js uses maxZ = 0
 * (infinite), the Sample Renderer an infinite projection.
 */
import { checkGrid, gridRects, VIEWPORTS, buildView, cameraJson, dropCellDecor, type CameraSpec, type Tile } from "./common";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const VP = VIEWPORTS.square;
const FAR = 40;
const YFOV = 0.9;
const MAG = 2.5;
const isOrtho = (p: Params) => p.projection === "orthographic";
const isInfinite = (p: Params) => p.zfar === "absent";
/** znear for the kind: perspective 0.1 / 2, orthographic 0 / 2. */
const znearOf = (p: Params) => (p.nearKind === "small" ? (isOrtho(p) ? 0 : 0.1) : 2);
const camOf = (j: GltfJson) => (j.cameras[0].type === "perspective" ? j.cameras[0].perspective : j.cameras[0].orthographic);

const specOf = (p: Params): CameraSpec =>
  isOrtho(p)
    ? { type: "orthographic", xmag: MAG, ymag: MAG, znear: znearOf(p), zfar: FAR }
    : { type: "perspective", yfov: YFOV, znear: znearOf(p), zfar: isInfinite(p) ? undefined : FAR };

function tiles(p: Params): Tile[] {
  const n = znearOf(p);
  const rects = gridRects(VP); // row-major, top row first
  const row = (r: number) => rects.slice(3 * r, 3 * r + 3);
  const out: Tile[] = [];
  // row 0: ✗ in front of the near plane, ✓ behind it
  const inFront = isOrtho(p) && n === 0 ? -0.3 : 0.8 * n;
  const behind = n >= 1 ? [6, 9, 15] : [3, 6, 12];
  row(0).forEach((rect, i) => {
    out.push({ id: `nearx${i}`, rect, depth: inFront, glyph: "cross", pad: 0.01 });
    out.push({ id: `near${i}`, rect, depth: behind[i], glyph: "check", marker: "green" });
  });
  // row 1: just beyond znear, mid range, just inside zfar
  const inside = [Math.max(1.25 * n, isOrtho(p) ? 0.05 : 0.125), 20, isInfinite(p) ? 200 : 0.95 * FAR];
  row(1).forEach((rect, i) => out.push({ id: `in${i}`, rect, depth: inside[i], glyph: "check", marker: "green" }));
  // row 2: beyond zfar (clipped) or very far (infinite projection)
  if (isInfinite(p)) row(2).forEach((rect, i) => out.push({ id: `far${i}`, rect, depth: [1e3, 1e5, 5e6][i], glyph: "check", marker: "green" }));
  else row(2).forEach((rect, i) => out.push({ id: `beyond${i}`, rect, depth: [1.1, 1.5, 3][i] * FAR, glyph: "cross", marker: "noRed" }));
  return out;
}

export const cameraClipping: FeatureModule = registerFeature({
  id: "camera.clipping",
  group: "Camera_Clipping",
  summary:
    "Near / far clipping: red X slightly closer than znear and beyond zfar must be clipped, green tiles just inside the range stay, an absent zfar (infinite projection) shows tiles out to 5e6. " +
    "VIEW THROUGH glTF camera 0 (manifest `assetCamera`).",
  axes: [
    { name: "projection", values: ["perspective", "orthographic"] },
    { name: "nearKind", values: ["small", "large"], describe: (v) => `znear ${v}` },
    { name: "zfar", values: ["finite", "absent"] }
  ],
  valid: (p) => (isOrtho(p) && isInfinite(p) ? "orthographic cameras require zfar" : true),
  oracle: "occlude",
  covers: [
    "camera.type=perspective", "camera.type=orthographic", "camera.perspective", "camera.orthographic", "camera.perspective.znear", "camera.perspective.zfar",
    "camera.orthographic.znear", "camera.orthographic.zfar", "node.camera", "behaviour.camera-projection", "behaviour.camera-infinite-projection"
  ],
  coverWhere: {
    "camera.type=perspective": { projection: ["perspective"] },
    "camera.type=orthographic": { projection: ["orthographic"] },
    "camera.perspective": { projection: ["perspective"] },
    "camera.orthographic": { projection: ["orthographic"] },
    "camera.perspective.znear": { projection: ["perspective"] },
    "camera.perspective.zfar": { projection: ["perspective"] },
    "camera.orthographic.znear": { projection: ["orthographic"] },
    "camera.orthographic.zfar": { projection: ["orthographic"] },
    "behaviour.camera-infinite-projection": { zfar: ["absent"] }
  },
  coverNotes: {
    "camera.perspective.zfar": "finite zfar: a red X beyond it must be clipped; absent zfar: tiles out to depth 5e6 must be visible (infinite projection). An engine that clips too early shows the background (not red) there"
  },
  camera: () => ({ assetCamera: 0, viewport: VP }),
  sheet: false,
  build(p, cell) {
    const camera = specOf(p);
    cell.scene.doc.push("cameras", cameraJson(camera, "camera-0"));
    buildView(cell, { camera, cameraIndex: 0, rig: { chain: [{}] }, vp: VP, tiles: tiles(p), rearWall: true });
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    mutant({
      id: "znear-ignored",
      description: "Viewer ignores znear (uses a tiny near plane; for an orthographic camera it does not clip behind the camera)",
      effective: () => true,
      rewrite: (j, p) => (camOf(j).znear = isOrtho(p) ? -1000 : 0.001)
    }),
    mutant({
      id: "znear-too-large",
      description: "Viewer pushes the near plane out (4 x znear): the ✓ tile just beyond znear is clipped",
      effective: (p) => !(isOrtho(p) && znearOf(p) === 0),
      rewrite: (j) => (camOf(j).znear *= 4)
    }),
    mutant({
      id: "zfar-ignored",
      description: "Viewer ignores zfar (far plane at 1e6): red X beyond the far plane show",
      effective: (p) => !isInfinite(p),
      rewrite: (j) => camOf(j).zfar !== undefined && (camOf(j).zfar = 1e6)
    }),
    mutant({
      id: "zfar-too-small",
      description: "Viewer pulls the far plane in (zfar / 2): the ✓ tile just inside zfar is clipped",
      effective: (p) => !isInfinite(p),
      rewrite: (j) => camOf(j).zfar !== undefined && (camOf(j).zfar /= 2)
    }),
    mutant({
      id: "zfar-default-finite",
      description: "Viewer replaces an absent zfar (infinite projection) with a finite default (100): tiles beyond are clipped",
      effective: (p) => isInfinite(p),
      rewrite: (j) => camOf(j).zfar === undefined && (camOf(j).zfar = 100)
    })
  ]
});
