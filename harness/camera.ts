/** Camera math: the front view (src/oracle/frontview.ts, shared with modules) and its Babylon.js expression. */
import type { OrthoCamera } from "../src/oracle/frontview";
export { fitCamera, imageSize, projectBox, projectPoint, shrinkRect, type OrthoCamera, type PixelRect } from "../src/oracle/frontview";

/**
 * The harness camera expressed in Babylon.js world space. Babylon is left-handed and its glTF loader wraps the scene
 * in a `__root__` node (Y rotation by PI, Z mirror) that maps glTF (x, y, z) to Babylon (-x, y, z). A left-handed
 * camera looking down -Z has its right vector at -X_babylon = +X_glTF, so the image is not mirrored when the camera
 * sits at (-cx, cy, zTop + distance) looking at (-cx, cy, zTop). The frustum extents are the glTF ones unchanged.
 */
export function babylonCamera(cam: OrthoCamera, zTop: number, distance = 10): {
  position: [number, number, number];
  target: [number, number, number];
  orthoLeft: number;
  orthoRight: number;
  orthoTop: number;
  orthoBottom: number;
} {
  return {
    position: [gltfToBabylon([cam.cx, 0, 0])[0], cam.cy, zTop + distance],
    target: [gltfToBabylon([cam.cx, 0, 0])[0], cam.cy, zTop],
    orthoLeft: -cam.halfW,
    orthoRight: cam.halfW,
    orthoTop: cam.halfH,
    orthoBottom: -cam.halfH
  };
}

/** glTF world position to Babylon world position (the `__root__` conversion). */
export const gltfToBabylon = (p: [number, number, number]): [number, number, number] => [-p[0], p[1], p[2]];
