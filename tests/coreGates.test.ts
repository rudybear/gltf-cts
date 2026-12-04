import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { classifyColour } from "../src/raster/markers";
import { linearToSrgb8 } from "../src/oracle/material";
import { proveModule } from "./p1Textures.test";
import { DEFAULT_COLOUR, DEFAULT_LUX } from "../src/features/materialLitGates";

const dec = new TextDecoder();
const asset = (id: string, p: Params) => {
  const plan = planTests({ features: [id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc } = buildCellAsset(plan);
  return JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const mutated = (id: string, p: Params, mutantId: string) => {
  const j = asset(id, p);
  const c = JSON.parse(JSON.stringify(j));
  getFeature(id)!.mutants!.find((m) => m.id === mutantId)!.rewrite!(c, p);
  return { j, c };
};

describe("material.coreGates", () => {
  it("correct reading green, every mutant red", () => {
    const { valid } = proveModule("material.coreGates");
    expect(valid).toHaveLength(4);
  });
  it("the cells contain the property they gate", () => {
    expect(asset("material.coreGates", { case: "pbrObject" }).materials.find((m: any) => m.name === "pbr-object").pbrMetallicRoughness.baseColorFactor[3]).toBe(0); // eslint-disable-line @typescript-eslint/no-explicit-any
    const t = asset("material.coreGates", { case: "textureIndex" });
    const real = t.materials.find((m: any) => m.name === "index-real").pbrMetallicRoughness.baseColorTexture.index; // eslint-disable-line @typescript-eslint/no-explicit-any
    const decoy = t.materials.find((m: any) => m.name === "index-decoy").pbrMetallicRoughness.baseColorTexture.index; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(real).not.toBe(decoy);
  });
  it("the vertex-colour products: green multiplied, red when COLOR_0 is ignored or replaces the base colour", () => {
    const px = (c: number[]) => classifyColour(c.map(linearToSrgb8));
    expect(px([1 * 0, 0.3 * 1, 0 * 0])).toBe("green"); // vcIgnored: (1, .3, 0) x (0, 1, 0)
    expect(px([1, 0.3, 0])).toBe("red"); // base alone / COLOR_0 alone
    expect(px([0 * 1, 1 * 0.3, 0])).toBe("green"); // vcReplaces: (0, 1, 0) x (1, .3, 0)
  });
});

describe("material.litGates", () => {
  const f = getFeature("material.litGates")!;
  it("has three gates, each with its own mutant that changes the asset", () => {
    expect(validPermutations(f).valid).toHaveLength(3);
    for (const [gate, mutantId] of [["roughness", "roughness-ignored"], ["roughnessDefault", "default-roughness-smooth"], ["defaultMaterial", "default-material-matte"]]) {
      const { j, c } = mutated("material.litGates", { gate }, mutantId);
      expect(JSON.stringify(c)).not.toBe(JSON.stringify(j));
    }
  });
  it("the roughness gates have no roughnessFactor / a smooth one exactly where the gate needs it", () => {
    const rough = asset("material.litGates", { gate: "roughness" }).materials.find((m: any) => m.name === "test"); // eslint-disable-line @typescript-eslint/no-explicit-any
    const dflt = asset("material.litGates", { gate: "roughnessDefault" }).materials.find((m: any) => m.name === "test"); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(rough.pbrMetallicRoughness.roughnessFactor).toBe(0.25);
    expect("roughnessFactor" in dflt.pbrMetallicRoughness).toBe(false);
  });
  it("light budget of the default-material cell: a metal is green, a matte default clips to a non-green pale colour", () => {
    // GGX at N = V = L: Vis(alpha 1) = 0.25, D(alpha 1) = 1 / pi, F = F0 = COLOR_0 for a white metal
    const metal = DEFAULT_COLOUR.map((c) => c * (1 / Math.PI) * 0.25 * DEFAULT_LUX);
    const matte = DEFAULT_COLOUR.map((c) => Math.min(1, c * (1 / Math.PI) * 0.96 * DEFAULT_LUX + 0.04 * (1 / Math.PI) * 0.25 * DEFAULT_LUX));
    const cls = (c: number[]) => classifyColour(c.map((x) => linearToSrgb8(Math.min(1, x))));
    expect(cls(metal)).toBe("green");
    expect(cls(matte)).toBe("other");
    // a 30 percent darker / brighter metal stays green, a 30 percent darker matte still is not green
    for (const k of [0.7, 1.3]) expect(cls(metal.map((x) => x * k))).toBe("green");
    expect(cls(matte.map((x) => x * 0.7))).not.toBe("green");
  });
  it("the roughness lobes: 0.82 per lux at roughness 0.25, 0.0032 at roughness 1", () => {
    const lobe = (rough: number) => { const a = rough * rough; return 0.04 * (1 / (Math.PI * a * a)) * 0.25; }; // Vis ~0.25 at N = V = L for every alpha
    expect(lobe(0.25)).toBeCloseTo(0.82, 1);
    expect(lobe(1)).toBeLessThan(0.004);
  });
});

describe("mesh.primitiveModeGate", () => {
  const id = "mesh.primitiveModeGate";
  const f = getFeature(id)!;
  it("four cells, each mutant changes the asset where effective", () => {
    const { valid } = validPermutations(f);
    expect(valid).toHaveLength(4);
    for (const p of valid) {
      for (const m of f.mutants!) {
        const viewer = m.mutate(p);
        if (Object.keys(viewer).every((k) => viewer[k] === p[k])) continue;
        const { j, c } = mutated(id, p, m.id);
        expect(JSON.stringify(c) !== JSON.stringify(j), `${m.id} on ${p.mode}`).toBe(true);
      }
    }
  });
  it("strip: the first segment is a hop, so every odd segment is a row (a LINES reading draws only hops)", () => {
    const j = asset(id, { mode: "LINE_STRIP" });
    const prim = j.meshes.find((m: any) => m.name === "check.field").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(prim.mode).toBe(3);
    const acc = j.accessors[prim.attributes.POSITION];
    expect(acc.count).toBe(1 + 2 * 101);
  });
  it("loop: one three-vertex primitive per row, the closing segment is the row", () => {
    const j = asset(id, { mode: "LINE_LOOP" });
    const prims = j.meshes.find((m: any) => m.name === "check.field").primitives; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(prims).toHaveLength(101);
    expect(prims.every((q: any) => q.mode === 2 && j.accessors[q.indices].count === 3)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
});
