/**
 * Shared pieces of the camera ("peephole") tests.
 *
 * A camera test only means something when the viewer renders THROUGH the asset's camera (`cameras[assetCamera]`): in most
 * viewers that is a user choice (Khronos Sample Viewer: camera dropdown; three.js / Babylon.js demos: select the glTF
 * camera; model-viewer cannot). The free / orbit camera shows a pile of unrelated quads. The manifest records
 * `assetCamera` and the viewport the oracle assumes; the render harness and the site's camera selector use both.
 *
 * Authoring is done in VIEW space (camera at the origin, looking down -Z, +Y up). Every piece is a quad facing the
 * camera, at a chosen depth d and sized so that it spans an exact NDC rectangle of the correct view:
 *
 *   perspective:  half width = d * tan(yfov / 2) * aspect, half height = d * tan(yfov / 2)
 *   orthographic: half width = xmag, half height = ymag            (depth does not matter)
 *
 * The pieces sit under a "view.content" node whose matrix is the camera's global pose (rotation + translation only,
 * spec "Cameras": the view matrix comes from those two), so a viewer that gets the camera node's transform wrong
 * (ignores a parent, looks down +Z, keeps a scale ...) sees the content displaced.
 *
 * Seen through the correct camera the green ✓ tiles meet edge to edge and fill the frame. A red backdrop sits behind them
 * (visible where a viewer's view is too wide), a red wall behind the camera (visible when it looks down +Z) and red
 * ✗ decoys that only a wrong near / far plane lets through. Every ✓ tile is a marker whose rectangle on the SCREEN
 * (`screenBox`, viewport fractions) and sample points (frame bands and the check stroke) are checked.
 *
 * Why a too-NARROW field of view cannot show red: every pixel sees one ray; a narrower FOV only re-maps pixels to a
 * subset of the correct view's rays, which (in a correct view) are all green. Narrow views are caught because the tiles'
 * frame bands move away from the sample points (white tile interior shows: "not green"). Wide views reveal the red backdrop.
 */
import type { Doc } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { clean, invert, mul, rotation, scaling, transformPoint, translation, type Mat4, type Vec3 } from "../../oracle/mat4";
import { viewPose } from "../../oracle/cameraEval";
import type { Box, ScreenBox } from "../../oracle/types";
import { atlasMaterial, ATLAS_TL, CHECK_TL, SAMPLES_128, X_TL } from "../geom/common";
import type { Params } from "../types";

export interface Viewport {
  width: number;
  height: number;
}
/**
 * Tiles are 100 px squares; the viewports are 3x3, 5x3 and 3x5 tiles. An ODD number of tiles in both directions puts the centre of
 * the frame on a tile's interior (white, no green): a hugely magnified view (a yfov of a fraction of a degree) then shows white,
 * not a seam of green frame bands.
 */
export const TILE_PX = 100;
export const VIEWPORTS = { square: { width: 300, height: 300 }, landscape: { width: 500, height: 300 }, portrait: { width: 300, height: 500 } } as const;
export type ViewportName = keyof typeof VIEWPORTS;
export const aspectOf = (vp: Viewport): number => vp.width / vp.height;

/** Linear base colour that reads as the marker red (205, 30, 30) after sRGB output. */
export const RED_FACTOR: [number, number, number, number] = [0.61, 0.013, 0.013, 1];
const PAD = 0.003;

/** A glTF camera as authored (`type` + one of the two objects) plus the numbers the authoring needs. */
export type CameraSpec =
  | { type: "perspective"; yfov: number; aspect?: number; znear: number; zfar?: number }
  | { type: "orthographic"; xmag: number; ymag: number; znear: number; zfar: number };

export function cameraJson(c: CameraSpec, name: string): Record<string, unknown> {
  if (c.type === "perspective") {
    const perspective: Record<string, number> = { yfov: c.yfov, znear: c.znear };
    if (c.aspect !== undefined) perspective.aspectRatio = c.aspect;
    if (c.zfar !== undefined) perspective.zfar = c.zfar;
    return { name, type: "perspective", perspective };
  }
  return { name, type: "orthographic", orthographic: { xmag: c.xmag, ymag: c.ymag, znear: c.znear, zfar: c.zfar } };
}

/** Half extents (world units per unit NDC) of the frustum at depth d, for the CORRECT effective aspect. */
export function halfExtents(c: CameraSpec, vp: Viewport, d: number): [number, number] {
  if (c.type === "orthographic") return [c.xmag, c.ymag];
  const t = Math.tan(c.yfov / 2) * Math.abs(d);
  return [t * (c.aspect ?? aspectOf(vp)), t];
}

