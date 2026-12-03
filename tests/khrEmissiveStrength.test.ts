import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { evaluate, meshKind, visibleAt } from "../src/oracle/sceneEval";
import { sampleNearest } from "../src/oracle/uvselect";
import { classifyColour } from "../src/raster/markers";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import type { GltfJson } from "../src/features/khr/uvCommon";

const f = getFeature("ext.emissiveStrength")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson, markers };
};
const lin2srgb = (x: number) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(0, Math.min(1, x)), 1 / 2.4) - 0.055);
const srgb2lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Spec reading (README l.112): colour = base + emissiveFactor * emissiveTexture * emissiveStrength, no tone mapping, clamp, sRGB. */
function shade(json: GltfJson, hit: NonNullable<ReturnType<typeof visibleAt>>): number[] {
  const m = json.materials[hit.tri.material!];
  const ext = m.extensions?.KHR_materials_emissive_strength;
  const s: number = ext ? (ext.emissiveStrength ?? 1) : 1;
  const base: number[] = m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
  const ef: number[] = m.emissiveFactor ?? [0, 0, 0];
  let tex = [1, 1, 1];
  if (m.emissiveTexture && hit.tri.uv) {
    const w = hit.w;
    const uv = [0, 1].map((c) => w[0] * hit.tri.uv![0][c] + w[1] * hit.tri.uv![1][c] + w[2] * hit.tri.uv![2][c]);
    const t = json.textures[m.emissiveTexture.index];
    const px = sampleNearest(geomImage(json.images[t.source].name.replace(/_\d+$/, ""))!, uv[0], uv[1], "CLAMP_TO_EDGE", "CLAMP_TO_EDGE");
    tex = [0, 1, 2].map((i) => srgb2lin(px[i] / 255));
  }
  return [0, 1, 2].map((i) => lin2srgb(base[i] + ef[i] * tex[i] * s));
}
const HX = X_SIZE / 2;
function verdict(json: GltfJson, markers: MarkerMeta[]): { fails: string[]; red: boolean } {
  const { tris } = evaluate(json);
  const fails: string[] = [];
  let red = false;
  const at = (x: number, y: number) => { const h = visibleAt(tris, x, y); return h ? { mesh: h.tri.mesh, c: classifyColour(shade(json, h)) } : { mesh: undefined, c: "other" }; };
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    const r = at(-(HX - 0.02) + (2 * (HX - 0.02) * i) / 8, -(HX - 0.02) + (2 * (HX - 0.02) * j) / 8);
    if (!r.mesh || meshKind(r.mesh) !== "check") fails.push("plate missing");
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const r = at(m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]));
    if (r.c === "red") red = true;
    if (r.c !== "green") fails.push(`${m.id} (${s.s.toFixed(2)},${s.t.toFixed(2)}) ${r.c}`);
  }
  return { fails, red };
}

describe("KHR_materials_emissive_strength (ext.emissiveStrength)", () => {
  it("cells and extension listing (used, not required)", () => {
    expect(valid).toHaveLength(10);
    for (const p of valid) {
      const { json } = asset(p);
      expect(json.extensionsUsed).toContain("KHR_materials_emissive_strength");
      expect(json.extensionsRequired).toBeUndefined();
      const ext = json.materials.find((m: GltfJson) => m.extensions?.KHR_materials_emissive_strength).extensions.KHR_materials_emissive_strength;
      if (p.kind === "default") expect(ext.emissiveStrength).toBeUndefined();
      else expect(ext.emissiveStrength).toBe(Number(p.strength));
    }
  });
  it("read per spec every cell is green; the strength-1 fallback is not green where the strength matters", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      expect(verdict(json, markers).fails, JSON.stringify(p)).toEqual([]);
      const ign = f.mutants!.find((m) => m.id === "ignores-extension")!;
      const clone = structuredClone(json);
      ign.rewrite!(clone, p);
      const v = verdict(clone, markers);
      if (Number(p.strength) === 1) expect(v.fails, JSON.stringify(p)).toEqual([]);
      else expect(v.fails.length, `fallback ${JSON.stringify(p)}`).toBeGreaterThan(0);
    }
  });
  it("the fallback is RED for the strongest amplification and for an almost-zero strength", () => {
    const ign = f.mutants!.find((m) => m.id === "ignores-extension")!;
    for (const p of valid.filter((q) => (q.kind === "factor" && Number(q.strength) >= 20) || (q.kind === "down" && Number(q.strength) <= 0.05))) {
      const { json, markers } = asset(p);
      const clone = structuredClone(json);
      ign.rewrite!(clone, p);
      expect(verdict(clone, markers).red, JSON.stringify(p)).toBe(true);
    }
  });
  it("every mutant is caught where declared effective and a no-op elsewhere", () => {
    const bites = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = asset(p);
      const viewer = m.mutate(p);
      const eff = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const v = verdict(clone, markers);
      if (eff) { expect(v.fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0); bites.set(m.id, (bites.get(m.id) ?? 0) + 1); }
      else if (m.id !== "default-zero" && m.id !== "scales-base-colour") expect(v.fails, `${m.id} no-op ${JSON.stringify(p)}`).toEqual([]);
    }
    for (const m of f.mutants!) expect(bites.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
  });
});
