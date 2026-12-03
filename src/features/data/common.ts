/**
 * Shared pieces of the data-level modules (JSON forms, URIs, containers, accessors; audit section B1): the standard check plate and mutant helpers.
 */
import { dataUri, f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { b64decode } from "../../oracle/sceneEval";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, normalsZ } from "../geom/common";
import type { GltfJson } from "../types";

export { mutant } from "../geom/common";

export interface PlateParts {
  attributes: Record<string, number>;
  indices: number;
  mesh: number;
  node: number;
}
/**
 * The standard test object: the red X plate under a check plate (tight POSITION / TEXCOORD_0 / NORMAL, u16 indices, atlas image ATLAS_BL). The plate shows the
 * green check only when every datum it depends on was read correctly. `check: false` builds the X plate only (negative / refusal cells).
 */
export function standardPlate(cell: CellBuilder, opts: { marker?: boolean } = {}): PlateParts {
  const doc = cell.scene.doc;
  addXPlate(cell);
  const pts = corners();
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pts.flat(), ...(Object.values(bounds(pts)) as [number[], number[]])),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_BL).flat()),
    NORMAL: normalsZ(doc, 4)
  };
  const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
  const node = cell.scene.node({ name: "check.plate", mesh });
  cell.addChild(node);
  if (opts.marker !== false) addCheckMarker(cell);
  return { attributes, indices, mesh, node };
}

/** A viewer that refuses (or silently drops) what it cannot parse: the check plate is gone and the red X shows. */
export function dropCheckPlate(j: GltfJson): void {
  const gone = new Set<number>((j.meshes ?? []).flatMap((m: any, i: number) => (String(m.name).startsWith("check") ? [i] : []))); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const n of j.nodes ?? []) if (n.mesh !== undefined && gone.has(n.mesh)) delete n.mesh; // a mesh with no primitives is invalid glTF: remove the node's mesh instead
}
/** Index of the node / mesh / material / image named `name`. */
export const named = (arr: { name?: string }[] | undefined, name: string): number => (arr ?? []).findIndex((x) => x.name === name);

/* ------------------------------------------------------------------ geometry in an extra buffer (buffer 1) */
const DECOY_DX = 5;
/** POSITION (4 x vec3) then TEXCOORD_0 (4 x vec2) of the check plate: 80 bytes. `dx` shifts the plate sideways (decoy data: the plate lands off the red X). */
export function plateGeometryBytes(dx = 0): Uint8Array {
  const pts = corners();
  return f32([...pts.flatMap((p) => [p[0] + dx, p[1], p[2]]), ...cornerUvs(CHECK_BL).flat()]);
}
export const decoyGeometryBytes = (): Uint8Array => plateGeometryBytes(DECOY_DX);
/** Copy of `bytes` (a whole buffer) with the 4 POSITION vertices at `byteOffset` moved sideways: the buffer a viewer would read if it picked the wrong file / range. */
export function shiftedPositions(bytes: Uint8Array, byteOffset: number, count = 4, dx = DECOY_DX): Uint8Array {
  const out = bytes.slice();
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < count; i++) v.setFloat32(byteOffset + i * 12, v.getFloat32(byteOffset + i * 12, true) + dx, true);
  return out;
}
/** Byte offset of the check plate's POSITION data inside buffer 0 (single-buffer assets). */
export function checkPositionOffset(j: GltfJson): number {
  const m = j.meshes.find((x: any) => x.name === "check.plate"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const a = j.accessors[m.primitives[0].attributes.POSITION];
  return (j.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
}

/**
 * The check plate with POSITION and TEXCOORD_0 in an extra buffer 1 (indices, NORMAL, backplate and the X plate stay in buffer 0). `opts` is passed to
 * `Doc.addBuffer` (a data-URI string override, an external file name ...). Returns the buffer index and its bytes.
 */
export function plateInBuffer1(cell: CellBuilder, opts: Parameters<CellBuilder["scene"]["doc"]["addBuffer"]>[1] = {}): { buffer: number; bytes: Uint8Array } {
  const doc = cell.scene.doc;
  addXPlate(cell);
  const pts = corners();
  const bytes = plateGeometryBytes();
  const buffer = doc.addBuffer(bytes, opts);
  const pv = doc.push("bufferViews", { buffer, byteOffset: 0, byteLength: 48, target: 34962 });
  const uv = doc.push("bufferViews", { buffer, byteOffset: 48, byteLength: 32, target: 34962 });
  const attributes: Record<string, number> = {
    POSITION: doc.addAccessor({ bufferView: pv, componentType: CT.f32, count: 4, type: "VEC3", ...bounds(pts) }),
    TEXCOORD_0: doc.addAccessor({ bufferView: uv, componentType: CT.f32, count: 4, type: "VEC2" }),
    NORMAL: normalsZ(doc, 4)
  };
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
  cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
  addCheckMarker(cell);
  return { buffer, bytes };
}

/** Rewrite the bytes of buffer 0 of an embedded glTF (mutants that model a viewer reading different data). */
export function patchBuffer0(j: GltfJson, fn: (bytes: Uint8Array) => Uint8Array): void {
  const bytes = fn(b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]));
  j.buffers[0] = { ...j.buffers[0], byteLength: bytes.length, uri: dataUri(bytes) };
}
