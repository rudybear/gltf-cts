/**
 * ext.compressedMorphSkin: Draco / meshopt compressed base geometry with a morph target or a skin. Reference viewers decode the REAL streams (draco3d /
 * meshoptimizer, tests/compressedViewer.ts) and apply the specs' loading rules; the plain result is drawn by the CPU scene evaluator (morph weights, static skinning).
 * Correct = the green check covers the red X; ignoring the extension, wrong vertex order for the plain data, undecoded delta / joint views, ignored weights / skin are not green.
 */
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt } from "../src/oracle/sceneEval";
import { X_SIZE } from "../src/features/geom/common";
import { compressedImage } from "../src/features/khr/compressedCommon";
import { MS_DRACO } from "../src/features/khr/blobs/morphSkin";
import { decodeDraco } from "../scripts/compressedCodec";
import { fromB64 } from "../src/builder/bytes";
import { baseOf } from "../src/features/khr/compressedMorphSkinSources";
import { dracoReference, dropDeadBuffers, meshoptReference } from "./compressedViewer";

const f = getFeature("ext.compressedMorphSkin")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
function build(p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers };
}
const reference = async (p: Params, j: any) => (p.codec === "draco" ? dracoReference(j) : dropDeadBuffers(await meshoptReference(j)));

/** Failures of the plain (decoded) asset: the red X visible anywhere, or a marker sample point that is not green. */
function verdict(json: any, markers: MarkerMeta[]): string[] {
  for (const mat of json.materials) if (mat.pbrMetallicRoughness?.baseColorFactor) delete mat.pbrMetallicRoughness.baseColorFactor;
  const { tris } = evaluate(json, {});
  const fails: string[] = [];
  const h = X_SIZE / 2 - 0.02;
  for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) {
    const x = -h + (2 * h * i) / 16, y = -h + (2 * h * j) / 16;
    const hit = visibleAt(tris, x, y);
    if (!hit) fails.push(`nothing at ${x.toFixed(2)},${y.toFixed(2)}`);
    else if (meshKind(hit.tri.mesh) !== "check") fails.push(`${hit.tri.mesh} visible at ${x.toFixed(2)},${y.toFixed(2)}`);
  }
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]);
    const y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
    const c = colourAt(json, tris, x, y, compressedImage);
    if (c !== "green") fails.push(`${m.id} sample (${s.s.toFixed(2)},${s.t.toFixed(2)}) is ${c}`);
  }
  return fails;
}

describe("ext.compressedMorphSkin", () => {
  it("has the six codec x use permutations; the extension is listed (optional form)", () => {
    expect(valid).toHaveLength(6);
    for (const p of valid) {
      const { json } = build(p);
      expect(json.extensionsUsed).toContain(p.codec === "draco" ? "KHR_draco_mesh_compression" : p.codec === "meshoptExt" ? "EXT_meshopt_compression" : "KHR_meshopt_compression");
      expect(json.extensionsRequired).toBeUndefined();
    }
  });

  it("the Draco encoder really reorders the vertices (decoded order is not the source order)", async () => {
    for (const use of ["morph", "skin"] as const) {
      const blob = MS_DRACO[use];
      expect(blob.order).not.toEqual([0, 1, 2, 3]);
      const out = await decodeDraco(fromB64(blob.b64), blob.ids);
      const src = baseOf(use);
      blob.order.forEach((s, i) => [0, 1, 2].forEach((a) => expect(Math.abs(out.attributes.POSITION[3 * i + a] - src[3 * s + a])).toBeLessThan(2e-3)));
    }
  });

  it("a correct viewer (real decoder + the spec's rules) shows the green check only", async () => {
    for (const p of valid) {
      const { json, markers } = build(p);
      expect(verdict(await reference(p, json), markers), JSON.stringify(p)).toEqual([]);
    }
  });

  it("every effective mutant is not green, and every mutant is effective somewhere", async () => {
    const stats = new Map<string, number>();
    for (const m of f.mutants!) {
      for (const p of valid) {
        const { json, markers } = build(p);
        const viewer = m.mutate(p);
        if (!Object.keys(viewer).some((k) => viewer[k] !== p[k])) continue;
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        let fails: string[];
        try { fails = verdict(await reference(p, clone), markers); } catch (e) { fails = [`unreadable: ${(e as Error).message}`]; }
        expect(fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
        stats.set(m.id, (stats.get(m.id) ?? 0) + 1);
      }
    }
    for (const m of f.mutants!) expect(stats.get(m.id) ?? 0, `${m.id} never effective`).toBeGreaterThan(0);
  });
});
