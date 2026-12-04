import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, manifestFor, planTests, validPermutations } from "../src";
import { classifyColour } from "../src/raster/markers";
import { acceptedIssue } from "../src/validate";
import { linearToSrgb8 } from "../src/oracle/material";

const dec = new TextDecoder();
const MODULES = ["ext.lightGates", "ext.furnaceGates", "ext.retroGates"];

/** The spec's thin-film Fresnel (KHR_materials_iridescence README, "Iridescence Fresnel": Belcour / Barla, two Fourier terms) at normal incidence. */
const sq = (x: number) => x * x;
const ior2f0 = (t: number, i: number) => sq((t - i) / (t + i));
function sensitivity(opd: number, shift: number[]): number[] {
  const phase = 2 * Math.PI * opd * 1e-9;
  const val = [5.4856e-13, 4.4201e-13, 5.2481e-13], pos = [1.681e6, 1.7953e6, 2.2084e6], vr = [4.3278e9, 9.3046e9, 6.6121e9];
  const xyz = [0, 1, 2].map((k) => val[k] * Math.sqrt(2 * Math.PI * vr[k]) * Math.cos(pos[k] * phase + shift[k]) * Math.exp(-sq(phase) * vr[k]));
  xyz[0] += 9.747e-14 * Math.sqrt(2 * Math.PI * 4.5282e9) * Math.cos(2.2399e6 * phase + shift[0]) * Math.exp(-4.5282e9 * sq(phase));
  const x = xyz.map((v) => v / 1.0685e-7);
  return [3.2404542 * x[0] - 1.5371385 * x[1] - 0.4985314 * x[2], -0.969266 * x[0] + 1.8760108 * x[1] + 0.041556 * x[2], 0.0556434 * x[0] - 0.2040259 * x[1] + 1.0572252 * x[2]];
}
function thinFilm(filmIor: number, f0: number, thickness: number): number[] {
  const r12 = ior2f0(filmIor, 1), t121 = 1 - r12;
  const sb = Math.sqrt(f0 + 1e-4), baseIor = (1 + sb) / (1 - sb);
  const r23 = ior2f0(baseIor, filmIor);
  const opd = 2 * filmIor * thickness;
  const phi = Math.PI + (baseIor < filmIor ? Math.PI : 0); // phi12 = 0 (film denser than air) so phi21 = pi; phi23 = pi when the base IOR is below the film's
  const r123 = Math.min(0.9999, Math.max(1e-5, r12 * r23)), root = Math.sqrt(r123);
  const rs = (sq(t121) * r23) / (1 - r123);
  let I = [r12 + rs, r12 + rs, r12 + rs];
  let cm = rs - t121;
  for (let m = 1; m <= 2; m++) {
    cm *= root;
    const s = sensitivity(m * opd, [m * phi, m * phi, m * phi]);
    I = I.map((v, k) => v + cm * 2 * s[k]);
  }
  return I.map((v) => Math.max(0, v));
}

