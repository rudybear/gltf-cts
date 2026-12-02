/** Pure camera and projection math (no node:/DOM imports): shared by the harness driver and the unit tests. */
import type { Box } from "../src/oracle/types";

/** Fixed orthographic front view (looking down -Z), in world units. */
export interface OrthoCamera {
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
}
export interface PixelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Fit the camera to the AABB's XY extent, plus a relative margin on every side. */
export function fitCamera(bounds: Box, margin = 0.06): OrthoCamera {
  const w = bounds.max[0] - bounds.min[0];
  const h = bounds.max[1] - bounds.min[1];
  return {
    cx: (bounds.min[0] + bounds.max[0]) / 2,
    cy: (bounds.min[1] + bounds.max[1]) / 2,
    halfW: (w / 2) * (1 + margin) || 0.5,
    halfH: (h / 2) * (1 + margin) || 0.5
  };
}

/** Image size for a given pixel width: the image aspect equals the camera's, so pixels are square. */
export function imageSize(cam: OrthoCamera, width: number): { width: number; height: number } {
  return { width, height: Math.max(1, Math.round((width * cam.halfH) / cam.halfW)) };
}

/** World XY to pixel coordinates (continuous; y down from the top; pixel i covers [i, i+1)). */
export function projectPoint(cam: OrthoCamera, size: { width: number; height: number }, x: number, y: number): [number, number] {
  return [
    ((x - cam.cx) / cam.halfW) * (size.width / 2) + size.width / 2,
    size.height / 2 - ((y - cam.cy) / cam.halfH) * (size.height / 2)
  ];
}

/** Marker AABB to the pixel rectangle it covers in the front view (z is ignored). */
export function projectBox(cam: OrthoCamera, size: { width: number; height: number }, box: Box): PixelRect {
  const [x0, yTop] = projectPoint(cam, size, box.min[0], box.max[1]);
  const [x1, yBottom] = projectPoint(cam, size, box.max[0], box.min[1]);
  return { x0, y0: yTop, x1, y1: yBottom };
}

/** Trim `frac` of the rectangle's width / height from every side. */
export function shrinkRect(r: PixelRect, frac: number): PixelRect {
  const dx = (r.x1 - r.x0) * frac;
  const dy = (r.y1 - r.y0) * frac;
  return { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 - dx, y1: r.y1 - dy };
}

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
