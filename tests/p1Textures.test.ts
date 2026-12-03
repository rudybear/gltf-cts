import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Colour, type Params } from "../src";
import { fromDataUri } from "../src/builder/bytes";

const dec = new TextDecoder();
const planOf = (id: string, p: Params) => planTests({ features: [id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
const assetOf = (id: string, p: Params) => {
  const { doc, markers } = buildCellAsset(planOf(id, p));
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as Record<string, any>, markers }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** Generic proof for a module: correct reading all green; every mutant not green (and red where `redOk`) somewhere; no-op mutants stay green; every rewrite changes the asset. */
export function proveModule(id: string, opts: { allowNoRed?: string[] } = {}) {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  const stats = new Map<string, { effective: number; red: number }>(f.mutants!.map((m) => [m.id, { effective: 0, red: 0 }]));
  for (const p of valid) {
    const { json, markers } = assetOf(id, p);
    const good = f.simulate!(markers, p).flat();
    expect(good.every((c) => c === "green"), `${id} ${JSON.stringify(p)} correct reading: ${good}`).toBe(true);
    for (const m of f.mutants!) {
      const viewer = m.mutate(p);
      const applies = m.appliesTo ? m.appliesTo(p) : true;
      const noop = Object.keys(viewer).every((k) => viewer[k] === p[k]);
      const cols: Colour[] = f.simulate!(markers, viewer).flat();
      const s = stats.get(m.id)!;
      if (noop || !applies) {
        expect(cols.every((c) => c === "green"), `${m.id} is a no-op on ${JSON.stringify(p)}`).toBe(true);
        continue;
      }
      s.effective++;
      expect(cols.some((c) => c !== "green"), `${m.id} not visible on ${JSON.stringify(p)}`).toBe(true);
      if (cols.includes("red")) s.red++;
      const clone = JSON.parse(JSON.stringify(json));
      m.rewrite!(clone, p);
      expect(JSON.stringify(clone) !== JSON.stringify(json), `${m.id} rewrite changes nothing on ${JSON.stringify(p)}`).toBe(true);
    }
  }
  for (const [mid, s] of stats) {
    expect(s.effective, `mutant ${mid} is effective somewhere`).toBeGreaterThan(0);
    if (!opts.allowNoRed?.includes(mid)) expect(s.red, `mutant ${mid} shows red somewhere`).toBeGreaterThan(0);
  }
  return { f, valid, stats };
}

describe("Texture_PngKinds (texture.pngKind)", () => {
  it("correct reading green; every mutant bites, mostly red", () => {
    const { valid } = proveModule("texture.pngKind", { allowNoRed: ["grey-as-red-only", "no-bit-depth-scaling", "palette-index-as-grey"] });
    expect(valid.length).toBe(24);
  });
  it("the PNGs are the colour type and bit depth the kind names", () => {
    for (const [kind, ct, bd] of [["grey1", 0, 1], ["grey4", 0, 4], ["greyAlpha16", 4, 16], ["paletteTrns4", 3, 4], ["rgba16", 6, 16], ["rgbTrns8", 2, 8]] as const) {
      const { json } = assetOf("texture.pngKind", { kind });
      const png = fromDataUri(json.images.find((i: any) => i.name.startsWith("png_"))!.uri); // eslint-disable-line @typescript-eslint/no-explicit-any
      expect([png[24], png[25]], kind).toEqual([bd, ct]);
    }
  });
});
