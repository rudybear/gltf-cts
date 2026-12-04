import { describe, expect, it } from "vitest";
import { buildCellAsset, planTests } from "../src/core";
import { sampleChannel } from "../src/oracle/animation";
import { listFeatures } from "../src/features/registry";
import "../src/features";
import { FAMILIES, SHEET_CELLS, packSheets } from "../src/features/matrix";
import { probeFamilies, probes } from "../src/probes";
import { CAPTURE_TIME, WRITERS, keysOf, siblingPointer, writerById } from "../src/writers";
import { isPublished, publishedSuite } from "../src/publish";
import { manifestFor } from "../src/core";

const T = CAPTURE_TIME;
const flatV = (v: unknown): number[] => (Array.isArray(v) ? (v as number[]) : [typeof v === "boolean" ? (v ? 1 : 0) : (v as number)]);
const near = (a: number[], b: number[], tol: number) => a.every((x, i) => Math.abs(x - b[i]) <= tol);

/** Sampler of the glTF spec (Specification.adoc l.3358-3480) for flat vectors: the independent check of the timing designs. */
function sample(mode: "STEP" | "LINEAR" | "CUBICSPLINE", k: ReturnType<typeof keysOf>, t: number): number[] {
  const { times, values } = k;
  let i = 0;
  while (i + 1 < times.length && times[i + 1] <= t) i++;
  if (i === times.length - 1 || t === times[i]) return values[i];
  const td = times[i + 1] - times[i];
  const u = (t - times[i]) / td;
  if (mode === "STEP") return values[i];
  if (mode === "LINEAR") return values[i].map((x, c) => (1 - u) * x + u * values[i + 1][c]);
  const [u2, u3] = [u * u, u * u * u];
  return values[i].map((v0, c) => (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * td * k.tanOut![i][c] + (-2 * u3 + 3 * u2) * values[i + 1][c] + (u3 - u2) * td * k.tanIn![i + 1][c]);
}

describe("animation writer timing designs (sampled with the spec formulas at the capture time)", () => {
  const animatable = probes().filter((p) => writerById("anim.linear")!.valid(p) === true);
  it("anim.step: V when STEP is applied, within 0.03 % of W when treated as LINEAR", () => {
    for (const p of probes().filter((p) => writerById("anim.step")!.valid(p) === true)) {
      const [W, V] = [flatV(p.W), flatV(p.V)];
      const k = keysOf("step", W, V);
      expect(sample("STEP", k, T), p.id).toEqual(V);
      expect(near(sample("LINEAR", k, T), W, 0.0003 * Math.max(...V.map((v, i) => Math.abs(v - W[i])))), p.id).toBe(true);
    }
  });
  it("anim.linear: V within 0.03 % when LINEAR is applied, W when treated as STEP", () => {
    for (const p of animatable) {
      const [W, V] = [flatV(p.W), flatV(p.V)];
      const k = keysOf("linear", W, V);
      expect(near(sample("LINEAR", k, T), V, 0.0003 * Math.max(...V.map((v, i) => Math.abs(v - W[i]))) + 1e-9), p.id).toBe(true);
      expect(sample("STEP", k, T), p.id).toEqual(W);
    }
  });
  it("anim.cubic: exactly V with the Hermite equation, W when the tangents are ignored (LINEAR / STEP / zero tangents)", () => {
    for (const p of animatable) {
      const [W, V] = [flatV(p.W), flatV(p.V)];
      const k = keysOf("cubic", W, V);
      expect(near(sample("CUBICSPLINE", k, T), V, 1e-9), p.id).toBe(true);
      expect(sample("LINEAR", k, T), p.id).toEqual(W);
      expect(sample("STEP", k, T), p.id).toEqual(W);
      // no overshoot: the curve stays between W and V everywhere
      for (let t = 0; t <= 1.5; t += 0.05) sample("CUBICSPLINE", k, t).forEach((x, c) => {
        const [lo, hi] = [Math.min(W[c], V[c]) - 1e-9, Math.max(W[c], V[c]) + 1e-9];
        expect(x >= lo && x <= hi, `${p.id} t=${t}`).toBe(true);
      });
    }
  });
  it("anim.slerp: V on the arc at the capture time (slerp), the decoy when the key is held", () => {
    const rot = probes().find((p) => p.tmpl === "/nodes/{}/rotation")!;
    const [W, V] = [flatV(rot.W), flatV(rot.V)];
    const k = keysOf("slerp", W, V);
    const ch = { times: k.times, rows: k.values, interp: "LINEAR" as const, path: "rotation" as const, n: 1 };
    const got = sampleChannel(ch, T)!;
    expect(near(got, V, 1e-6)).toBe(true);
    expect(Math.hypot(...k.values[1])).toBeCloseTo(1, 9);
    expect(sampleChannel({ ...ch, interp: "STEP" }, T)).toEqual(W);
    // the rotation keys are unit quaternions at every key (a validator rule)
    for (const q of k.values) expect(Math.hypot(...q)).toBeCloseTo(1, 9);
  });
  it("no writer key leaves the range between W and V except the quaternion arc, and all share one capture time", () => {
    expect(new Set(WRITERS.filter((w) => w.time !== undefined).map((w) => w.time))).toEqual(new Set([CAPTURE_TIME]));
    for (const p of animatable) {
      const [W, V] = [flatV(p.W), flatV(p.V)];
      for (const id of ["step", "linear", "cubic"] as const)
        for (const v of keysOf(id, W, V).values) v.forEach((x, c) => expect(x >= Math.min(W[c], V[c]) - 1e-12 && x <= Math.max(W[c], V[c]) + 1e-12, `${id} ${p.id}`).toBe(true));
    }
  });
});

describe("writer validity", () => {
  it("static drives every probe; anim.step every animatable probe; linear / cubic all but bool; slerp only node rotation", () => {
    const all = probes();
    expect(all.filter((p) => writerById("static")!.valid(p) !== true)).toEqual([]);
    expect(all.filter((p) => writerById("anim.step")!.valid(p) !== true)).toEqual([]);
    expect(all.filter((p) => writerById("anim.linear")!.valid(p) !== true).map((p) => p.sig)).toEqual(["bool"]);
    expect(all.filter((p) => writerById("anim.cubic")!.valid(p) !== true).map((p) => p.sig)).toEqual(["bool"]);
    expect(all.filter((p) => writerById("anim.slerp")!.valid(p) === true).map((p) => p.tmpl)).toEqual(["/nodes/{}/rotation"]);
  });
  it("a read-only probe is not driven by any writer", () => {
    const ro = { ...probes()[0], readOnly: true };
    for (const w of WRITERS) expect(w.valid(ro), w.id).not.toBe(true);
  });
  it("sibling pointers are neighbouring slots", () => {
    expect(siblingPointer("/materials/3/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/offset")).toBe("/materials/3/extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture/extensions/KHR_texture_transform/offset");
    expect(siblingPointer("/materials/0/extensions/KHR_materials_clearcoat/clearcoatFactor")).toBe("/materials/0/extensions/KHR_materials_clearcoat/clearcoatRoughnessFactor");
    expect(siblingPointer("/nodes/1/rotation")).toBeUndefined();
  });
});

describe("sheet packing", () => {
  it("is deterministic, packs only valid pairs, at most SHEET_CELLS per sheet, never mixes lighting / scenery, solo probes alone", () => {
    for (const [family, ps] of Object.entries(probeFamilies()))
      for (const w of WRITERS) {
        const a = packSheets(ps, w), b = packSheets(ps, w);
        expect(a.map((s) => s.probes.map((p) => p.id)), `${family} ${w.id}`).toEqual(b.map((s) => s.probes.map((p) => p.id)));
        expect(a.flatMap((s) => s.probes).length, `${family} ${w.id}`).toBe(ps.filter((p) => w.valid(p) === true).length);
        for (const s of a) {
          expect(s.probes.length).toBeLessThanOrEqual(SHEET_CELLS);
          expect(new Set(s.probes.map((p) => p.lighting)).size).toBe(1);
          expect(new Set(s.probes.map((p) => p.scenery)).size).toBe(1);
          if (s.probes.some((p) => p.solo)) expect(s.probes.length).toBe(1);
        }
      }
  });
  it("every probe of the registry is in the sheets of the static writer exactly once", () => {
    const ids = FAMILIES.filter((f) => f.family !== "invalid").flatMap((f) => packSheets(probeFamilies()[f.family], WRITERS[0]).flatMap((s) => s.probes.map((p) => p.id)));
    expect(ids.sort()).toEqual(probes().map((p) => p.id).sort());
  });
});

describe("matrix modules", () => {
  const mods = listFeatures().filter((f) => f.id.startsWith("matrix."));
  it("registers one module per family with the publish tier examples (first sheet of every writer)", () => {
    expect(mods.map((m) => m.id)).toEqual(FAMILIES.map((f) => f.id));
    for (const m of mods) {
      expect(m.publish).toBe("examples");
      expect(m.examples!.every((e) => e.sheet === "01")).toBe(true);
    }
  });
  it("builds a self-describing sheet: cells, markers, extras for the mutants, extensionsUsed of what the asset uses", () => {
    const plan = planTests({ features: ["matrix.material.clearcoat"] });
    const anim = plan.find((p) => p.params.writer === "anim.step" && p.params.sheet === "01")!;
    const { doc, markers } = buildCellAsset(anim);
    const cells = doc.json.extras.gltfCts.cells;
    expect(cells.length).toBe(11); // 12 clearcoat probes: the coat normal scale has a scenery of its own (second sheet)
    expect(new Set(markers.map((m) => m.id)).size).toBe(markers.length);
    expect(doc.json.animations[0].channels.length).toBe(11);
    expect(doc.json.extensionsUsed).toContain("KHR_animation_pointer");
    const st = buildCellAsset(plan.find((p) => p.params.writer === "static")!).doc;
    expect(st.json.animations).toBeUndefined();
    expect(st.json.extensionsUsed ?? []).not.toContain("KHR_animation_pointer");
  });
  it("manifest: animation sheets are judged at the capture time, static sheets once; every mutant of the writer applies to a sheet that has a cell it changes", () => {
    const tests = manifestFor({ features: ["matrix.node"] });
    for (const t of tests) {
      expect(t.times).toEqual(t.params.writer === "static" || String(t.params.writer).startsWith("ia.") ? [] : [CAPTURE_TIME]);
      expect(t.cells!.length).toBeGreaterThan(0);
      expect(t.mutants.length).toBeGreaterThan(0);
      for (const m of t.mutants) expect(m.id.startsWith(String(t.params.writer).replace(".", "-"))).toBe(true);
    }
  });
  it("every mutant rewrite changes the asset it applies to", () => {
    for (const id of ["matrix.node", "matrix.material.clearcoat", "matrix.material.core", "matrix.invalid"]) {
      const f = listFeatures().find((x) => x.id === id)!;
      for (const plan of planTests({ features: [id] })) {
        const { doc } = buildCellAsset(plan);
        doc.finish("glTF-Embedded", plan.name);
        const json = doc.lastJson as Record<string, unknown>;
        for (const m of f.mutants!.filter((x) => !x.appliesTo || x.appliesTo(plan.params))) {
          const copy = JSON.parse(JSON.stringify(json));
          m.rewrite!(copy, plan.params);
          expect(JSON.stringify(copy), `${plan.name} ${m.id}`).not.toBe(JSON.stringify(json));
        }
      }
    }
  });
  it("publishing: only the examples are published, the rest of the matrix is filtered out of a built suite", () => {
    const all = manifestFor({ features: ["matrix.material.clearcoat", "khr.lightsPunctual"] });
    const pub = all.filter(isPublished);
    expect(pub.filter((t) => t.featureId === "matrix.material.clearcoat").map((t) => `${t.params.writer}/${t.params.sheet}`)).toEqual(["static/01", "anim.step/01", "anim.linear/01", "anim.cubic/01", "ia.set/01", "ia.interpolate/01", "ia.animStart/01", "ia.variable/01"]);
    expect(all.filter((t) => t.featureId === "matrix.material.clearcoat").length).toBeGreaterThan(4);
    expect(pub.filter((t) => t.featureId === "khr.lightsPunctual").length).toBe(all.filter((t) => t.featureId === "khr.lightsPunctual").length);
    const suite = publishedSuite({ files: new Map([["Positive/Matrix_Material_Clearcoat/Matrix_Material_Clearcoat_02/glTF/x.gltf", new Uint8Array(1)], ["Positive/Matrix_Material_Clearcoat/README.md", new Uint8Array(1)]]), tests: all });
    expect(suite.tests.length).toBe(pub.length);
    expect([...suite.files.keys()]).toEqual(["Positive/Matrix_Material_Clearcoat/README.md"]); // the asset of the unpublished sheet _02 is gone
  });
});
