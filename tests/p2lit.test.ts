import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { CASES, designOf, expectedNormal, localNormal, shadeNode, invTranspose } from "../src/features/lit/nodeNormal";
import { localMat } from "../src/features/geom/skinCommon";
import { mul } from "../src/oracle/mat4";

const f = getFeature("lit.nodeNormal")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const plan = (p: Params) => planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
const asset = (p: Params) => JSON.parse(dec.decode(buildCellAsset(plan(p)).doc.finish("glTF-Embedded", "t").get("t.gltf")!));

describe("lit.nodeNormal", () => {
  it("has one cell per case and the reveal oracle with asset lights", () => {
    expect(valid).toHaveLength(CASES.length);
    expect(f.oracle).toBe("reveal");
    expect(f.lighting).toBe("asset");
  });
  it("the expected normal faces the viewer and differs from the model-matrix reading", () => {
    for (const p of valid) {
      const n = expectedNormal(p);
      expect(n[2], String(p.case)).toBeGreaterThan(0.5);
      const M = designOf(p).chain.map(localMat).reduce((a, b) => mul(a, b));
      expect(invTranspose(M, localNormal(p))).toEqual(n);
    }
  });
  it("independent read of the generated glTF: correct = five green samples", () => {
    for (const p of valid) expect(shadeNode(asset(p)), String(p.case)).toEqual(["green", "green", "green", "green", "green"]);
  });
  it("every effective mutant reads red somewhere; ineffective ones are declared so", () => {
    const bitten = new Map<string, number>();
    for (const p of valid) {
      const json = asset(p);
      for (const m of f.mutants!) {
        const effective = m.mutate(p) !== p;
        const j = structuredClone(json);
        m.rewrite!(j, p);
        const read = shadeNode(j);
        if (effective) {
          expect(read, `${p.case} / ${m.id}`).toContain("red");
          bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        } else expect(read, `${p.case} / ${m.id} (declared ineffective)`).toEqual(["green", "green", "green", "green", "green"]);
      }
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
  });
  it("simulate agrees with the independent reader", () => {
    for (const p of valid) {
      const t = plan(p);
      const { markers } = buildCellAsset(t);
      expect(f.simulate!(markers, p).flat(), String(p.case)).toEqual(["green", "green", "green", "green", "green"]);
      for (const m of f.mutants!) if (m.mutate(p) !== p) expect(f.simulate!(markers, m.mutate(p)).flat(), `${p.case}/${m.id}`).toContain("red");
    }
  });
});
