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
    // Goldens always come from three.js.
    if (renderer === "three") {
      expect(fs.existsSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_01/screenshot/screenshot.png"))).toBe(true);
      expect(fs.existsSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_Sheet/screenshot/screenshot.png"))).toBe(true);
      expect(fs.readdirSync(path.join(goldens, "Texture_Sampler/Texture_Sampler_01/screenshot")).some((f) => f.startsWith("fail-"))).toBe(true);
    } else expect(fs.existsSync(goldens)).toBe(false);
    expect(fs.existsSync(path.join(dir, "out/report.md"))).toBe(true);
    expect(Object.keys(report.summary)).toEqual([renderer]);
    expect(fs.existsSync(path.join(dir, `out/images/${renderer}/Texture_Sampler_01.png`))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  it("rejects an unknown --renderer", async () => {
    expect(await main(["--renderer", "bogus"])).toBe(2);
  });
});
