import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { evaluate, meshKind, readAccessor, loadBuffers, visibleAt, colourAt, type Tri } from "../src/oracle/sceneEval";
import { sampleNearest } from "../src/oracle/uvselect";
import { geomImage, X_SIZE } from "../src/features/geom/common";
import { classifyColour } from "../src/raster/markers";
import { litFromAttribute, quantizedAccessors, uvAtlas, UV_ATLAS, type QT } from "../src/features/khr/meshQuantization";
import type { GltfJson } from "../src/features/khr/uvCommon";

const f = getFeature("ext.meshQuantization")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson, markers };
};
const images = (name: string) => (name === UV_ATLAS ? uvAtlas() : geomImage(name));

/** A viewer's colour at (x, y): geom.test's shading plus KHR_texture_transform (offset / scale) on baseColorTexture when `tt`. */
function colour(json: GltfJson, tris: Tri[], x: number, y: number, tt: boolean) {
  const hit = visibleAt(tris, x, y);
  if (!hit) return "other";
  const mat = hit.tri.material !== undefined ? json.materials[hit.tri.material] : undefined;
  const bt = mat?.pbrMetallicRoughness?.baseColorTexture;
  const ext = tt ? bt?.extensions?.KHR_texture_transform : undefined;
  if (!ext || !hit.tri.uv) return colourAt(json, tris, x, y, images);
  const w = hit.w;
  const uv = [0, 1].map((c) => w[0] * hit.tri.uv![0][c] + w[1] * hit.tri.uv![1][c] + w[2] * hit.tri.uv![2][c]);
  const [s0, s1] = ext.scale ?? [1, 1], [o0, o1] = ext.offset ?? [0, 0];
  const tex = json.textures[bt.index];
  return classifyColour(sampleNearest(images(json.images[tex.source].name)!, uv[0] * s0 + o0, uv[1] * s1 + o1, "CLAMP_TO_EDGE", "CLAMP_TO_EDGE"));
}

const HX = X_SIZE / 2;
function verdict(json: GltfJson, markers: MarkerMeta[]): { fails: string[]; red: boolean } {
  const { tris } = evaluate(json);
  const fails: string[] = [];
  let red = false;
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const x = -(HX - 0.02) + (2 * (HX - 0.02) * i) / 12, y = -(HX - 0.02) + (2 * (HX - 0.02) * j) / 12;
    const hit = visibleAt(tris, x, y);
    const c = colour(json, tris, x, y, true);
    if (hit && (meshKind(hit.tri.mesh) === "x" || c === "red")) red = true;
    if (!hit || meshKind(hit.tri.mesh) !== "check") fails.push(`no check plate at (${x.toFixed(2)},${y.toFixed(2)})`);
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
    const c = colour(json, tris, x, y, true);
    if (c === "red") red = true;
    if (c !== "green") fails.push(`${m.id} (${s.s.toFixed(2)},${s.t.toFixed(2)}) ${c}`);
  }
  return { fails, red };
}

/** Lit pair: decoded NORMAL / TANGENT rows of the test and reference swatches, shaded. */
function litPair(json: GltfJson, attr: "normal" | "tangent"): { ref: number; test: number } {
  const bufs = loadBuffers(json);
  const key = attr === "normal" ? "NORMAL" : "TANGENT";
  const of = (name: string): number => {
    const mesh = json.meshes.find((m: GltfJson) => m.name === name);
    const idx = mesh.primitives[0].attributes[key];
    if (idx === undefined) return attr === "normal" ? litFromAttribute("normal", [0, 0, 1]) : litFromAttribute("tangent", [1, 0, 0, 1]);
    const rows = readAccessor(json, bufs, idx);
    // the swatch's base colour scales the shading (a viewer that does not renormalize is modelled as a brighter base colour)
    const material = json.materials[mesh.primitives[0].material];
    const gain = material.pbrMetallicRoughness.baseColorFactor[0] / 0.9;
    return gain * rows.reduce((sum, r) => sum + litFromAttribute(attr, r), 0) / rows.length; // vertex data interpolates across the swatch: mean of the vertices
  };
  return { ref: of("reference"), test: of("test") };
}

const lit = (p: Params) => p.attr === "normal" || p.attr === "tangent" || p.attr === "normalLong";
const srgb = (x: number) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

describe("KHR_mesh_quantization (ext.meshQuantization)", () => {
  it("lists the extension as used AND required; permutation set", () => {
    // position 8 + skin 8 + morph 4 + texcoord (8 dequant + 4 direct) + normal 2 + tangent 2 + normalLong 2
    expect(valid).toHaveLength(38);
    for (const p of valid) {
      const { json } = asset(p);
      expect(json.extensionsUsed, JSON.stringify(p)).toContain("KHR_mesh_quantization");
      expect(json.extensionsRequired).toEqual(["KHR_mesh_quantization"]);
      if (p.attr === "texcoord" && p.xform === "dequant") expect(json.extensionsUsed).toContain("KHR_texture_transform");
    }
  });
  it("the quantized accessors use the declared component type and 4-byte element alignment", () => {
    for (const p of valid) {
      const { json } = asset(p);
      const acc = quantizedAccessors(json);
      expect(acc.length).toBeGreaterThan(0);
      for (const i of acc) {
        const a = json.accessors[i];
        const bv = json.bufferViews[a.bufferView];
        expect(bv.byteStride % 4, JSON.stringify(p)).toBe(0);
        expect(a.min === undefined || a.min.every((x: number) => Number.isInteger(x))).toBe(true);
      }
    }
  });
  it("read per spec every cell is green (check over X) / the lit pair agrees", () => {
    for (const p of valid) {
      const { json, markers } = asset(p);
      if (lit(p)) {
        const r = litPair(json, p.attr === "tangent" ? "tangent" : "normal");
        expect(Math.abs(r.ref - r.test), JSON.stringify(p)).toBeLessThan(0.01);
      } else expect(verdict(json, markers).fails, JSON.stringify(p)).toEqual([]);
    }
  });
  it("every mutant: effective ones are caught (and show red where they should), ineffective ones are no-ops", () => {
    const bitten = new Map<string, number>();
    const red = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = asset(p);
      const viewer = m.mutate(p);
      const eff = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      if (lit(p)) {
        const r = litPair(clone, p.attr === "tangent" ? "tangent" : "normal");
        const diff = Math.abs(srgb(0.9 * r.ref) - srgb(0.9 * r.test));
        if (eff) { expect(diff, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(30); bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1); }
        else expect(diff, `${m.id} declared no-op ${JSON.stringify(p)}`).toBeLessThan(24); // the harness tolerance of a pair
        continue;
      }
      const v = verdict(clone, markers);
      if (eff) {
        expect(v.fails.length, `${m.id} must be caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
        bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        if (v.red) red.set(m.id, (red.get(m.id) ?? 0) + 1);
      } else expect(v.fails, `${m.id} declared no-op ${JSON.stringify(p)}`).toEqual([]);
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
    // geometric mutants are red somewhere (a huge plate may only be "not green")
    for (const id of ["signed-read-as-unsigned", "ignores-dequantization", "ignores-stride-padding"]) expect(red.get(id) ?? 0, `${id} red`).toBeGreaterThan(0);
  });
  it("types: every QT is exercised", () => {
    const types = new Set(valid.map((p) => p.type as QT));
    expect(types.size).toBe(8);
  });
});
