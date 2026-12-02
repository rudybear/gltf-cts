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
