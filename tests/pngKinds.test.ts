import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { RGBAImage, encodePngKind, type PngKindOptions, type RGBA } from "../src";

/** The PNG encoder's colour types and bit depths are checked against pngjs, an independent decoder. */
const decode = (bytes: Uint8Array) => PNG.sync.read(Buffer.from(bytes));
const levels = (bd: number): number[] => Array.from({ length: Math.min(1 << bd, 16) }, (_, i) => Math.round((i * 255) / (Math.min(1 << bd, 16) - 1 || 1)))
  .map((v) => (bd === 1 ? (v > 127 ? 255 : 0) : bd === 2 ? Math.round(v / 85) * 85 : bd === 4 ? Math.round(v / 17) * 17 : v));
/** pngjs writes 0,0,0 under alpha 0 for colour-key transparency: compare alpha everywhere and RGB where visible. */
const sameVisible = (a: Uint8Array | Buffer, b: Uint8Array): void => {
  for (let i = 0; i < b.length; i += 4) {
    expect(a[i + 3]).toBe(b[i + 3]);
    if (b[i + 3] !== 0) expect(Array.from(a.slice(i, i + 3))).toEqual(Array.from(b.slice(i, i + 3)));
  }
};
const grid = (fn: (x: number, y: number) => RGBA): RGBAImage => {
  const img = new RGBAImage(8, 4);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) img.set(x, y, fn(x, y));
  return img;
};

describe("encodePngKind vs pngjs", () => {
  for (const bd of [1, 2, 4, 8, 16] as const) {
    it(`greyscale ${bd}-bit: R = G = B = grey, opaque`, () => {
      const lv = levels(bd);
      const img = grid((x, y) => { const v = lv[(x + y * 3) % lv.length]; return [v, v, v, 255]; });
      const png = decode(encodePngKind(img, { colorType: 0, bitDepth: bd }));
      expect(png.depth).toBe(bd);
      expect(Array.from(png.data)).toEqual(Array.from(img.data));
    });
  }
  for (const bd of [8, 16] as const) {
    it(`greyscale + alpha ${bd}-bit keeps alpha, including alpha 0`, () => {
      const img = grid((x, y) => { const v = (x * 36) & 255; return [v, v, v, [255, 0, 128, 64][(x + y) % 4]]; });
      const png = decode(encodePngKind(img, { colorType: 4, bitDepth: bd }));
      expect(Array.from(png.data)).toEqual(Array.from(img.data));
    });
    it(`RGB ${bd}-bit and RGBA ${bd}-bit`, () => {
      const rgb = grid((x, y) => [x * 30, y * 60, 255 - x * 20, 255]);
      expect(Array.from(decode(encodePngKind(rgb, { colorType: 2, bitDepth: bd })).data)).toEqual(Array.from(rgb.data));
      const rgba = grid((x, y) => [x * 30, y * 60, 255 - x * 20, [0, 255, 100, 7][x % 4]]);
      expect(Array.from(decode(encodePngKind(rgba, { colorType: 6, bitDepth: bd })).data)).toEqual(Array.from(rgba.data));
    });
  }
  for (const bd of [1, 2, 4, 8] as const) {
    it(`palette ${bd}-bit with tRNS alpha`, () => {
      const cols: RGBA[] = [[0, 200, 60, 255], [200, 30, 30, 0], [10, 20, 250, 128], [255, 255, 0, 255]].slice(0, 1 << bd) as RGBA[];
      const img = grid((x, y) => cols[(x + y) % cols.length]);
      const png = decode(encodePngKind(img, { colorType: 3, bitDepth: bd }));
      expect(Array.from(png.data)).toEqual(Array.from(img.data));
    });
  }
  it("tRNS colour key on greyscale and RGB gives alpha 0 for that colour only", () => {
    const g = grid((x) => (x % 2 ? [255, 255, 255, 0] : [85, 85, 85, 255]));
    sameVisible(decode(encodePngKind(g, { colorType: 0, bitDepth: 8, colorKey: [255, 255, 255] })).data, g.data);
    const c = grid((x) => (x % 2 ? [255, 0, 0, 0] : [0, 255, 0, 255]));
    for (const bd of [8, 16] as const) sameVisible(decode(encodePngKind(c, { colorType: 2, bitDepth: bd, colorKey: [255, 0, 0] })).data, c.data);
  });
  it("ancillary chunks are written and readable (gAMA)", () => {
    const opts: PngKindOptions = { colorType: 0, bitDepth: 8, chunks: [["gAMA", Uint8Array.of(0, 1, 0x86, 0xa0)]] };
    const png = decode(encodePngKind(grid(() => [9, 9, 9, 255]), opts));
    expect(png.gamma).toBeCloseTo(1, 5);
  });
  it("rejects what cannot be represented", () => {
    expect(() => encodePngKind(grid(() => [1, 2, 3, 255]), { colorType: 0, bitDepth: 8 })).toThrow(/R = G = B/);
    expect(() => encodePngKind(grid(() => [100, 100, 100, 255]), { colorType: 0, bitDepth: 1 })).toThrow(/exactly/);
    expect(() => encodePngKind(grid((x, y) => [x * 20, y * 20, 0, 255]), { colorType: 3, bitDepth: 2 })).toThrow(/palette/);
  });
  it("is deterministic", () => {
    const img = grid((x, y) => [x * 30, y * 60, 3, 255]);
    expect(encodePngKind(img, { colorType: 2, bitDepth: 16 })).toEqual(encodePngKind(img, { colorType: 2, bitDepth: 16 }));
  });
});

