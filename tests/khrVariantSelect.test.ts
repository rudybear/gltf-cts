import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt } from "../src/oracle/sceneEval";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import { VARIANTS } from "../src/features/khr/variants";
import type { GltfJson } from "../src/features/khr/uvCommon";

const f = getFeature("ext.variantSelect")!;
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


/** A correct viewer with variant `idx` active (spec l.74-76): mapped primitives take the mapping's material. */
function select(json: GltfJson, idx: number): GltfJson {
  const out = structuredClone(json);
  for (const m of out.meshes) for (const pr of m.primitives) {
    const hit = (pr.extensions?.KHR_materials_variants?.mappings ?? []).find((x: GltfJson) => x.variants.includes(idx));
    if (hit) pr.material = hit.material;
  }
  return out;
}
/** The index the viewer selects: a name is looked up in the asset's own root `variants` list (so a rewritten list changes the result). */
const manifestVariant = (p: Params, json?: GltfJson): number => {
  const v = f.variant!(p);
  if (typeof v === "number") return v;
  const names: string[] = json ? json.extensions.KHR_materials_variants.variants.map((x: GltfJson) => x.name) : VARIANTS;
  return names.indexOf(v);
};

describe("KHR_materials_variants selection (ext.variantSelect)", () => {
  it("12 cells; the manifest names the variant to select; no selection leaves the red X", () => {
    expect(valid).toHaveLength(12);
    for (const p of valid) {
      const { json, markers } = asset(p);
      expect(json.extensionsUsed).toContain("KHR_materials_variants");
      expect(manifestVariant(p)).toBeGreaterThanOrEqual(0);
      expect(typeof f.variant!(p)).toBe(p.by === "name" ? "string" : "number");
      // fallback (no selection): the primitive's own X material
      // (the "unmapped" case keeps the check as its own material: no selection and a non-matching selection both show it)
      expect(verdict(json, markers).red, `fallback ${JSON.stringify(p)}`).toBe(p.case !== "unmapped");
      expect(verdict(json, markers).fails.length > 0).toBe(p.case !== "unmapped");
    }
  });
  it("selecting the manifest variant (correct viewer) is green everywhere", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      expect(verdict(select(json, manifestVariant(p)), markers).fails, JSON.stringify(p)).toEqual([]);
    }
  });
  it("every mutant is red after selection", () => {
    for (const m of f.mutants!) for (const p of valid) {
      if (m.appliesTo && !m.appliesTo(p)) continue;
      const { json, markers } = asset(p);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const v = verdict(select(clone, manifestVariant(p, clone)), markers);
      expect(v.fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
      expect(v.red, `${m.id} red ${JSON.stringify(p)}`).toBe(true);
    }
  });
});
