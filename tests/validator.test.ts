import { describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { validateTree } from "../src/validate";

describe("gltf-validator over the generated suite", () => {
  it("every .gltf/.glb validates with 0 errors and 0 warnings", async () => {
    const results = await validateTree(generateSuite({ features: ["sampler.wrap"] }).files);
    expect(results.length).toBe(33); // 11 assets x 3 formats
    for (const r of results) {
      expect(r.errors, r.name).toEqual([]);
      expect(r.warnings, r.name).toEqual([]);
      expect(r.infos, r.name).toEqual([]);
    }
  }, 120_000);
});