/** One node of the camera's ancestor chain (T * R * S, as a matrix when `matrix`). */
export interface Comp {
  t?: Vec3;
  r?: [number, number, number, number];
  s?: Vec3;
  matrix?: boolean;
}
export const compMatrix = (c: Comp): Mat4 => mul(translation(c.t ?? [0, 0, 0]), mul(rotation(c.r ?? [0, 0, 0, 1]), scaling(c.s ?? [1, 1, 1])));

/** Quaternion helpers for the pose tables. */
export type Quat = [number, number, number, number];
export const qAxis = (axis: "x" | "y" | "z", deg: number): Quat => {
  const h = (deg * Math.PI) / 360;
  const s = Math.sin(h);
  const q: Quat = [axis === "x" ? s : 0, axis === "y" ? s : 0, axis === "z" ? s : 0, Math.cos(h)];
  return q.map(clean) as Quat;
};
export const qMul = (a: Quat, b: Quat): Quat => {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz].map(clean) as Quat;
};

export type Glyph = "check" | "cross" | "red";
export interface Tile {
  id: string;
  /** NDC rectangle [x0, y0, x1, y1] of the correct view (y up). */
  rect: [number, number, number, number];
  /** View-space distance in front of the camera; NEGATIVE = behind the camera (the quad keeps facing +Z, like every tile). */
  depth: number;
  glyph: Glyph;
  /** Register the tile as a marker: "green" = ✓ expected, "noRed" = nothing red may show here. */
  marker?: "green" | "noRed";
  /** NDC padding (default 0.003) so neighbouring tiles overlap by a hair and the red backdrop never shows through a seam. */
  pad?: number;
}

const gridSize = (vp: Viewport) => ({ cols: Math.round(vp.width / TILE_PX), rows: Math.round(vp.height / TILE_PX) });

/** Square-tile grid over the frustum (TILE_PX pixels per tile). */
export function gridRects(vp: Viewport): [number, number, number, number][] {
  const { cols, rows } = gridSize(vp);
  const out: [number, number, number, number][] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) out.push([-1 + (2 * i) / cols, 1 - (2 * (j + 1)) / rows, -1 + (2 * (i + 1)) / cols, 1 - (2 * j) / rows]);
  return out;
}

/** Full-frame ✓ grid with depths cycling through `depths` so that no tile shares a depth with a neighbour. */
export function checkGrid(vp: Viewport, depths: number[], glyph: Glyph = "check", prefix = "t", marker: Tile["marker"] = glyph === "check" ? "green" : undefined): Tile[] {
  const { cols } = gridSize(vp);
  return gridRects(vp).map((rect, k) => {
    const i = k % cols;
    const j = Math.floor(k / cols);
    return { id: `${prefix}${j}${i}`, rect, depth: depths[(i + 2 * j) % depths.length], glyph, ...(marker ? { marker } : {}) };
  });
}

/** The camera rig: ancestor chain (outermost first, the LAST entry is the camera node) built under the cell. */
export interface Rig {
  chain: Comp[];
  /** Extra translation of the whole booth (several cameras in one asset). */
  name?: string;
}

export interface ViewDef {
  camera: CameraSpec;
  /** glTF camera index this view's camera node instantiates (the cameras are pushed by the caller). */
  cameraIndex: number;
  rig: Rig;
  vp: Viewport;
  tiles: Tile[];
  /** Red backdrop at this depth, big enough for 3x the frustum. */
  backdropDepth?: number;
  /** Red wall 3 units behind the camera, facing it (visible only to a viewer whose camera looks down +Z). */
  rearWall?: boolean;
  /** Prefix of node names (several views per asset). */
  prefix?: string;
}

export const NODE_PREFIX = "cam.p";
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

function quadBox(m: Mat4, cx: number, cy: number, z: number, hw: number, hh: number): Box {
  const pts = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => transformPoint(m, [cx + sx * hw, cy + sy * hh, z]));
  return {
    min: [0, 1, 2].map((i) => r6(Math.min(...pts.map((p) => p[i])))) as Box["min"],
    max: [0, 1, 2].map((i) => r6(Math.max(...pts.map((p) => p[i])))) as Box["max"]
  };
}

export const screenBoxOf = (rect: Tile["rect"]): ScreenBox => ({
  x0: r6((rect[0] + 1) / 2), y0: r6((1 - rect[3]) / 2), x1: r6((rect[2] + 1) / 2), y1: r6((1 - rect[1]) / 2)
});

