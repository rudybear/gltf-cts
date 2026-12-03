import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt } from "../src/oracle/sceneEval";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import { VARIANTS } from "../src/features/khr/variants";
import type { GltfJson } from "../src/features/khr/uvCommon";

const f = getFeature("ext.variants")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson, markers };
};
const HX = X_SIZE / 2;
/** A viewer with NO active variant (spec l.76): the primitives' own materials, everything else ignored. */
function verdict(json: GltfJson, markers: MarkerMeta[]): { fails: string[]; red: boolean } {
  const { tris } = evaluate(json);
  const fails: string[] = [];
  let red = false;
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const x = -(HX - 0.02) + (2 * (HX - 0.02) * i) / 12, y = -(HX - 0.02) + (2 * (HX - 0.02) * j) / 12;
    const hit = visibleAt(tris, x, y);
    if (!hit || meshKind(hit.tri.mesh) !== "check") fails.push(`${hit?.tri.mesh ?? "nothing"} at (${x.toFixed(2)},${y.toFixed(2)})`);
    const c = colourAt(json, tris, x, y, geomImage);
    if (c === "red" || (hit && meshKind(hit.tri.mesh) === "x")) red = true;
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const c = colourAt(json, tris, m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]), geomImage);
    if (c === "red") red = true;
    if (c !== "green") fails.push(`${m.id} ${c}`);
  }
  return { fails, red };
}

describe("KHR_materials_variants (ext.variants)", () => {
  it("lists the extension; root variants and well-formed mappings (each variant index at most once per primitive, materials exist)", () => {
    expect(valid).toHaveLength(4);
    for (const p of valid) {
      const { json } = asset(p);
      expect(json.extensionsUsed).toContain("KHR_materials_variants");
      expect(json.extensions.KHR_materials_variants.variants.map((v: GltfJson) => v.name)).toEqual(VARIANTS);
      for (const m of json.meshes) for (const pr of m.primitives) {
        const maps = pr.extensions?.KHR_materials_variants?.mappings ?? [];
        const seen = new Set<number>();
        for (const mp of maps) {
          expect(json.materials[mp.material]).toBeDefined();
          for (const v of mp.variants) { expect(v).toBeLessThan(VARIANTS.length); expect(seen.has(v)).toBe(false); seen.add(v); }
        }
      }
    }
  });
  it("with no variant active the primitives' own materials show: green everywhere", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      expect(verdict(json, markers).fails, JSON.stringify(p)).toEqual([]);
    }
  });
  it("every mutant shows red / is caught exactly where declared effective", () => {
    const bites = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = asset(p);
      const viewer = m.mutate(p);
      const eff = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const v = verdict(clone, markers);
      if (eff) { expect(v.fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0); bites.set(m.id, (bites.get(m.id) ?? 0) + 1); if (m.id !== "drops-default-material") expect(v.red, `${m.id} red ${JSON.stringify(p)}`).toBe(true); }
      else expect(v.fails, `${m.id} no-op ${JSON.stringify(p)}`).toEqual([]);
    }
    for (const m of f.mutants!) expect(bites.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
  });
});