describe("ext.lightGates light budget", () => {
  // peak of a GGX lobe (alpha 0.0625) with Smith-correlated visibility at N = V = L, per unit lux and unit F: D * Vis = 81.5 * 0.25
  const PEAK = 1 / (Math.PI * 0.0625 ** 2) * 0.25;
  const srgb = (lin: number) => linearToSrgb8(Math.min(1, lin));
  it("the iridescence thicknesses: the film turns F0 0.04 into ~0.8 (green) / ~1.06 (red) and the chosen wrong thicknesses are small in the light's channel", () => {
    expect(thinFilm(5, 0.04, 130)[1]).toBeGreaterThan(0.75); // G at the 'green' thickness
    expect(thinFilm(5, 0.04, 130)[0]).toBeLessThan(0.25);
    expect(thinFilm(5, 0.04, 100)[0]).toBeGreaterThan(0.95); // R at the 'red' thickness
    expect(thinFilm(5, 0.04, 100)[1]).toBeLessThan(0.4);
    expect(thinFilm(5, 0.04, 160)[0]).toBeGreaterThan(0.85);
    expect(thinFilm(1.3, 0.04, 130)[1]).toBeLessThan(0.02); // film ior left at its default: no highlight at all
    // the cross-fade lights (lux 0.045): thickness 130 wins green, 100 / 160 win red
    const px = (F: number[]) => F.map((f) => srgb(f * PEAK * 0.045));
    const [r130, g130] = px(thinFilm(5, 0.04, 130));
    expect(classifyColour([r130, g130, 0])).toBe("green");
    for (const t of [100, 160]) {
      const [r, g] = px(thinFilm(5, 0.04, t));
      expect(classifyColour([r, g, 0]), `thickness ${t}`).toBe("red");
    }
  });
  it("ior 10 gives F0 0.669, ~17x the default: the lobe at lux 0.055 is bright over a 0.31 bed, the default one is not", () => {
    const f0 = ior2f0(10, 1);
    expect(f0).toBeCloseTo(0.669, 2);
    const bright = srgb(f0 * PEAK * 0.055), dim = srgb(0.04 * PEAK * 0.055);
    const bed = srgb(0.31);
    expect(bright - bed).toBeGreaterThan(60); // green wins
    expect(bed - dim).toBeGreaterThan(80); // the default reading leaves the red bed
  });
  it("the F0 clamp gate: clamp-then-weight gives F0 0.05, the unclamped product saturates", () => {
    const good = srgb(Math.min(0.04 * 1000, 1) * 0.05 * PEAK * 0.04), bad = srgb(Math.min(0.04 * 1000 * 0.05, 1) * PEAK * 0.04);
    expect(124 - good).toBeGreaterThan(60); // green bed 124 wins
    expect(bad - 124).toBeGreaterThan(80); // red highlight wins
  });
});

describe("validator exception", () => {
  it("acceptedIssue names the Material_FurnaceGates permutation of vol-no-trans (a volume without transmission is the behaviour under test)", () => {
    const { valid } = validPermutations(getFeature("ext.furnaceGates")!);
    const n = valid.findIndex((p) => p.gate === "vol-no-trans") + 1;
    const issue = { code: "KHR_MATERIALS_VOLUME_NO_TRANSMISSION", severity: 1, message: "", pointer: "" } as Parameters<typeof acceptedIssue>[1];
    expect(acceptedIssue(`Material_FurnaceGates_${String(n).padStart(2, "0")}`, issue)).toBeTruthy();
    expect(acceptedIssue(`Material_FurnaceGates_${String(n === 1 ? 2 : 1).padStart(2, "0")}`, issue)).toBeUndefined();
  });
});

describe("gate modules", () => {
  for (const id of MODULES) {
    const f = getFeature(id)!;
    it(`${id}: one reveal marker per cell, every gate has mutants, every rewrite changes its asset, lights / staging as declared`, () => {
      const lighting = id === "ext.lightGates" || id === "ext.retroGates" ? "asset" : "furnace";
      for (const e of manifestFor({ features: [id], layouts: ["cells"] })) expect(e.lighting).toBe(lighting);
      const seen = new Set<string>();
      const { valid } = validPermutations(f);
      expect(valid.length).toBeGreaterThan(10);
      for (const p of valid) {
        const plan = planTests({ features: [id], where: { gate: [String(p.gate)] } })[0];
        const { doc, markers } = buildCellAsset(plan);
        expect(markers.map((m) => [m.id, m.oracle])).toEqual([["gate", "reveal"]]);
        const json = JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!));
        expect(json.extensionsUsed).toEqual(expect.arrayContaining(f.extensionsUsed!));
        if (lighting === "asset") expect(json.extensions.KHR_lights_punctual.lights.length, String(p.gate)).toBeGreaterThan(0);
        const mine = f.mutants!.filter((m) => !m.appliesTo || m.appliesTo(p));
        expect(mine.length, `${p.gate} has mutants`).toBeGreaterThan(0);
        for (const m of mine) {
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          expect(JSON.stringify(clone), `${m.id} on ${p.gate}`).not.toBe(JSON.stringify(json));
          seen.add(m.id);
        }
      }
      for (const m of f.mutants!) expect(seen.has(m.id), `${m.id} applies somewhere`).toBe(true);
    });
  }
});
