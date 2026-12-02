import { describe, expect, it } from "vitest";
import {
  buildCellAsset, planTests, sampleNearest, simulateUvSelect, textureSampler, validPermutations, wrapAtlas, wrapCoord, WRAPS,
  type MarkerMeta, type Params
} from "../src";
import type { WrapName } from "../src";

describe("wrap semantics", () => {
  it("wrapCoord", () => {
    expect(wrapCoord(1.25, "REPEAT")).toBeCloseTo(0.25);
    expect(wrapCoord(-0.25, "REPEAT")).toBeCloseTo(0.75);
    expect(wrapCoord(1.25, "CLAMP_TO_EDGE")).toBe(1);
    expect(wrapCoord(-3, "CLAMP_TO_EDGE")).toBe(0);
    expect(wrapCoord(1.25, "MIRRORED_REPEAT")).toBeCloseTo(0.75);
    expect(wrapCoord(-0.25, "MIRRORED_REPEAT")).toBeCloseTo(0.25);
    expect(wrapCoord(2.25, "MIRRORED_REPEAT")).toBeCloseTo(0.25);
    expect(wrapCoord(0.4, "MIRRORED_REPEAT")).toBeCloseTo(0.4);
  });
  it("nearest sampling picks the right texel", () => {
    const atlas = wrapAtlas();
    expect(sampleNearest(atlas, 0.01, 0.01, "REPEAT", "REPEAT")).toEqual(atlas.get(2, 2));
    expect(sampleNearest(atlas, 1, 1, "CLAMP_TO_EDGE", "CLAMP_TO_EDGE")).toEqual(atlas.get(255, 255));
  });
});

function cell(p: Params): MarkerMeta[] {
  return buildCellAsset(planTests({ where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0]).markers;
}

describe("uvSelect oracle simulator (Texture_Sampler)", () => {
  const { valid } = validPermutations(textureSampler);

  it("correct semantics produce green at every sample point of every valid permutation", () => {
    for (const p of valid) {
      const markers = cell(p);
      expect(markers).toHaveLength(1);
      const colours = textureSampler.simulate!(markers, p).flat();
      expect(colours.length).toBeGreaterThanOrEqual(5);
      expect(colours.every((c) => c === "green"), JSON.stringify(p)).toBe(true);
    }
  });

  it("every wrong (wrapS, wrapT) interpretation shows RED somewhere, for every correct combination (9 x 9)", () => {
    const atlas = wrapAtlas();
    for (const cs of WRAPS) for (const ct of WRAPS) {
      const m = cell({ wrapS: cs, wrapT: ct, samplerPresent: true })[0];
      for (const ws of WRAPS) for (const wt of WRAPS) {
        const colours = simulateUvSelect(m, atlas, ws as WrapName, wt as WrapName);
        if (ws === cs && wt === ct) expect(colours.every((c) => c === "green")).toBe(true);
        else expect(colours.includes("red"), `${cs}/${ct} seen as ${ws}/${wt}`).toBe(true);
      }
    }
  });

  it("each declared mutant shows red whenever it changes the effective semantics", () => {
    expect(textureSampler.mutants!.length).toBeGreaterThanOrEqual(6);
    const effective = new Map<string, number>();
    for (const mut of textureSampler.mutants!) {
      for (const p of valid) {
        const viewer = mut.mutate(p);
        const colours = textureSampler.simulate!(cell(p), viewer).flat();
        const same = viewer.wrapS === p.wrapS && viewer.wrapT === p.wrapT;
        if (same) expect(colours.every((c) => c === "green")).toBe(true);
        else {
          expect(colours.includes("red"), `${mut.id} on ${JSON.stringify(p)}`).toBe(true);
          effective.set(mut.id, (effective.get(mut.id) ?? 0) + 1);
        }
      }
    }
    // every mutant bites on at least one permutation
    for (const mut of textureSampler.mutants!) expect(effective.get(mut.id), mut.id).toBeGreaterThan(0);
  });

  it("the named mutants from the brief are present and red on their natural permutation", () => {
    const find = (id: string) => textureSampler.mutants!.find((m) => m.id === id)!;
    const red = (p: Params, id: string) => textureSampler.simulate!(cell(p), find(id).mutate(p)).flat().includes("red");
    expect(red({ wrapS: "CLAMP_TO_EDGE", wrapT: "CLAMP_TO_EDGE", samplerPresent: true }, "ignores-sampler-uses-REPEAT")).toBe(true);
    expect(red({ wrapS: "MIRRORED_REPEAT", wrapT: "REPEAT", samplerPresent: true }, "mirrored-as-repeat")).toBe(true);
    expect(red({ wrapS: "REPEAT", wrapT: "CLAMP_TO_EDGE", samplerPresent: true }, "clamp-as-repeat")).toBe(true);
  });

  it("sample points sit well inside >= 16 texel regions of the 128-texel tiles", () => {
    const m = cell({ wrapS: "REPEAT", wrapT: "REPEAT", samplerPresent: true })[0];
    for (const p of m.samplePoints!) {
      const margin = Math.min(p.s, 1 - p.s, p.t, 1 - p.t) * 128;
      // frame-band points are mid-band (10 texels from the edge, in a 20 texel band); the glyph point is deep inside
      expect(margin).toBeGreaterThanOrEqual(10);
    }
  });
});
