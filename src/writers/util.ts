/** Helpers shared by the writers and their mutants. */
import { dataUri } from "../builder/bytes";
import { loadBuffers, readAccessor } from "../oracle/sceneEval";
import type { V } from "../probes";
import type { CellRecord, Json } from "./types";

export const POINTER_EXT = "KHR_animation_pointer";

/** Flat numbers of a property value. */
export const flat = (v: V): number[] => (Array.isArray(v) ? v : [typeof v === "boolean" ? (v ? 1 : 0) : v]);

/** Set the property addressed by an Object Model pointer (`/materials/2/extensions/X/y`, `/nodes/3/weights/0`) inside the JSON to `v`. */
export function setByPointer(json: Json, pointer: string, v: V): boolean {
  const segs = pointer.split("/").slice(1);
  let o: Json = json;
  for (const s of segs.slice(0, -1)) {
    o = o?.[s];
    if (o === undefined || o === null) return false;
  }
  o[segs[segs.length - 1]] = Array.isArray(v) ? [...v] : v;
  return true;
}

/** Every pointer channel of the asset (animation, channel). */
export const pointerChannels = (json: Json): { anim: Json; channel: Json }[] =>
  (json.animations ?? []).flatMap((anim: Json) => anim.channels.filter((c: Json) => c.target?.path === "pointer").map((channel: Json) => ({ anim, channel })));
export const channelPointer = (c: Json): string => c.target.extensions[POINTER_EXT].pointer;

/** The channels of `json` that drive one of `cells`. */
export function channelsOf(json: Json, cells: CellRecord[]): { anim: Json; channel: Json; cell: CellRecord }[] {
  const byPointer = new Map(cells.map((c) => [c.pointer, c]));
  return pointerChannels(json).flatMap(({ anim, channel }) => {
    const cell = byPointer.get(channelPointer(channel));
    return cell ? [{ anim, channel, cell }] : [];
  });
}

/**
 * Replace the elements of an accessor (decoded, one number[] per element) with `fn(rows)`, in place in the data URI of its buffer.
 * Only the float32 and unsigned byte accessors the writers produce are supported.
 */
export function mapAccessor(json: Json, index: number, fn: (rows: number[][]) => number[][]): void {
  const bufs = loadBuffers(json);
  const rows = readAccessor(json, bufs, index);
  const out = fn(rows);
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView];
  const n = rows[0].length;
  const size = acc.componentType === 5126 ? 4 : 1;
  const buf = bufs[view.buffer];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  out.forEach((el, i) => el.forEach((x, c) => {
    const at = base + (i * n + c) * size;
    if (acc.componentType === 5126) dv.setFloat32(at, x, true);
    else dv.setUint8(at, x);
  }));
  json.buffers[view.buffer] = { byteLength: buf.length, uri: dataUri(buf) };
}
