import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { main } from "../harness/merge";
import type { Result } from "../harness/report";
import { downscalePng, siteResults } from "../harness/site";

const png = (w: number, h: number, fill: (x: number, y: number) => number[]): Uint8Array => {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.data.set(fill(x, y), (y * w + x) * 4);
  return PNG.sync.write(p);
};
const dims = (b: Uint8Array) => { const p = PNG.sync.read(Buffer.from(b)); return [p.width, p.height]; };

describe("downscalePng", () => {
  it("caps the width by an integer factor and is deterministic", () => {
    const src = png(1500, 2000, (x, y) => [x % 256, y % 256, (x + y) % 256, 255]);
    const a = downscalePng(src), b = downscalePng(src);
    expect(dims(a)).toEqual([250, 334]);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
  it("averages blocks and keeps small images as they are", () => {
    const src = png(800, 2, (x) => (x % 2 ? [200, 100, 0, 255] : [0, 0, 0, 255]));
    const out = PNG.sync.read(Buffer.from(downscalePng(src)));
    expect([out.width, out.height]).toEqual([200, 1]);
    expect([...out.data.slice(0, 4)]).toEqual([100, 50, 0, 255]);
    const small = png(200, 10, () => [1, 2, 3, 255]);
    expect(downscalePng(small)).toBe(small);
  });
  it("handles non-divisible sizes", () => {
    expect(dims(downscalePng(png(401, 101, () => [9, 9, 9, 255])))).toEqual([201, 51]);
  });
});

const res = (o: Partial<Result>): Result => ({ renderer: "sample", test: "T", feature: "f", status: "pass", ...o }) as Result;

describe("siteResults", () => {
  it("keeps real images, repoints mutant images to the golden failure shot or drops them", () => {
    const { results, images } = siteResults([
      res({ image: "images/sample/T.png" }),
      res({ mutant: "m1", image: "images/sample/T.m1.png", golden: "G/T/screenshot/fail-m1.png" }),
      res({ mutant: "m2", image: "images/sample/T.m2.png" })
    ], "../assets");
    expect(images).toEqual(["images/sample/T.png", "images/sample/T.strip.png"]);
    expect(results[0].image).toBe("images/sample/T.png");
    expect(results[1].image).toBe("../assets/G/T/screenshot/fail-m1.png");
    expect(results[2].image).toBeUndefined();
  });
});

describe("merge --site", () => {
  it("copies only downscaled real renders and downscaled goldens", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "merge-site-"));
    const part = path.join(tmp, "part"), big = png(800, 800, () => [10, 20, 30, 255]);
    const put = (rel: string) => { fs.mkdirSync(path.dirname(path.join(part, rel)), { recursive: true }); fs.writeFileSync(path.join(part, rel), big); };
    put("images/sample/T.png"); put("images/sample/T.m1.png");
    put("goldens/sample/G/T/screenshot/screenshot.png"); put("goldens/sample/G/T/screenshot/fail-m1.png");
    const r = (o: object) => ({ renderer: "sample", test: "T", feature: "f", status: "pass", ...o });
    fs.writeFileSync(path.join(part, "report.json"), JSON.stringify({
      summary: { sample: { info: "x", real: {}, mutants: {}, weak: 0 } },
      results: [r({ image: "images/sample/T.png", golden: "G/T/screenshot/screenshot.png" }), r({ mutant: "m1", status: "caught", image: "images/sample/T.m1.png", golden: "G/T/screenshot/fail-m1.png" })]
    }));
    const out = path.join(tmp, "out"), gold = path.join(tmp, "assets");
    main([part, "--out", out, "--goldens", gold, "--site"]);
    expect(fs.existsSync(path.join(out, "images/sample/T.m1.png"))).toBe(false);
    expect(dims(fs.readFileSync(path.join(out, "images/sample/T.png")))).toEqual([200, 200]);
    expect(dims(fs.readFileSync(path.join(gold, "G/T/screenshot/fail-m1.png")))).toEqual([200, 200]);
    const rep = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
    expect(rep.results[1].image).toBe("../assets/G/T/screenshot/fail-m1.png");
    expect(fs.existsSync(path.join(out, rep.results[1].image))).toBe(true);
    fs.rmSync(tmp, { recursive: true });
  });
});

describe("merge --goldens with publishing tiers", () => {
  it("copies goldens (and, with --site, report rows) of hosted tests only", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "merge-pub-"));
    const part = path.join(tmp, "part"), big = png(800, 800, () => [10, 20, 30, 255]);
    const hosted = "Matrix_Material_Clearcoat_01", hidden = "Matrix_Material_Clearcoat_02"; // static sheet 01 is an example, static sheet 02 is not
    const g = (n: string) => `Matrix_Material_Clearcoat/${n}/screenshot/screenshot.png`;
    for (const n of [hosted, hidden]) {
      fs.mkdirSync(path.dirname(path.join(part, "goldens/sample", g(n))), { recursive: true });
      fs.writeFileSync(path.join(part, "goldens/sample", g(n)), big);
    }
    const r = (n: string) => ({ renderer: "sample", test: n, feature: "matrix.material.clearcoat", status: "pass", golden: g(n) });
    fs.writeFileSync(path.join(part, "report.json"), JSON.stringify({ summary: { sample: { info: "x", real: {}, mutants: {}, weak: 0 } }, results: [r(hosted), r(hidden)] }));
    const out = path.join(tmp, "out"), gold = path.join(tmp, "assets");
    main([part, "--out", out, "--goldens", gold, "--site"]);
    expect(fs.existsSync(path.join(gold, g(hosted)))).toBe(true);
    expect(fs.existsSync(path.join(gold, g(hidden)))).toBe(false);
    const rep = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
    expect(rep.results.map((x: { test: string }) => x.test)).toEqual([hosted]);
    fs.rmSync(tmp, { recursive: true });
  });
});

