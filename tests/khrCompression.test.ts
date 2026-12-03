/**
 * KHR_draco_mesh_compression (ext.dracoCompression) and KHR_meshopt_compression (ext.meshopt): the generated assets are read by REFERENCE VIEWERS that
 * decode the real compressed data (draco3d / meshoptimizer, tests/compressedViewer.ts) and apply the specs' loading rules; the resulting plain glTF is drawn by
 * the CPU scene evaluator. A correct viewer shows the green check everywhere (no red X visible); a viewer that ignores the extension shows the decoy (red X);
 * every mutant (a JSON rewrite of the asset a wrong viewer would read) must not be green.
 */
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, loadBuffers, meshKind, readAccessor, visibleAt } from "../src/oracle/sceneEval";
import { litIntensity, type V3 } from "../src/oracle/lit";
import { X_SIZE } from "../src/features/geom/common";
import { compressedImage } from "../src/features/khr/compressedCommon";
import { dracoReference, dropDeadBuffers, meshoptReference } from "./compressedViewer";

const dec = new TextDecoder();
function build(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers, doc };
}

/** Failures of a plain (decoded) asset: the red X plate visible anywhere, or a marker sample point that is not green. */
function verdict(json: any, markers: MarkerMeta[]): string[] {
  // the evaluator multiplies baseColorFactor into the (sRGB) texel without a colour space: the lit plate's 0.4 dimming is modelled by the lit-intensity check below instead
  for (const mat of json.materials) if (mat.pbrMetallicRoughness?.baseColorFactor) delete mat.pbrMetallicRoughness.baseColorFactor;
  const { tris } = evaluate(json, json.animations ? { time: 0.5 } : {});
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
  // lit staging (permutations with NORMAL): the plate must be lit by the harness's directional light, i.e. its shading normals face the light (a green of
  // (0,150,60) stays green above ~0.45 of full intensity; a normal facing away leaves only the ambient 0.3)
  const prim = json.meshes.find((mm: any) => mm.name === "check.plate").primitives[0];
  if (prim.attributes.NORMAL !== undefined) {
    for (const n of readAccessor(json, loadBuffers(json), prim.attributes.NORMAL)) {
      const i = litIntensity(n as V3);
      if (i < 0.6) fails.push(`normal ${n.map((x) => x.toFixed(2))} is lit only to ${i.toFixed(2)}`);
    }
  }
  return fails;
}

const suites: [string, (j: any) => Promise<any>][] = [
  ["ext.dracoCompression", dracoReference],
  ["ext.meshopt", async (j) => dropDeadBuffers(await meshoptReference(j))]
];

for (const [id, reference] of suites) {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  describe(id, () => {
    it("lists its extension; the required form lists it in extensionsRequired too", () => {
      for (const p of valid) {
        const { json } = build(f, p);
        const ext = id === "ext.dracoCompression" ? "KHR_draco_mesh_compression" : p.namespace === "EXT" ? "EXT_meshopt_compression" : "KHR_meshopt_compression";
        expect(json.extensionsUsed, JSON.stringify(p)).toContain(ext);
        expect((json.extensionsRequired ?? []).includes(ext), JSON.stringify(p)).toBe(p.form === "required");
        if (json.extensionsRequired) for (const e of json.extensionsRequired) expect(json.extensionsUsed).toContain(e);
      }
    });

    it("a correct viewer (real decoder + the spec's rules) shows the green check only", async () => {
      for (const p of valid) {
        const { json, markers } = build(f, p);
        expect(verdict(await reference(json), markers), JSON.stringify(p)).toEqual([]);
      }
    });

    it("a viewer that ignores the extension shows the red X (the decoy / no data)", async () => {
      const m = f.mutants!.find((x) => x.id === "ignores-extension")!;
      for (const p of valid) {
        const { json, markers } = build(f, p);
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        let fails: string[];
        try { fails = verdict(await reference(clone), markers); } catch { fails = ["unreadable"]; }
        // the real-fallback form (draco / meshopt `form=fallback`): the core data IS the plate, so ignoring the extension still shows the check
        if (p.form === "fallback") expect(fails, JSON.stringify(p)).toEqual([]);
        else expect(fails.length, JSON.stringify(p)).toBeGreaterThan(0);
      }
    });

    it("every effective mutant is not green", async () => {
      const stats = new Map<string, number>();
      for (const m of f.mutants!) {
        for (const p of valid) {
          const { json, markers } = build(f, p);
          const viewer = m.mutate(p);
          const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
          if (!effective) continue; // the manifest leaves a no-op mutant out
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          let fails: string[];
          try { fails = verdict(await reference(clone), markers); } catch (e) { fails = [`unreadable: ${(e as Error).message}`]; }
          expect(fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
          stats.set(m.id, (stats.get(m.id) ?? 0) + 1);
        }
      }
      for (const m of f.mutants!) expect(stats.get(m.id) ?? 0, `${m.id} never effective`).toBeGreaterThan(0);
    });
  });
}

describe("KHR_meshopt_compression validity rules (README l.79-89, l.127-157)", () => {
  const f = getFeature("ext.meshopt")!;
  const { valid } = validPermutations(f);
  it("every compressed view obeys the constraints; fallback buffers obey the tagging rules", async () => {
    for (const p of valid) {
      const { json } = build(f, p);
      const problems: string[] = [];
      await meshoptReference(json, { problems });
      expect(problems, JSON.stringify(p)).toEqual([]);
      const name = p.namespace === "EXT" ? "EXT_meshopt_compression" : "KHR_meshopt_compression";
      const fb = json.buffers.map((b: any, i: number) => (b.extensions?.[name]?.fallback ? i : -1)).filter((i: number) => i >= 0);
      for (const i of fb) {
        for (const v of json.bufferViews) {
          if (v.buffer === i) expect(v.extensions?.[name], "references to a fallback buffer come from views with the extension").toBeDefined();
          expect(v.extensions?.[name]?.buffer, "no extension JSON references a fallback buffer").not.toBe(i);
        }
        // placeholder (no uri) + not the GLB chunk => the extension must be required
        if (!json.buffers[i].uri) expect(json.extensionsRequired).toContain(name);
        const need = Math.max(...json.bufferViews.filter((v: any) => v.buffer === i).map((v: any) => (v.byteOffset ?? 0) + v.byteLength));
        expect(json.buffers[i].byteLength).toBeGreaterThanOrEqual(need);
      }
    }
  });
});
