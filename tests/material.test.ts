import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Colour, type FeatureModule, type Params } from "../src";

const cellOf = (f: FeatureModule, p: Params) =>
  buildCellAsset(planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0]);

/** Generic self-verification: correct reading all green; every mutant not-all-green somewhere (and where it changes semantics). */
export function mutationReport(id: string) {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  const bites = new Map<string, { nonGreen: number; red: number; same: number }>();
  for (const m of f.mutants!) bites.set(m.id, { nonGreen: 0, red: 0, same: 0 });
  for (const p of valid) {
    const { markers } = cellOf(f, p);
    const good = f.simulate!(markers, p).flat();
    expect(good.every((c) => c === "green"), `${id} correct reading not green for ${JSON.stringify(p)}: ${good}`).toBe(true);
    for (const m of f.mutants!) {
      const viewer = m.mutate(p);
      const same = Object.keys(viewer).every((k) => viewer[k] === p[k]);
      const cols: Colour[] = f.simulate!(markers, viewer).flat();
      const b = bites.get(m.id)!;
      if (same) {
        b.same++;
        expect(cols.every((c) => c === "green"), `${m.id} is a no-op on ${JSON.stringify(p)} but is not green`).toBe(true);
      } else if (cols.some((c) => c !== "green")) {
        b.nonGreen++;
        if (cols.includes("red")) b.red++;
      }
    }
  }
  return { f, valid, bites };
}

describe("Material_Alpha", () => {
  it("correct reading is green; each mutant bites and is red", () => {
    const { bites, valid } = mutationReport("material.alphaMode");
    expect(valid).toHaveLength(15);
    for (const [id, b] of bites) {
      expect(b.nonGreen, id).toBeGreaterThan(0);
      expect(b.red, `${id} never red`).toBeGreaterThan(0);
    }
  });
});

describe("Material_Base", () => {
  it("every term is needed: correct green, each omission non-green, texcoord mutants red", () => {
    const { bites, valid } = mutationReport("material.baseColor");
    expect(valid).toHaveLength(11);
    for (const [id, b] of bites) expect(b.nonGreen, id).toBeGreaterThan(0);
    expect(bites.get("ignores-texCoord")!.red).toBeGreaterThan(0);
    expect(bites.get("always-TEXCOORD_1")!.red).toBeGreaterThan(0);
  });
});

describe("Material_DoubleSided", () => {
  it("culling matrix: correct green, every mutant red somewhere", () => {
    const { bites, valid } = mutationReport("material.doubleSided");
    expect(valid).toHaveLength(4);
    for (const [id, b] of bites) {
      expect(b.nonGreen, id).toBeGreaterThan(0);
      expect(b.red, id).toBeGreaterThan(0);
    }
  });
});

describe("Material_Emissive", () => {
  it("emission is green; ignoring it shows a dark red X", () => {
    const { bites, valid } = mutationReport("material.emissive");
    expect(valid).toHaveLength(3);
    for (const [id, b] of bites) expect(b.nonGreen, id).toBeGreaterThan(0);
    expect(bites.get("ignores-emissive")!.red).toBe(3); // the ghost X stroke reads red in every cell
  });
});