import { fileOf, honouredArt } from "../src/features/textureEmbeddedColour";
import { imageAtlas } from "../src/features/textureImage";
import { iccSwapRedGreen } from "../src/raster/colourData";

describe("embedded colour data fixtures", () => {
  it("the PNGs still decode to the art in an independent decoder and carry their chunks", () => {
    for (const name of ["png-iccp", "png-chrm", "png-gama"]) {
      const bytes = fileOf(name);
      const png = decode(bytes);
      expect(Array.from(png.data).slice(0, 4 * 8), name).toEqual(Array.from(name === "png-gama" ? fileOfArt(name) : imageAtlas().data).slice(0, 4 * 8));
      const text = Buffer.from(bytes).toString("latin1");
      expect(text.includes({ "png-iccp": "iCCP", "png-chrm": "cHRM", "png-gama": "gAMA" }[name]!), name).toBe(true);
    }
    expect(decode(fileOf("png-gama")).gamma).toBeCloseTo(1, 5);
    expect(decode(fileOf("png-chrm")).gamma).toBeCloseTo(0.45455, 5);
  });
  it("the ICC profile is well formed: size, signature, tag table inside the file, swapped colorants", () => {
    const p = iccSwapRedGreen();
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    expect(dv.getUint32(0)).toBe(p.length);
    expect(String.fromCharCode(...p.subarray(36, 40))).toBe("acsp");
    const n = dv.getUint32(128);
    const tags = new Map<string, [number, number]>();
    for (let i = 0; i < n; i++) tags.set(String.fromCharCode(...p.subarray(132 + i * 12, 136 + i * 12)), [dv.getUint32(136 + i * 12), dv.getUint32(140 + i * 12)]);
    for (const [, [off, len]] of tags) expect(off + len).toBeLessThanOrEqual(p.length);
    const xyz = (t: string) => [0, 1, 2].map((k) => dv.getInt32(tags.get(t)![0] + 8 + 4 * k) / 65536);
    expect(xyz("rXYZ")[1]).toBeGreaterThan(0.7); // the "red" colorant is sRGB's green (luminance 0.72)
    expect(xyz("gXYZ")[1]).toBeLessThan(0.3);
  });
  it("JPEG segments are well formed (markers walk to SOS) and the honoured art differs from the stored art where intended", () => {
    for (const name of ["jpeg-icc", "jpeg-exif6"]) {
      const b = fileOf(name);
      const found: number[] = [];
      for (let i = 2; i < b.length && b[i] === 0xff && b[i + 1] !== 0xda; i += 2 + ((b[i + 2] << 8) | b[i + 3])) found.push(b[i + 1]);
      expect(found.slice(0, 2), name).toEqual([0xe0, name === "jpeg-icc" ? 0xe2 : 0xe1]);
    }
    const exif = fileOf("jpeg-exif6");
    const i = exif.findIndex((v, k) => v === 0xff && exif[k + 1] === 0xe1);
    expect(exif[i + 4 + 6 + 8 + 2 + 8]).toBe(6); // orientation value of the single IFD entry
    expect(Array.from(honouredArt("jpeg-exif6").get(1, 1))).not.toEqual(Array.from(imageAtlas().get(1, 1)));
  });
});
function fileOfArt(_n: string): Uint8Array {
  return Uint8Array.from(imageSelf().data);
}
import { RGBAImage as Img } from "../src";
import { glyphTile } from "../src/features/materialCommon";
function imageSelf(): InstanceType<typeof Img> {
  return glyphTile("check", 64, [55, 255, 0, 255], [180, 255, 60, 255]);
}
