/**
 * CPU projection evaluator for the camera tests (browser-safe): what a viewer that renders THROUGH a glTF camera
 * shows at a screen position. It follows the Specification (Cameras, Projection Matrices) literally:
 *
 *  - the camera looks down its node's local -Z, +Y is up, +X is right (spec "Cameras", adoc 2988);
 *  - the view matrix comes from the rotation and translation of the node's GLOBAL matrix only; it is undefined when a
 *    column is zero or the normalised 3x3 is not a proper rotation (adoc 2990-3003). Scale never enters the view;
 *  - perspective: yfov is the VERTICAL field of view in radians; the effective aspect ratio is `aspectRatio` when
 *    present, else the viewport's (adoc 3059-3063, 3070-3074); zfar undefined means an INFINITE projection (adoc 3013);
 *  - orthographic: xmag / ymag are HALF the orthographic width / height (adoc 3083);
 *  - a fragment is visible when its view-space depth lies in [znear, zfar] (zfar absent = no far limit).
 *
 * The scene is flattened by `evaluate()` (sceneEval.ts); every pixel is a ray cast against the triangles in view space.
 */
import type { RGBAImage } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { det3, identity, invert, mul, rotation, scaling, transformPoint, translation, type Mat4, type Vec3 } from "./mat4";
import { evaluate, shade, type EvalOptions, type Hit, type Tri } from "./sceneEval";
import type { Colour, MarkerMeta } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Viewport {
  width: number;
  height: number;
}

export type Projection =
  | { type: "perspective"; yfov: number; aspect: number; znear: number; zfar?: number }
  | { type: "orthographic"; xmag: number; ymag: number; znear: number; zfar: number };

export interface ThroughCamera {
  projection: Projection;
  viewport: Viewport;
  /** Triangles in VIEW space (camera at the origin looking down -Z). */
  tris: { tri: Tri; v: [Vec3, Vec3, Vec3] }[];
}

const local = (n: any): Mat4 => (n.matrix ? [...n.matrix] : mul(translation(n.translation ?? [0, 0, 0]), mul(rotation(n.rotation ?? [0, 0, 0, 1]), scaling(n.scale ?? [1, 1, 1]))));

/** Global matrices of the nodes reachable from `scenes` (parent * local down the hierarchy), keyed by node index. */
export function nodeWorlds(json: any, scenes: number[]): Map<number, Mat4> {
  const out = new Map<number, Mat4>();
  const walk = (i: number, parent: Mat4) => {
    const w = mul(parent, local(json.nodes[i]));
    out.set(i, w);
    for (const c of json.nodes[i].children ?? []) walk(c, w);
  };
  for (const s of scenes) for (const r of json.scenes?.[s]?.nodes ?? []) walk(r, identity());
  return out;
}

const col = (m: Mat4, c: number): Vec3 => [m[c * 4], m[c * 4 + 1], m[c * 4 + 2]];
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/**
 * The camera's global pose reduced to what the spec lets the view matrix use: rotation (columns normalised) and
 * translation. `undefined` when the spec leaves the view undefined. `keepScale` models a viewer that does not drop the scale.
 */
export function viewPose(global: Mat4, keepScale = false): Mat4 | undefined {
  const c = [0, 1, 2].map((i) => col(global, i));
  if (c.some((v) => len(v) < 1e-9)) return undefined;
  const n = c.map((v) => v.map((x) => x / len(v)) as Vec3);
  const d = det3([...n[0], 0, ...n[1], 0, ...n[2], 0, 0, 0, 0, 1]);
  if (Math.abs(d - 1) > 1e-3) return undefined;
  if (keepScale) return global;
  return [...n[0], 0, ...n[1], 0, ...n[2], 0, global[12], global[13], global[14], 1];
}

/** Projection of glTF camera `index` for a viewport. Throws on a camera the evaluator cannot interpret. */
export function projectionOf(json: any, index: number, viewport: Viewport): Projection {
  const cam = json.cameras?.[index];
  if (!cam) throw new Error(`no camera ${index}`);
  if (cam.type === "perspective") {
    const p = cam.perspective;
    return { type: "perspective", yfov: p.yfov, aspect: p.aspectRatio ?? viewport.width / viewport.height, znear: p.znear, zfar: p.zfar };
  }
  const o = cam.orthographic;
  return { type: "orthographic", xmag: o.xmag, ymag: o.ymag, znear: o.znear, zfar: o.zfar };
}

