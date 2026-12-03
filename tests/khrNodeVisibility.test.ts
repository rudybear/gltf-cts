import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt } from "../src/oracle/sceneEval";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import { CASES, drawn, honour } from "../src/features/khr/nodeVisibility";
import type { GltfJson } from "../src/features/khr/uvCommon";

const f = getFeature("ext.nodeVisibility")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson, markers };
};
const HX = X_SIZE / 2;
/** Is the cell all-green (check plate visible over the whole X area, sample points green, no red anywhere in the X area)? */
function verdict(json: GltfJson, markers: MarkerMeta[]): { fails: string[]; red: boolean } {
  const { tris } = evaluate(json);
  const fails: string[] = [];
  let red = false;
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const x = -(HX - 0.02) + (2 * (HX - 0.02) * i) / 12, y = -(HX - 0.02) + (2 * (HX - 0.02) * j) / 12;
    const hit = visibleAt(tris, x, y);
    if (!hit || meshKind(hit.tri.mesh) !== "check") fails.push(`${hit?.tri.mesh ?? "nothing"} at (${x.toFixed(2)},${y.toFixed(2)})`);
    if (hit && (meshKind(hit.tri.mesh) === "x" || colourAt(json, tris, x, y, geomImage) === "red")) red = true;
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
    const c = colourAt(json, tris, x, y, geomImage);
    if (c === "red") red = true;
    if (c !== "green") fails.push(`${m.id} (${s.s.toFixed(2)},${s.t.toFixed(2)}) ${c}`);
  }
  return { fails, red };
}

describe("KHR_node_visibility (ext.nodeVisibility)", () => {
  it("has one cell per case and lists the extension (used, not required)", () => {
    expect(valid).toHaveLength(Object.keys(CASES).length);
    for (const p of valid) {
      const { json } = asset(p);
      expect(json.extensionsUsed).toContain("KHR_node_visibility");
      expect(json.extensionsRequired).toBeUndefined();
      expect(JSON.stringify(json.nodes)).toContain('"visible"');
    }
  });
  it("the asset read per spec (hidden subtrees dropped) is green; ignoring the extension is red in every case", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      const spec = structuredClone(json);
      honour(spec, "spec");
      expect(verdict(spec, markers).fails, JSON.stringify(p)).toEqual([]);
      const ign = structuredClone(json);
      honour(ign, "ignores-extension");
      const v = verdict(ign, markers);
      expect(v.red, `ignores ${JSON.stringify(p)}`).toBe(true);
      expect(v.fails.length).toBeGreaterThan(0);
    }
  });
  it("every mutant is red / caught exactly where declared effective, and a no-op elsewhere", () => {
    const bites = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = asset(p);
      const eff = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const v = verdict(clone, markers);
      if (eff) {
        expect(v.red, `${m.id} red on ${JSON.stringify(p)}`).toBe(true);
        expect(v.fails.length).toBeGreaterThan(0);
        bites.set(m.id, (bites.get(m.id) ?? 0) + 1);
      } else expect(v.fails, `${m.id} declared no-op on ${JSON.stringify(p)}`).toEqual([]);
    }
    for (const m of f.mutants!) expect(bites.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
  });
  it("policy model: the visible set of the spec policy per case", () => {
    expect(drawn(CASES.childTrueUnderHidden, "spec")).toEqual(["check"]);
    expect(drawn(CASES.falseTrueFalseTrue, "spec")).toEqual(["check"]);
    expect(drawn(CASES.siblingStays, "spec")).toEqual(["check"]);
    expect(drawn(CASES.childTrueUnderHidden, "child-true-overrides")).toEqual(["check", "decoy"]);
    expect(drawn(CASES.parentHidden, "own-node-only")).toEqual(["check", "decoy"]);
  });
});
