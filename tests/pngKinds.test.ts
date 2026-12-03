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
