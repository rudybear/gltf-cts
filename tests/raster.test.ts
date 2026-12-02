import { unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { encodePng, crc32, RGBAImage, classifyColour, checkMark, crossMark, composeAtlas, renderLabel, glyph, textWidth, FONT_FIRST, FONT_LAST, drawText } from "../src";

function chunks(png: Uint8Array) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: { type: string; data: Uint8Array; crc: number }[] = [];
  let o = 8;
  while (o < png.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    out.push({ type, data: png.subarray(o + 8, o + 8 + len), crc: dv.getUint32(o + 8 + len) });
    o += 12 + len;
  }
  return out;
}

/** Minimal decoder for filter-0 8-bit PNGs (what our encoder writes). */
function decode(png: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const cs = chunks(png);
  const ihdr = new DataView(cs[0].data.buffer, cs[0].data.byteOffset, 13);
  const w = ihdr.getUint32(0);
  const h = ihdr.getUint32(4);
  const ct = cs[0].data[9];
  const idat = unzlibSync(Buffer.concat(cs.filter((c) => c.type === "IDAT").map((c) => c.data)));
  const plte = cs.find((c) => c.type === "PLTE")?.data;
  const bpp = ct === 3 ? 1 : 4;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    expect(idat[y * (w * bpp + 1)]).toBe(0);
    for (let x = 0; x < w; x++) {
      const s = y * (w * bpp + 1) + 1 + x * bpp;
      const d = (y * w + x) * 4;
      if (ct === 3) rgba.set([plte![idat[s] * 3], plte![idat[s] * 3 + 1], plte![idat[s] * 3 + 2], 255], d);
      else rgba.set(idat.subarray(s, s + 4), d);
    }
  }
  return { w, h, rgba };
}

describe("PNG encoder", () => {
  it("has a valid signature and chunk CRCs, and decodes to the source pixels (palette)", () => {
    const img = checkMark(64, { frame: 8 });
    const png = encodePng(img);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const c of chunks(png)) {
      const t = Uint8Array.from(c.type, (x) => x.charCodeAt(0));
      const buf = new Uint8Array(4 + c.data.length);
      buf.set(t);
      buf.set(c.data, 4);
      expect((crc32(buf) ^ 0xffffffff) >>> 0).toBe(c.crc);
    }
    expect(chunks(png).map((c) => c.type)).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
    const d = decode(png);
    expect([d.w, d.h]).toEqual([64, 64]);
    expect(Buffer.from(d.rgba).equals(Buffer.from(img.data))).toBe(true);
  });

  it("writes RGBA when there are translucent pixels or > 256 colours", () => {
    const img = new RGBAImage(20, 20, [10, 20, 30, 255]);
    img.set(3, 3, [1, 2, 3, 100]);
    const png = encodePng(img);
    expect(chunks(png)[0].data[9]).toBe(6);
    expect(Buffer.from(decode(png).rgba).equals(Buffer.from(img.data))).toBe(true);
    const many = new RGBAImage(32, 32);
    for (let i = 0; i < 1024; i++) many.set(i % 32, Math.floor(i / 32), [i & 255, i >> 2, i % 7, 255]);
    expect(chunks(encodePng(many))[0].data[9]).toBe(6);
  });

  it("splits large images into several stored blocks and stays byte-deterministic", () => {
    const big = new RGBAImage(300, 300, [5, 6, 7, 128]); // 360 KB raw > 65535
    const a = encodePng(big);
    expect(encodePng(big)).toEqual(a);
    expect(Buffer.from(decode(a).rgba).equals(Buffer.from(big.data))).toBe(true);
  });
});

describe("marker art", () => {
  it("classifies green and red", () => {
    expect(classifyColour([0, 150, 60, 255])).toBe("green");
    expect(classifyColour([205, 30, 30, 255])).toBe("red");
    expect(classifyColour([255, 255, 255, 255])).toBe("other");
  });
  it("check and X differ in shape as well as colour", () => {
    const c = checkMark(128);
    const x = crossMark(128);
    const mask = (i: RGBAImage) => Array.from<unknown, number>({ length: 128 * 128 }, (_, k) => (i.get(k % 128, Math.floor(k / 128))[0] === 255 && i.get(k % 128, Math.floor(k / 128))[1] === 255 ? 0 : 1));
    const mc = mask(c);
    const mx = mask(x);
    const differing = mc.filter((v, i) => v !== mx[i]).length;
    expect(differing).toBeGreaterThan(1000);
    expect(mc.reduce((a, b) => a + b, 0)).toBeGreaterThan(500);
  });
  it("composes atlases", () => {
    const a = composeAtlas([[checkMark(32), crossMark(32)], [crossMark(32), crossMark(32)]]);
    expect([a.width, a.height]).toEqual([64, 64]);
    expect(classifyColour(a.get(16, 16 + 0))).toBeDefined();
  });
});

describe("bitmap font", () => {
  it("defines every printable ASCII glyph with 5 columns", () => {
    for (let c = FONT_FIRST; c <= FONT_LAST; c++) expect(glyph(String.fromCharCode(c))).toHaveLength(5);
    expect(glyph(" ").every((b) => b === 0)).toBe(true);
    for (let c = FONT_FIRST + 1; c <= FONT_LAST; c++) expect(glyph(String.fromCharCode(c)).some((b) => b !== 0)).toBe(true);
  });
  it("glyphs are distinct", () => {
    const seen = new Set<string>();
    for (let c = FONT_FIRST; c <= FONT_LAST; c++) seen.add(glyph(String.fromCharCode(c)).join(","));
    expect(seen.size).toBe(FONT_LAST - FONT_FIRST + 1);
  });
  it("renders dark text on a light background", () => {
    const img = new RGBAImage(20, 12, [235, 235, 235, 255]);
    drawText(img, "I", 1, 1, 1, [20, 20, 20, 255]);
    expect(img.get(3, 1)).toEqual([20, 20, 20, 255]); // 'I' centre column is column 2
    expect(img.get(0, 0)).toEqual([235, 235, 235, 255]);
    expect(textWidth("AB")).toBe(11);
  });
  it("labels are power-of-two textures with dark ink and a light background", () => {
    const l = renderLabel(["Texture_Sampler_01", "wrapS=REPEAT"]);
    expect(Math.log2(l.image.width) % 1).toBe(0);
    expect(Math.log2(l.image.height) % 1).toBe(0);
    expect(l.width).toBeLessThanOrEqual(l.image.width);
    let dark = 0;
    let light = 0;
    for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) (l.image.get(x, y)[0] < 100 ? dark++ : light++);
    expect(dark).toBeGreaterThan(100);
    expect(light).toBeGreaterThan(dark);
  });
});
