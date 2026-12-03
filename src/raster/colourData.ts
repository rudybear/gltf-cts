/**
 * Embedded colour-space and orientation data for image fixtures (G44): a deterministic ICC profile, PNG colour chunks (iCCP, gAMA,
 * cHRM, sRGB), JPEG APP segments (ICC_PROFILE, Exif orientation) and the pixel transforms a viewer that HONOURS that data applies.
 * Browser-safe, byte-deterministic. The glTF spec says all of it is to be ignored (colour data MUST, Exif SHOULD), so the fixtures
 * are images whose honoured reading is visibly wrong.
 */
import { concat } from "../builder/bytes";
import type { RGBAImage } from "./image";
import { RGBAImage as Image } from "./image";
import { zlibStored } from "./png";

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const s15 = (x: number): number[] => u32(Math.round(x * 65536) >>> 0);
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
const pad4 = (a: number[]): number[] => { const o = [...a]; while (o.length % 4) o.push(0); return o; };

/** D50-adapted sRGB colorants (the values of the ICC sRGB profiles). */
const SRGB_XYZ = { r: [0.4360747, 0.2225045, 0.0139322], g: [0.3850649, 0.7168786, 0.0971045], b: [0.1430804, 0.0606169, 0.7141733] };

/**
 * A minimal ICC v2 matrix / TRC display profile (gamma 2.2) whose RED and GREEN colorants are exchanged: an image tagged with it that is
 * converted to sRGB comes out with red and green swapped (pixel (0, 255, 255) turns into (255, 0, 255)).
 */
export function iccSwapRedGreen(): Uint8Array {
  const xyz = (v: number[]) => [...ascii("XYZ "), 0, 0, 0, 0, ...s15(v[0]), ...s15(v[1]), ...s15(v[2])];
  const curv = [...ascii("curv"), 0, 0, 0, 0, ...u32(1), 0x02, 0x33, 0, 0]; // one entry: gamma as u8Fixed8 (2.2)
  const text = (s: string) => [...ascii("text"), 0, 0, 0, 0, ...ascii(s), 0];
  const desc = (s: string) => [...ascii("desc"), 0, 0, 0, 0, ...u32(s.length + 1), ...ascii(s), 0, ...u32(0), ...u32(0), 0, 0, ...new Array(67).fill(0)];
  const tags: [string, number[]][] = [
    ["desc", desc("gltf-cts swapped red-green")],
    ["wtpt", xyz([0.9642, 1, 0.8249])],
    ["cprt", text("CC0")],
    ["rXYZ", xyz(SRGB_XYZ.g)],
    ["gXYZ", xyz(SRGB_XYZ.r)],
    ["bXYZ", xyz(SRGB_XYZ.b)],
    ["rTRC", curv],
    ["gTRC", curv],
    ["bTRC", curv]
  ];
  let offset = 128 + 4 + tags.length * 12;
  const table: number[] = [...u32(tags.length)];
  const body: number[] = [];
  for (const [sig, data] of tags) {
    const d = pad4(data);
    table.push(...ascii(sig), ...u32(offset), ...u32(data.length));
    body.push(...d);
    offset += d.length;
  }
  const size = 128 + table.length + body.length;
  const header = new Array(128).fill(0);
  header.splice(0, 4, ...u32(size));
  header.splice(8, 4, 2, 0x10, 0, 0); // version 2.1
  header.splice(12, 4, ...ascii("mntr"));
  header.splice(16, 4, ...ascii("RGB "));
  header.splice(20, 4, ...ascii("XYZ "));
  header.splice(24, 12, 0x07, 0xe0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0); // 2016-01-01 00:00:00
  header.splice(36, 4, ...ascii("acsp"));
  header.splice(68, 12, ...s15(0.9642), ...s15(1), ...s15(0.8249)); // PCS illuminant D50
  return Uint8Array.from([...header, ...table, ...body]);
}

