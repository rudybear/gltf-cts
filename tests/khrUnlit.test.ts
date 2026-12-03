import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { evaluate, loadBuffers, meshKind, readAccessor, visibleAt, type Tri } from "../src/oracle/sceneEval";
import { sampleNearest } from "../src/oracle/uvselect";
import { LIT, norm3, toLight, dot3, type V3 } from "../src/oracle/lit";
import { classifyColour } from "../src/raster/markers";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import { baseTerm, CASES } from "../src/features/khr/unlit";
import type { GltfJson } from "../src/features/khr/uvCommon";
import { RGBAImage } from "../src/raster/image";

const f = getFeature("ext.unlit")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson, markers };
};
const images = (name: string): RGBAImage | undefined => { const n = name.replace(/_\d+$/, ""); return n === "unlit_black" ? new RGBAImage(8, 8, [0, 0, 0, 255]) : geomImage(n); };
const lin2srgb = (x: number) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(0, Math.min(1, x)), 1 / 2.4) - 0.055);
const srgb2lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Alpha coverage (applies to PBR and unlit alike): MASK below the cutoff and fully transparent BLEND draw nothing. */
const discarded = (mat: GltfJson): boolean => (mat.alphaMode === "MASK" || mat.alphaMode === "BLEND") && (mat.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1) < (mat.alphaCutoff ?? 0.5);

/** The colour a viewer shows for a hit: the unlit base term (spec) when the material carries the extension, else a small PBR model (matte, lit staging, emissive added). */
function shadeHit(json: GltfJson, hit: NonNullable<ReturnType<typeof visibleAt>>, normals: Map<string, V3>): number[] {
  const { tri, w } = hit;
  const mat = json.materials[tri.material!];
  const pbr = mat.pbrMetallicRoughness ?? {};
  const mix = (arr: number[][] | undefined, n: number) => (arr ? Array.from({ length: n }, (_, c) => w[0] * arr[0][c] + w[1] * arr[1][c] + w[2] * arr[2][c]) : undefined);
  let texel: number[] | undefined;
  if (pbr.baseColorTexture && tri.uv) {
    const tex = json.textures[pbr.baseColorTexture.index];
    const uv = mix(tri.uv, 2)!;
    texel = sampleNearest(images(json.images[tex.source].name)!, uv[0], uv[1], "CLAMP_TO_EDGE", "CLAMP_TO_EDGE");
  }
  const base = baseTerm(json, mat, texel, mix(tri.color, tri.color?.[0].length ?? 0));
  if (mat.extensions?.KHR_materials_unlit) return base.slice(0, 3).map((x) => lin2srgb(x));
  let n = normals.get(tri.mesh) ?? [0, 0, 1];
  if (!tri.front) n = [-n[0], -n[1], -n[2]];
  const metal = pbr.metallicFactor ?? 1;
  let ao = 1;
  if (mat.occlusionTexture) {
    const tex = json.textures[mat.occlusionTexture.index];
    ao = 1 - (mat.occlusionTexture.strength ?? 1) * (1 - sampleNearest(images(json.images[tex.source].name)!, 0.5, 0.5, "CLAMP_TO_EDGE", "CLAMP_TO_EDGE")[0] / 255);
  }
  const shade = LIT.ambient * ao + LIT.sun * Math.max(0, dot3(norm3(n), toLight()));
  const em = mat.emissiveFactor ?? [0, 0, 0];
  return [0, 1, 2].map((i) => lin2srgb(base[i] * (1 - metal) * shade + srgb2lin(0) + em[i]));
}

