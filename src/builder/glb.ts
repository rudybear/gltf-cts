import { concat, dataUri, padTo } from "./bytes";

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

export interface ParsedGlb {
  chunks: GlbChunk[];
  /** The JSON chunk's text, parsed. */
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Split a GLB into chunk payloads (lengths as stored, padding included) and parse the first (JSON) chunk. */
export function parseGlb(glb: Uint8Array): ParsedGlb {
  const v = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (v.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
  const chunks: GlbChunk[] = [];
  for (let o = 12; o + 8 <= glb.length; ) {
    const len = v.getUint32(o, true);
    chunks.push({ type: v.getUint32(o + 4, true), bytes: glb.subarray(o + 8, o + 8 + len) });
    o += 8 + len;
  }
  if (chunks[0]?.type !== T_JSON) throw new Error("first GLB chunk is not JSON");
  return { chunks, json: JSON.parse(new TextDecoder().decode(chunks[0].bytes)) };
}

/** Assemble chunks exactly as given (no padding added, unlike glb2): for container tests that control padding themselves. */
export function glbRaw(chunks: GlbChunk[]): Uint8Array {
  const body = chunks.map((c) => {
    const h = new Uint8Array(8);
    const v = new DataView(h.buffer);
    v.setUint32(0, c.bytes.length, true);
    v.setUint32(4, c.type, true);
    return concat([h, c.bytes]);
  });
  const head = new Uint8Array(12);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, 12 + body.reduce((n, b) => n + b.length, 0), true);
  return concat([head, ...body]);
}

/**
 * Rewrite a GLB's JSON (e.g. to inject the harness camera) keeping every other chunk byte for byte. The JSON chunk is
 * re-padded with spaces to a multiple of 4, plus as many EXTRA trailing spaces as the original had beyond the minimum
 * (so container tests that pad the JSON chunk generously keep doing so).
 */
export function mapGlbJson(glb: Uint8Array, fn: (json: any) => void): Uint8Array { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { chunks, json } = parseGlb(glb);
  const old = chunks[0].bytes;
  let end = old.length;
  while (end > 0 && old[end - 1] === 0x20) end--;
  const extra = Math.max(0, old.length - end - ((4 - (end % 4)) % 4));
  fn(json);
  const text = new TextEncoder().encode(JSON.stringify(json));
  const total = Math.ceil((text.length + extra) / 4) * 4;
  const out = new Uint8Array(total).fill(0x20);
  out.set(text);
  return glbRaw([{ type: T_JSON, bytes: out }, ...chunks.slice(1)]);
}

/**
 * The glTF JSON of a GLB with its BIN chunk inlined as a data-URI buffer 0 (the "embedded rendition" the CPU evaluator needs).
 * The whole chunk is used, as a viewer that locates the chunk correctly would.
 */
export function glbToEmbeddedJson(glb: Uint8Array): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { chunks, json } = parseGlb(glb);
  const bin = chunks.find((c) => c.type === T_BIN);
  if (bin && json.buffers?.[0] && json.buffers[0].uri === undefined) json.buffers[0].uri = dataUri(bin.bytes);
  return json;
}