/* ---------- PNG chunks (data of the chunk, to be passed to encodePngKind) ---------- */
export const pngChunks = {
  /** iCCP: profile name, compression method 0 (zlib), the profile. */
  iCCP: (profile: Uint8Array): [string, Uint8Array] => ["iCCP", concat([Uint8Array.from([...ascii("swap"), 0, 0]), zlibStored(profile)])],
  /** gAMA: the file gamma, 1 / decoding exponent, times 100000 (45455 = sRGB's 1 / 2.2, 100000 = linear data). */
  gAMA: (gamma: number): [string, Uint8Array] => ["gAMA", Uint8Array.from(u32(Math.round(gamma * 100000)))],
  /** cHRM: white point, red, green, blue chromaticities times 100000. */
  cHRM: (c: { w: [number, number]; r: [number, number]; g: [number, number]; b: [number, number] }): [string, Uint8Array] =>
    ["cHRM", Uint8Array.from([c.w, c.r, c.g, c.b].flatMap((p) => p.flatMap((x) => u32(Math.round(x * 100000)))))],
  /** sRGB: rendering intent (0 perceptual). */
  sRGB: (intent = 0): [string, Uint8Array] => ["sRGB", Uint8Array.of(intent)],
  /** sBIT: significant bits of an 8-bit RGB image. */
  sBIT: (bits: [number, number, number]): [string, Uint8Array] => ["sBIT", Uint8Array.from(bits)]
};
export const SRGB_CHRM = { w: [0.3127, 0.329] as [number, number], r: [0.64, 0.33] as [number, number], g: [0.3, 0.6] as [number, number], b: [0.15, 0.06] as [number, number] };
/** sRGB primaries with the red and green chromaticities exchanged: honouring them swaps red and green. */
export const SWAPPED_CHRM = { ...SRGB_CHRM, r: SRGB_CHRM.g, g: SRGB_CHRM.r };

/* ---------- JPEG segments ---------- */
const seg = (marker: number, payload: number[]): number[] => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload];
/** APP2 ICC_PROFILE segment (single chunk). */
export const jpegIccSegment = (profile: Uint8Array): number[] => seg(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1, ...profile]);
/** APP1 Exif segment holding only the Orientation tag (1..8), little-endian TIFF. */
export const jpegExifOrientationSegment = (orientation: number): number[] =>
  seg(0xe1, [...ascii("Exif"), 0, 0, 0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
/** Insert segments right after the JFIF APP0 segment of a JPEG written by encodeJpeg (or after SOI when there is none). */
export function jpegInsert(jpeg: Uint8Array, segments: number[][]): Uint8Array {
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4] << 8) | jpeg[5]);
  return concat([jpeg.subarray(0, at), Uint8Array.from(segments.flat()), jpeg.subarray(at)]);
}

/* ---------- what a viewer that honours the data shows ---------- */
export const mapTexels = (img: RGBAImage, fn: (x: number, y: number, t: [number, number, number, number]) => [number, number, number, number]): RGBAImage => {
  const out = new Image(img.width, img.height);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) out.set(x, y, fn(x, y, img.get(x, y)));
  return out;
};
/** Colour conversion of the swapped-colorant profile / cHRM: red and green exchanged. */
export const swapRedGreen = (img: RGBAImage): RGBAImage => mapTexels(img, (_x, _y, t) => [t[1], t[0], t[2], t[3]]);
/** Exif orientation applied to a SQUARE image: the displayed image of a viewer that honours the tag (1 = unchanged). */
export function applyOrientation(img: RGBAImage, orientation: number): RGBAImage {
  const n = img.width;
  if (img.height !== n) throw new Error("square images only");
  const from = (x: number, y: number): [number, number] => {
    switch (orientation) {
      case 2: return [n - 1 - x, y];
      case 3: return [n - 1 - x, n - 1 - y];
      case 4: return [x, n - 1 - y];
      case 5: return [y, x];
      case 6: return [y, n - 1 - x];
      case 7: return [n - 1 - y, n - 1 - x];
      case 8: return [n - 1 - y, x];
      default: return [x, y];
    }
  };
  return mapTexels(img, (x, y) => { const [a, b] = from(x, y); return img.get(a, b); });
}