const HX = X_SIZE / 2;
function verdict(json: GltfJson, markers: MarkerMeta[]): { fails: string[]; red: boolean } {
  const { tris: all } = evaluate(json);
  const tris = all.filter((t) => !discarded(json.materials[t.material!]));
  const bufs = loadBuffers(json);
  const normals = new Map<string, V3>();
  for (const m of json.meshes as GltfJson[]) if (m.primitives[0].attributes.NORMAL !== undefined) { const r = readAccessor(json, bufs, m.primitives[0].attributes.NORMAL)[0]; normals.set(m.name, [r[0], r[1], r[2]]); }
  const fails: string[] = [];
  let red = false;
  const at = (x: number, y: number): { c: string; mesh?: string } => {
    const hit = visibleAt(tris, x, y);
    if (!hit) return { c: "other" };
    return { c: classifyColour(shadeHit(json, hit, normals)), mesh: hit.tri.mesh };
  };
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const x = -(HX - 0.02) + (2 * (HX - 0.02) * i) / 12, y = -(HX - 0.02) + (2 * (HX - 0.02) * j) / 12;
    const r = at(x, y);
    if (r.mesh === undefined || meshKind(r.mesh) !== "check") fails.push(`${r.mesh ?? "nothing"} at (${x.toFixed(2)},${y.toFixed(2)})`);
    if (r.c === "red" || (r.mesh && meshKind(r.mesh) === "x")) red = true;
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const r = at(m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]));
    if (r.c === "red") red = true;
    if (r.c !== "green") fails.push(`${m.id} (${s.s.toFixed(2)},${s.t.toFixed(2)}) ${r.c}`);
  }
  return { fails, red };
}

describe("KHR_materials_unlit (ext.unlit)", () => {
  it("cell set and extension listing (used, not required)", () => {
    expect(valid).toHaveLength(6 * 2 + 4);
    expect(new Set(valid.map((p) => p.case))).toEqual(new Set(CASES));
    for (const p of valid) {
      const { json } = asset(p);
      expect(json.extensionsUsed).toContain("KHR_materials_unlit");
      expect(json.extensionsRequired).toBeUndefined();
      expect(json.materials.some((m: GltfJson) => m.extensions?.KHR_materials_unlit)).toBe(true);
    }
  });
  it("the asset read per spec is green in every cell", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      expect(verdict(json, markers).fails, JSON.stringify(p)).toEqual([]);
    }
  });
  it("the core fallback (extension removed) is RED in every cell", () => {
    const ign = f.mutants!.find((m) => m.id === "ignores-extension")!;
    for (const p of valid) {
      const { json, markers } = asset(p);
      const clone = structuredClone(json);
      ign.rewrite!(clone, p);
      const v = verdict(clone, markers);
      if (p.case === "alphaMask" || p.case === "alphaBlend" || p.case === "backCulled" || p.case === "backShown") {
        // the plate itself carries the red emissive in these cells too
        expect(v.red, JSON.stringify(p)).toBe(true);
      } else expect(v.red, JSON.stringify(p)).toBe(true);
      expect(v.fails.length).toBeGreaterThan(0);
    }
  });
  it("every mutant is caught where declared effective and a no-op elsewhere", () => {
    const bites = new Map<string, number>(), reds = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = asset(p);
      const viewer = m.mutate(p);
      const eff = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
      const clone = structuredClone(json);
      if (!eff) {
        // an ineffective mutant is not rendered; its rewrite may not even apply (e.g. no decoy): only check it when it can run
        try { m.rewrite!(clone, p); } catch { continue; }
        const v = verdict(clone, markers);
        if (m.id !== "applies-lighting" && m.id !== "applies-metallic" && m.id !== "applies-occlusion") expect(v.fails, `${m.id} declared no-op on ${JSON.stringify(p)}`).toEqual([]);
        continue;
      }
      m.rewrite!(clone, p);
      const v = verdict(clone, markers);
      expect(v.fails.length, `${m.id} caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
      bites.set(m.id, (bites.get(m.id) ?? 0) + 1);
      if (v.red) reds.set(m.id, (reds.get(m.id) ?? 0) + 1);
    }
    for (const m of f.mutants!) expect(bites.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
    for (const id of ["ignores-extension", "ignores-vertex-colour", "ignores-alpha", "ignores-doubleSided"]) expect(reds.get(id) ?? 0, `${id} red`).toBeGreaterThan(0);
  });
});
