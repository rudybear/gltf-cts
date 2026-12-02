import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { main } from "../harness/run";

const haveChromium = fs.existsSync(chromium.executablePath());

// End to end over Texture_Sampler (10 cells + sheet) with three.js and Babylon.js; skipped where Chromium is not installed.
describe.skipIf(!haveChromium)("render harness smoke", () => {
  it.each(["three", "babylon"])("renders Texture_Sampler with %s: every real asset green, every mutant caught, goldens written", async (renderer) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-render-"));
    const goldens = path.join(dir, "goldens");
    const code = await main(["--renderer", renderer, "--feature", "sampler.wrap", "--out", path.join(dir, "out"), "--goldens", goldens]);
    expect(code).toBe(0);
    const report = JSON.parse(fs.readFileSync(path.join(dir, "out/report.json"), "utf8"));
    const real = report.results.filter((r: any) => !r.mutant);
    expect(real).toHaveLength(11);
    expect(real.every((r: any) => r.status === "pass")).toBe(true);
    const mutants = report.results.filter((r: any) => r.mutant);
    expect(mutants.length).toBeGreaterThan(20);
    expect(mutants.every((r: any) => r.status === "caught")).toBe(true);
    // A non-sharded run chooses the reference renderer among those that ran (here only this one, which passes).
    {
      expect(fs.existsSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_01/screenshot/screenshot.png"))).toBe(true);
      expect(fs.existsSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_Sheet/screenshot/screenshot.png"))).toBe(true);
      expect(fs.readdirSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_01/screenshot")).some((f) => f.startsWith("fail-"))).toBe(true);
      expect(report.results.find((r: any) => !r.mutant && r.golden).goldenSource).toBe(renderer);
    }
    expect(fs.existsSync(path.join(dir, "out/report.md"))).toBe(true);
    expect(Object.keys(report.summary)).toEqual([renderer]);
    expect(fs.existsSync(path.join(dir, `out/images/${renderer}/Texture_Sampler_01.png`))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  // Animated asset: rendered at every sample time; the real asset passes at all of them, every mutant is caught at some time.
  it.each(["three", "babylon"])("renders an animated lockstep test with %s at every sample time", async (renderer) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-render-anim-"));
    const goldens = path.join(dir, "goldens");
    const code = await main(["--renderer", renderer, "--feature", "animation.sampler", "--where", "case=single;interpolation=LINEAR", "--out", path.join(dir, "out"), "--goldens", goldens]);
    const report = JSON.parse(fs.readFileSync(path.join(dir, "out/report.json"), "utf8"));
    expect(code, JSON.stringify(report.results.filter((r: any) => r.status === "fail" || r.status === "missed" || r.status === "error"))).toBe(0);
    const real = report.results.filter((r: any) => !r.mutant);
    expect(real).toHaveLength(1);
    expect(real[0].status).toBe("pass");
    const mutants = report.results.filter((r: any) => r.mutant);
    expect(mutants.length).toBeGreaterThanOrEqual(3);
    expect(mutants.every((r: any) => r.status === "caught")).toBe(true);
    expect(fs.existsSync(path.join(dir, `out/images/${renderer}/Animation_Sampler_${String(real[0].test).slice(-2)}.strip.png`))).toBe(true);
    if (renderer === "three") expect(fs.existsSync(path.join(goldens, `Animation_Sampler/${real[0].test}/screenshot/strip.png`))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  it("rejects an unknown --renderer", async () => {
    expect(await main(["--renderer", "bogus"])).toBe(2);
  });
});
