import { concat } from "../builder/bytes";
import { RGBAImage } from "./image";

const SIG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, init = 0xffffffff): number {
  let c = init;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c >>> 0;
}
export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32be(n: number): Uint8Array {
  return Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const t = Uint8Array.from(type, (ch) => ch.charCodeAt(0));
  const crc = (crc32(concat([t, data])) ^ 0xffffffff) >>> 0;
  return concat([u32be(data.length), t, data, u32be(crc)]);
}

/** zlib stream made only of stored (uncompressed) deflate blocks: byte-identical on every machine. */
export function zlibStored(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(0x78, 0x01)];
  const MAX = 65535;
  let off = 0;
  do {
    const n = Math.min(MAX, raw.length - off);
    const final = off + n >= raw.length ? 1 : 0;
    parts.push(Uint8Array.of(final, n & 255, n >>> 8, ~n & 255, (~n >>> 8) & 255), raw.subarray(off, off + n));
    off += n;
  } while (off < raw.length);
  parts.push(u32be(adler32(raw)));
  return concat(parts);
}

/**
 * Deterministic PNG encoder. Fully opaque images with <= 256 colours are written as
 * palette (colour type 3, palette in first-seen order); everything else as RGBA8.
 */
export function encodePng(img: RGBAImage): Uint8Array {
  const { width: w, height: h, data } = img;
  const palette = new Map<number, number>();
  let usePalette = true;
  for (let i = 0; i < data.length && usePalette; i += 4) {
    if (data[i + 3] !== 255) {
      usePalette = false;
      break;
    }
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (!palette.has(key)) {
      if (palette.size === 256) usePalette = false;
      else palette.set(key, palette.size);
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = usePalette ? 3 : 6;
  const bpp = usePalette ? 1 : 4;
  const raw = new Uint8Array((w * bpp + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * bpp + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (usePalette) raw[row + 1 + x] = palette.get((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])!;
      else raw.set(data.subarray(i, i + 4), row + 1 + x * 4);
    }
  }
  const parts = [SIG, chunk("IHDR", ihdr)];
  if (usePalette) {
    const plte = new Uint8Array(palette.size * 3);
    for (const [key, idx] of palette) plte.set([(key >> 16) & 255, (key >> 8) & 255, key & 255], idx * 3);
    parts.push(chunk("PLTE", plte));
  }
  parts.push(chunk("IDAT", zlibStored(raw)), chunk("IEND", new Uint8Array(0)));
  return concat(parts);
}

/**
 * Decoder for the PNGs `encodePng` writes (8-bit palette or RGBA, filter none, stored deflate blocks): lets a mutant
 * rewrite re-encode an embedded image with changed texels. Not a general PNG decoder.
 */
export function decodePng(png: Uint8Array): RGBAImage {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let o = 8;
  let w = 0, h = 0, type = 6;
  let palette: Uint8Array = new Uint8Array(0);
  const idat: Uint8Array[] = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    const name = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const data = png.subarray(o + 8, o + 8 + len);
    if (name === "IHDR") {
      w = new DataView(data.buffer, data.byteOffset).getUint32(0);
      h = new DataView(data.buffer, data.byteOffset).getUint32(4);
      type = data[9];
    } else if (name === "PLTE") palette = data;
    else if (name === "IDAT") idat.push(data);
    o += 12 + len;
  }
  const z = concat(idat);
  const parts: Uint8Array[] = [];
  for (let i = 2; ; ) { // stored deflate blocks after the 2-byte zlib header
    const final = z[i] & 1;
    const n = z[i + 1] | (z[i + 2] << 8);
    parts.push(z.subarray(i + 5, i + 5 + n));
    i += 5 + n;
    if (final) break;
  }
  const raw = concat(parts);
  const bpp = type === 3 ? 1 : 4;
  const img = new RGBAImage(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * (w * bpp + 1) + 1 + x * bpp;
      if (type === 3) img.set(x, y, [palette[raw[i] * 3], palette[raw[i] * 3 + 1], palette[raw[i] * 3 + 2], 255]);
      else img.set(x, y, [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]]);
    }
  return img;
}