/** The camera's global matrix for a chain, reduced to what the view uses (rotation + translation), or identity for an empty chain. */
export function rigPose(chain: Comp[]): Mat4 {
  const g = chain.map(compMatrix).reduce((a, b) => mul(a, b));
  const p = viewPose(g);
  if (!p) throw new Error("camera rig has an undefined view matrix");
  return p;
}

const isIdentity = (m: Mat4) => m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-12);

/** Build one view: camera node chain + content under a node carrying the camera's pose. Returns the camera node index. */
export function buildView(cell: CellBuilder, v: ViewDef): number {
  const doc = cell.scene.doc;
  const pre = v.prefix ?? "";
  // camera chain
  const ids: number[] = [];
  v.rig.chain.forEach((c, i) => {
    const n: Record<string, unknown> = { name: `${pre}${NODE_PREFIX}${i + 1}` };
    if (c.matrix) n.matrix = compMatrix(c).map(clean);
    else {
      if (c.t) n.translation = c.t;
      if (c.r) n.rotation = c.r;
      if (c.s) n.scale = c.s;
    }
    if (i === v.rig.chain.length - 1) n.camera = v.cameraIndex;
    ids.push(doc.push("nodes", n));
  });
  ids.forEach((id, i) => {
    if (i + 1 < ids.length) doc.json.nodes[id].children = [ids[i + 1]];
  });
  cell.addChild(ids[0]);

  // content under the pose node
  const pose = rigPose(v.rig.chain);
  const content: number[] = [];
  const addPiece = (name: string, depth: number, rect: Tile["rect"], glyph: Glyph, pad: number, faceOrigin = false) => {
    const [hx, hy] = halfExtents(v.camera, v.vp, depth);
    const w = (rect[2] - rect[0] + 2 * pad) * hx;
    const h = (rect[3] - rect[1] + 2 * pad) * hy;
    const cx = ((rect[0] + rect[2]) / 2) * hx;
    const cy = ((rect[1] + rect[3]) / 2) * hy;
    const mat = glyph === "red" ? cell.scene.material({ name: "red", baseColorFactor: RED_FACTOR }) : atlasMaterial(cell, ATLAS_TL);
    const uv = glyph === "check" ? CHECK_TL : glyph === "cross" ? X_TL : undefined;
    const mesh = cell.scene.quadMesh(name, r6(w), r6(h), mat, uv);
    const node: Record<string, unknown> = { name, mesh, translation: [r6(cx), r6(cy), r6(-depth)] };
    if (faceOrigin) node.rotation = [0, 1, 0, 0]; // front side towards the origin: what a camera looking down +Z sees
    content.push(doc.push("nodes", node));
    return quadBox(pose, cx, cy, -depth, w / 2, h / 2);
  };
  for (const t of v.tiles) {
    const name = `${t.glyph === "check" ? "check" : "x"}.${pre}${t.id}`;
    const box = addPiece(name, t.depth, t.rect, t.glyph, t.pad ?? PAD);
    if (t.marker === "green")
      cell.addMarker({ id: `${pre}${t.id}`, oracle: "occlude", box, screenBox: screenBoxOf(t.rect), expected: "green", samplePoints: SAMPLES_128 });
    else if (t.marker === "noRed")
      cell.addMarker({ id: `${pre}${t.id}`, oracle: "reveal", box, screenBox: screenBoxOf(t.rect), expected: "green", forbidRed: true });
  }
  if (v.backdropDepth !== undefined) addPiece(`x.${pre}backdrop`, v.backdropDepth, [-3, -3, 3, 3], "red", 0);
  if (v.rearWall) addPiece(`x.${pre}rear`, -3, [-12, -12, 12, 12], "red", 0, true);
  const root: Record<string, unknown> = { name: `${pre}view.content`, children: content };
  if (!isIdentity(pose)) root.matrix = pose.map(clean);
  cell.addChild(doc.push("nodes", root));
  return ids[ids.length - 1];
}

/** Camera tests have no use for the cell's grey backplate and label (they would sit in front of / around the camera): detach them. */
export function dropCellDecor(doc: Doc): void {
  const nodes = doc.json.nodes as { name?: string; children?: number[] }[];
  const root = nodes[doc.json.scenes[0].nodes[0]];
  root.children = (root.children ?? []).filter((c) => nodes[c].name !== "backplate" && nodes[c].name !== "label");
}

/** Non-null assertion helper for params. */
export const num = (p: Params, k: string): number => Number(p[k]);
export const inv = invert;
