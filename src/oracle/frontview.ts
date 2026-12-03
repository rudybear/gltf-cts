/** Pure camera and projection math (no node:/DOM imports): shared by the harness driver, the unit tests and modules that script pointer input at pixel positions (browser-safe, so src/features may use it; harness/camera.ts re-exports it). */
import type { Box } from "./types";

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

/** Render widths (pixels) of the front-view harness renders: one cell, and a sheet of cells. */
export const CELL_WIDTH = 400;
export const SHEET_WIDTH = 800;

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

