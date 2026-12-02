import { sha256 } from "./sha256";

export const enc = new TextEncoder();

function typed(arr: ArrayBufferView): Uint8Array {
  return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
}
/** Little-endian typed encoders (the host is assumed little-endian, as are all supported targets). */
export const f32 = (v: number[]): Uint8Array => typed(new Float32Array(v));
export const u16 = (v: number[]): Uint8Array => typed(new Uint16Array(v));
export const u32 = (v: number[]): Uint8Array => typed(new Uint32Array(v));
export const u8 = (v: number[]): Uint8Array => Uint8Array.from(v);

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function padTo(bytes: Uint8Array, n: number, fill = 0): Uint8Array {
  const r = bytes.length % n;
  if (r === 0) return bytes;
  const out = new Uint8Array(bytes.length + (n - r));
  out.set(bytes);
  out.fill(fill, bytes.length);
  return out;
}

export const pretty = (o: unknown): Uint8Array => enc.encode(JSON.stringify(o, null, 2) + "\n");
export const compact = (o: unknown): Uint8Array => enc.encode(JSON.stringify(o));
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function b64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}
export const dataUri = (bytes: Uint8Array, mime = "application/octet-stream"): string =>
  `data:${mime};base64,${b64(bytes)}`;
export const sha256hex = (bytes: Uint8Array): string => sha256(bytes);
export function fromB64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].reduce((a, k) => (a << 6) | Math.max(0, B64.indexOf(clean[i + k] ?? "A")), 0);
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}
/** Bytes of a `data:...;base64,` URI. */
export const fromDataUri = (uri: string): Uint8Array => fromB64(uri.slice(uri.indexOf(",") + 1));
