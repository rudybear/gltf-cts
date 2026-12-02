import { describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { validateTree } from "../src/validate";

describe("gltf-validator over the generated suite", () => {
  it("every .gltf/.glb validates with 0 errors and 0 warnings", async () => {
    const results = await validateTree(generateSuite().files);
    expect(results.length).toBeGreaterThanOrEqual(33); // every registered module: assets x formats
    for (const r of results) {
      expect(r.errors, r.name).toEqual([]);
      expect(r.warnings, r.name).toEqual([]);
      // UNUSED_MESH_WEIGHTS is inherent to the Mesh_Morph "node.weights override mesh.weights" cases
      expect(r.infos.filter((i) => i.code !== "UNUSED_MESH_WEIGHTS"), r.name).toEqual([]);
    }
  }, 120_000);
});
