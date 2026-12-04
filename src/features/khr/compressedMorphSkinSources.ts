/**
 * Sources of the compressed morph-target / skin assets (ext.compressedMorphSkin): the data the Node-side generator (scripts/compressedCodec.ts) encodes into the
 * committed blobs (src/features/khr/blobs/morphSkin.ts) and the DECOY fallback bytes. Browser-safe, no encoder in here.
 *
 * Both uses SQUEEZE the base plate and let the morph delta / the joint translations stretch it back to the exact check plate (the ✓ plate of the occlusion
 * family, 0.86 square): a vertex whose delta or joint is taken from the WRONG vertex lands on the wrong corner and the plate is a bow-tie, so the red X shows.
 *   morph: base = corners x 0.5 (both axes), delta_v = corners_v x 0.5, weight 1 (mesh.weights)
 *   skin:  base = corners with x x 0.5, joint 0 (translation -w/4) for the left corners BL, TL, joint 1 (+w/4) for the right ones, weight 1
 */
import { CHECK_SIZE, CHECK_Z, corners } from "../geom/common";
import { uvRounded } from "./compressedSources";

export type MsUse = "morph" | "skin";
const P = corners(CHECK_SIZE, CHECK_Z); // BL, BR, TR, TL
const r = (x: number) => Math.fround(x);

export const MS_MORPH_BASE: number[] = P.flatMap(([x, y, z]) => [r(x * 0.5), r(y * 0.5), z]);
export const MS_MORPH_DELTA: number[] = P.flatMap(([x, y]) => [r(x * 0.5), r(y * 0.5), 0]);
export const MS_SKIN_BASE: number[] = P.flatMap(([x, y, z]) => [r(x * 0.5), y, z]);
/** Joint of source vertex v (BL, BR, TR, TL). */
export const MS_SKIN_JOINT = [0, 1, 1, 0];
export const MS_SKIN_T: [number, number, number][] = [[-CHECK_SIZE / 4, 0, 0], [CHECK_SIZE / 4, 0, 0]];
/** TEXCOORD_0 of the plate (the plain check atlas window), part of the Draco stream so that only the morph delta / skin attributes stay plain beside it. */
export const MS_UV: number[] = uvRounded("plain");
export const baseOf = (use: MsUse): number[] => (use === "morph" ? MS_MORPH_BASE : MS_SKIN_BASE);

const bounds = (flat: number[]) => ({ min: [0, 1, 2].map((a) => Math.min(...flat.filter((_, k) => k % 3 === a))), max: [0, 1, 2].map((a) => Math.max(...flat.filter((_, k) => k % 3 === a))) });
export const msBounds = (use: MsUse) => bounds(baseOf(use));
/** Decoy positions of the fallback accessors: BL, TR, BL, TR (same bounds as the base, no area). */
export const msDecoyPositions = (use: MsUse): number[] => {
  const b = baseOf(use);
  const v = (i: number) => b.slice(3 * i, 3 * i + 3);
  return [...v(0), ...v(2), ...v(0), ...v(2)];
};

// ----------------------------------------------------------------------------------------------------------- meshopt streams
const bytesOf = (a: ArrayBufferView): Uint8Array => new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
export interface MsStream { name: string; stride: number; count: number; raw: Uint8Array }
export const MS_STREAMS: Record<string, MsStream> = {
  morphBase: { name: "morphBase", stride: 12, count: 4, raw: bytesOf(new Float32Array(MS_MORPH_BASE)) },
  morphDelta: { name: "morphDelta", stride: 12, count: 4, raw: bytesOf(new Float32Array(MS_MORPH_DELTA)) },
  skinBase: { name: "skinBase", stride: 12, count: 4, raw: bytesOf(new Float32Array(MS_SKIN_BASE)) },
  skinJoints: { name: "skinJoints", stride: 4, count: 4, raw: Uint8Array.from(MS_SKIN_JOINT.flatMap((j) => [j, 0, 0, 0])) },
  skinWeights: { name: "skinWeights", stride: 4, count: 4, raw: Uint8Array.from(MS_SKIN_JOINT.flatMap(() => [255, 0, 0, 0])) }
};
/** Fallback (decoy) bytes of a stream: collapsed positions, zero deltas, every vertex on joint 1 (the weights stay valid: they sum to 1). */
export function msDecoy(name: string): Uint8Array {
  switch (name) {
    case "morphBase": return bytesOf(new Float32Array(msDecoyPositions("morph")));
    case "skinBase": return bytesOf(new Float32Array(msDecoyPositions("skin")));
    case "morphDelta": return new Uint8Array(48);
    case "skinJoints": return Uint8Array.from(MS_SKIN_JOINT.flatMap(() => [1, 0, 0, 0]));
    case "skinWeights": return Uint8Array.from(MS_SKIN_JOINT.flatMap(() => [255, 0, 0, 0]));
  }
  throw new Error(`no decoy for ${name}`);
}
