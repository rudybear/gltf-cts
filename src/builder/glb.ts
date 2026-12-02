import { concat, padTo } from "./bytes";

export const T_JSON = 0x4e4f534a;
export const T_BIN = 0x004e4942;

export interface GlbChunk {
  type: number;
  bytes: Uint8Array;
}

/** GLB v2: JSON padded with 0x20, BIN with 0x00, chunk lengths multiples of 4. */
export function glb2(chunks: GlbChunk[]): Uint8Array {
  const body = chunks.map((c) => {
    const bytes = padTo(c.bytes, 4, c.type === T_JSON ? 0x20 : 0);
    const h = new Uint8Array(8);
    const v = new DataView(h.buffer);
    v.setUint32(0, bytes.length, true);
    v.setUint32(4, c.type, true);
    return concat([h, bytes]);
  });
  const total = 12 + body.reduce((n, b) => n + b.length, 0);
  const head = new Uint8Array(12);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  return concat([head, ...body]);
}