/** Flatten the asset and move every triangle into the view space of camera `index`. Undefined view => undefined. */
export function throughCamera(json: any, index: number, viewport: Viewport, opts: EvalOptions = {}): ThroughCamera | undefined {
  const sceneIdx = opts.scene ?? json.scene ?? 0;
  const worlds = nodeWorlds(json, opts.allScenes ? (json.scenes ?? []).map((_: any, i: number) => i) : [sceneIdx]);
  const camNode = [...worlds.keys()].sort((a, b) => a - b).find((i) => json.nodes[i].camera === index);
  // first in scene traversal order would be more literal; a camera is instantiated by exactly one node in these assets
  if (camNode === undefined) return undefined;
  const pose = viewPose(worlds.get(camNode)!, opts.viewKeepsScale);
  if (!pose) return undefined;
  const toView = invert(pose);
  const { tris } = evaluate(json, opts);
  return {
    projection: projectionOf(json, index, viewport),
    viewport,
    tris: tris.map((tri) => ({ tri, v: tri.p.map((p) => transformPoint(toView, p)) as [Vec3, Vec3, Vec3] }))
  };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The ray of the screen position (fx, fy) in viewport fractions (y down) in view space. */
export function rayAt(c: ThroughCamera, fx: number, fy: number): { o: Vec3; d: Vec3 } {
  const nx = 2 * fx - 1;
  const ny = 1 - 2 * fy;
  const p = c.projection;
  if (p.type === "perspective") {
    const t = Math.tan(p.yfov / 2);
    return { o: [0, 0, 0], d: [nx * t * p.aspect, ny * t, -1] };
  }
  return { o: [nx * p.xmag, ny * p.ymag, 0], d: [0, 0, -1] };
}

/** Nearest visible surface along the ray of screen position (fx, fy); near / far clipping and back-face culling applied. */
export function hitAt(c: ThroughCamera, fx: number, fy: number): (Hit & { depth: number }) | undefined {
  const { o, d } = rayAt(c, fx, fy);
  const p = c.projection;
  let best: (Hit & { depth: number }) | undefined;
  for (const { tri, v } of c.tris) {
    const e1 = sub(v[1], v[0]);
    const e2 = sub(v[2], v[0]);
    const n = cross(e1, e2);
    if (dot(n, d) >= 0 && !tri.doubleSided) continue; // back face (front faces are counter-clockwise seen from the camera)
    const h = cross(d, e2);
    const a = dot(e1, h);
    if (Math.abs(a) < 1e-14) continue;
    const s = sub(o, v[0]);
    const u = dot(s, h) / a;
    const q = cross(s, e1);
    const w = dot(d, q) / a;
    const e = -1e-9;
    if (u < e || w < e || u + w > 1 - e) continue;
    const t = dot(e2, q) / a;
    const depth = t * -d[2]; // view-space distance along -Z
    if (depth < p.znear || (p.zfar !== undefined && depth > p.zfar)) continue;
    if (!best || depth < best.depth) best = { tri, w: [1 - u - w, u, w], z: -depth, depth };
  }
  return best;
}

export function colourThrough(json: any, c: ThroughCamera, fx: number, fy: number, images: (name: string) => RGBAImage | undefined): Colour {
  const hit = hitAt(c, fx, fy);
  return hit ? classifyColour(shade(json, hit, images)) : "other";
}

/** Screen positions (viewport fractions) of a marker's sample points; area markers get a 5x5 grid inside the rectangle (trimmed 15%). */
export function markerPoints(m: MarkerMeta): [number, number][] {
  const b = m.screenBox;
  if (!b) return [];
  const pts = m.samplePoints?.length ? m.samplePoints.map((p) => [p.s, p.t]) : Array.from({ length: 25 }, (_, i) => [0.15 + 0.7 * ((i % 5) / 4), 0.15 + 0.7 * (Math.floor(i / 5) / 4)]);
  return pts.map(([s, t]) => [b.x0 + s * (b.x1 - b.x0), b.y0 + t * (b.y1 - b.y0)]);
}

/**
 * Check every camera marker the way the render check does: "green" markers need green at every sample point,
 * `forbidRed` markers need no red. Returns the failures (empty = a correct viewer).
 */
export function cameraVerdict(
  json: any, markers: MarkerMeta[], index: number, viewport: Viewport, images: (name: string) => RGBAImage | undefined, opts: EvalOptions = {}
): string[] {
  const c = throughCamera(json, index, viewport, opts);
  if (!c) return ["camera view undefined"];
  const fails: string[] = [];
  for (const m of markers) {
    if (!m.screenBox) continue;
    for (const [fx, fy] of markerPoints(m)) {
      const col = colourThrough(json, c, fx, fy, images);
      if (m.forbidRed ? col === "red" : col !== "green") fails.push(`${m.id} at (${fx.toFixed(3)},${fy.toFixed(3)}) is ${col}`);
    }
  }
  return fails;
}

/** Does the view show RED anywhere on a `step` x `step` grid of the viewport? (a failure must be visible, not merely "not green") */
export function showsRed(json: any, index: number, viewport: Viewport, images: (name: string) => RGBAImage | undefined, opts: EvalOptions = {}, step = 24): boolean {
  const c = throughCamera(json, index, viewport, opts);
  if (!c) return false;
  for (let i = 0; i < step; i++)
    for (let j = 0; j < step; j++) if (colourThrough(json, c, (i + 0.5) / step, (j + 0.5) / step, images) === "red") return true;
  return false;
}

/** RGBA pixels of the view (debugging / documentation), `width` x `height` from `viewport`. Background = #808080. */
export function renderThrough(json: any, c: ThroughCamera, images: (name: string) => RGBAImage | undefined): Uint8Array {
  const { width: W, height: H } = c.viewport;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const hit = hitAt(c, (x + 0.5) / W, (y + 0.5) / H);
      const px = hit ? shade(json, hit, images) : [128, 128, 128, 255];
      out.set([px[0], px[1], px[2], 255], (y * W + x) * 4);
    }
  return out;
}
