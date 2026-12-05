import { describe, expect, it } from "vitest";
import { buildCellAsset, manifestFor, planTests, type TestPlan } from "../src/core";
import { listFeatures } from "../src/features/registry";
import "../src/features";
import { FAMILIES, packSheets } from "../src/features/matrix";
import { invalidTargets, probeFamilies, probes } from "../src/probes";
import { BOUNDARY, SELECT_SUBSET, TRIGGERS, VALUE_CLASSES, WRITERS, writerById, type Trigger, type ValueClass } from "../src/writers";
import { validateExtension } from "@gltfi/verify";
import { runHeadless } from "./interactivity-helpers";

const IA = WRITERS.filter((w) => w.id.startsWith("ia."));
const iaPlans = (feature: string): TestPlan[] => planTests({ features: [feature] }).filter((p) => String(p.params.writer).startsWith("ia."));

/** Run the sheet's graph with the reference interpreter (@gltfi/runtime) the way the harness drives it; the verdict of every cell. */
function judge(plan: TestPlan, mutate?: (json: any) => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { doc, bounds } = buildCellAsset(plan);
  const json = structuredClone(doc.json);
  mutate?.(json);
  const spec = plan.feature.interactivity!(plan.params, { bounds })!;
  const res = runHeadless(json, spec.duration, spec.tickHz ?? 60, spec.input?.length ? { events: spec.input, bounds, pixelWidth: plan.feature.pixelWidth ?? 400 } : undefined, doc.bin());
  const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-5 : a === b);
  const cells = json.extras.gltfCts.cells as { probe: string; pointer: string; V: unknown; sig: string }[];
  return { spec, json, outcomes: cells.map((c) => ({ probe: c.probe, passed: (res.vars.get(`TestResult_HasPassed_${c.probe}`) as boolean[] | undefined)?.[0] === true, written: same(res.writes.get(c.pointer), c.V) })) };
}
/** The reference runtime treats every pointer that ends in `/rotation` as a quaternion in pointer/interpolate (index.js `isQuaternion: /\/rotation$/`): a KHR_texture_transform rotation (a float) is not interpolated. Own-library bug, reported to the owner. */
const RUNTIME_TT_ROTATION_BUG = (plan: TestPlan, probe: string): boolean => plan.params.writer === "ia.interpolate" && plan.params.value === "typical" && probe.endsWith("/KHR_texture_transform/rotation");

describe("interactivity writers: validity and axes", () => {
  it("the four ia writers exist with their triggers and value classes; every trigger and value class is used by some writer", () => {
    expect(IA.map((w) => w.id)).toEqual(["ia.set", "ia.interpolate", "ia.animStart", "ia.variable"]);
    expect(new Set(IA.flatMap((w) => w.triggers))).toEqual(new Set(TRIGGERS.filter((t) => t !== "none")));
    expect(new Set(IA.flatMap((w) => w.values))).toEqual(new Set(VALUE_CLASSES));
    for (const w of WRITERS.filter((x) => !x.id.startsWith("ia."))) { expect(w.triggers).toEqual(["none"]); expect(w.values).toEqual(["typical"]); }
  });
  it("static / animation writers accept trigger none only; ia writers never trigger none", () => {
    const p = probes()[0];
    for (const w of WRITERS) for (const t of TRIGGERS) {
      const v = w.valid(p, { trigger: t, value: "typical" });
      if (!w.id.startsWith("ia.")) expect(v === true, `${w.id} ${t}`).toBe(t === "none" && w.valid(p) === true);
      else expect(t === "none" ? v !== true : true).toBe(true);
    }
  });
  it("pointer/interpolate takes float / floatN only; bool, node weights and read-only probes are refused", () => {
    const w = writerById("ia.interpolate")!;
    const ok = (id: string, a = { trigger: "onStart" as Trigger, value: "typical" as ValueClass }) => w.valid(probes().find((p) => p.id === id)!, a);
    expect(ok("/materials/{}/pbrMetallicRoughness/metallicFactor")).toBe(true);
    expect(ok("/nodes/{}/rotation")).toBe(true);
    expect(ok("/nodes/{}/extensions/KHR_node_visibility/visible")).not.toBe(true);
    expect(ok("/nodes/{}/weights")).not.toBe(true);
    for (const p of invalidTargets()) expect(w.valid(p, { trigger: "onStart", value: "invalid" }), p.id).not.toBe(true);
  });
  it("value classes other than typical run on onStart only; boundary exists only where an edge value is green; select only on the subset", () => {
    const set = writerById("ia.set")!;
    const base = probes().find((p) => p.id === "/materials/{}/pbrMetallicRoughness/baseColorFactor")!;
    expect(set.valid(base, { trigger: "onTick", value: "boundary" })).not.toBe(true);
    expect(set.valid(base, { trigger: "onStart", value: "boundary" })).toBe(true);
    expect(set.valid(probes().find((p) => p.id === "/materials/{}/pbrMetallicRoughness/metallicFactor")!, { trigger: "onStart", value: "boundary" })).not.toBe(true);
    const all = probes();
    expect(all.filter((p) => set.valid(p, { trigger: "select", value: "typical" }) === true).map((p) => p.id).sort()).toEqual([...SELECT_SUBSET].sort());
    expect(Object.keys(BOUNDARY).sort()).toEqual(all.filter((p) => set.valid(p, { trigger: "onStart", value: "boundary" }) === true).map((p) => p.id).sort());
    for (const [id, v] of Object.entries(BOUNDARY)) expect(v, id).not.toEqual(all.find((p) => p.id === id)!.W);
  });
  it("the invalid-write probes are read-only for every other writer and valid for ia.set value invalid only", () => {
    const inv = invalidTargets();
    expect(inv.length).toBe(5);
    for (const p of inv) {
      expect(p.readOnly).toBe(true);
      for (const w of WRITERS) {
        const ok = w.id === "ia.set" ? w.valid(p, { trigger: "onStart", value: "invalid" }) === true : false;
        for (const t of w.triggers) for (const v of w.values) if (!(w.id === "ia.set" && t === "onStart" && v === "invalid")) expect(w.valid(p, { trigger: t, value: v }), `${w.id} ${t} ${v} ${p.id}`).not.toBe(true);
        if (w.id === "ia.set") expect(ok).toBe(true);
      }
    }
  });
  it("sheets: at most 30 cells; interactivity sheets of select have a button per cell; durations stay short (<= 2 s of graph time)", () => {
    for (const f of FAMILIES) {
      const ps = f.family === "invalid" ? invalidTargets() : probeFamilies()[f.family];
      for (const w of IA) for (const trigger of w.triggers) for (const value of w.values) {
        for (const s of packSheets(ps, w, { trigger, value })) {
          expect(s.probes.length).toBeLessThanOrEqual(30);
          const t = w.timing!({ trigger, value }, s.probes.length);
          expect(t.duration, `${f.id} ${w.id} ${trigger} ${value}`).toBeLessThanOrEqual(2);
          if (trigger === "select") expect(t.clicks!.length).toBe(s.probes.length);
        }
      }
    }
  });
});

describe("interactivity writers: the graphs are valid", () => {
  for (const id of ["matrix.node", "matrix.material.core", "matrix.invalid", "matrix.cameras", "matrix.lights"])
    it(`${id}: every ia sheet's extension passes @gltfi/verify validateExtension`, () => {
      for (const plan of iaPlans(id)) {
        const { doc } = buildCellAsset(plan);
        const r = validateExtension(doc.json.extensions.KHR_interactivity) as { ok: boolean; errors?: unknown[] };
        expect(r.ok, `${plan.name} ${JSON.stringify(r.errors ?? []).slice(0, 300)}`).toBe(true);
      }
    });
});

describe("interactivity writers: every sheet judged by the reference interpreter (@gltfi/runtime)", () => {
  for (const f of listFeatures().filter((x) => x.id.startsWith("matrix."))) {
    it(`${f.id}: every cell of every ia sheet passes its own checks and ends with V in the property`, () => {
      for (const plan of iaPlans(f.id)) {
        const { outcomes } = judge(plan);
        for (const o of outcomes) if (!RUNTIME_TT_ROTATION_BUG(plan, o.probe)) expect(o, `${plan.name} ${plan.params.writer}/${plan.params.trigger}/${plan.params.value} ${o.probe}`).toEqual({ probe: o.probe, passed: true, written: true });
      }
    });
  }
});

describe("interactivity writers: every mutant breaks a cell of the sheet it applies to (reference interpreter)", () => {
  for (const id of ["matrix.node", "matrix.material.core", "matrix.invalid", "matrix.material.sheen"]) {
    it(`${id}`, () => {
      const f = listFeatures().find((x) => x.id === id)!;
      for (const plan of iaPlans(id)) {
        for (const m of f.mutants!.filter((x) => (!x.appliesTo || x.appliesTo(plan.params)) && x.id.startsWith(String(plan.params.writer).replace(".", "-") + "-"))) {
          const { outcomes, json } = judge(plan, (j) => m.rewrite!(j, plan.params));
          // a mutant is a broken VIEWER, not a broken asset: the graph must still validate (an invalid graph is not renderable and the harness would skip it)
          expect((validateExtension(json.extensions.KHR_interactivity) as { ok: boolean }).ok, `${plan.name} ${m.id} graph validates`).toBe(true);
          const broken = outcomes.filter((o) => !o.passed || !o.written);
          expect(broken.length, `${plan.name} ${plan.params.trigger}/${plan.params.value} ${m.id}`).toBeGreaterThan(0);
        }
      }
    });
  }
});

describe("interactivity sheets: manifest and asset", () => {
  it("every ia sheet carries its interactivity spec, no animation times; a select sheet comes with one scripted click per cell", () => {
    for (const t of manifestFor({ features: ["matrix.node"] }).filter((x) => String(x.params.writer).startsWith("ia."))) {
      expect(t.times).toEqual([]);
      expect(t.interactivity!.duration).toBeGreaterThan(0.2);
      expect(t.interactivity!.duration).toBeLessThanOrEqual(2);
      if (t.params.trigger === "select") expect(t.interactivity!.input!.length).toBe(t.cells!.length);
      else expect(t.interactivity!.input).toBeUndefined();
    }
  });
  it("the graph of a sheet declares only what it uses: onSelect needs KHR_node_selectability, animStart KHR_animation_pointer, every ia sheet KHR_interactivity", () => {
    const get = (writer: string, trigger: string, value = "typical") => buildCellAsset(planTests({ features: ["matrix.material.core"], where: { writer: [writer], trigger: [trigger], value: [value], sheet: ["01"] } })[0]).doc.json;
    expect(get("ia.set", "select").extensionsUsed).toEqual(expect.arrayContaining(["KHR_interactivity", "KHR_node_selectability"]));
    expect(get("ia.set", "onStart").extensionsUsed).not.toContain("KHR_node_selectability");
    expect(get("ia.animStart", "onStart").extensionsUsed).toEqual(expect.arrayContaining(["KHR_interactivity", "KHR_animation_pointer"]));
    expect(get("ia.set", "onStart").extensionsUsed).not.toContain("KHR_animation_pointer");
    const j = get("ia.set", "receive");
    expect(j.extensions.KHR_interactivity.graphs[0].events.length).toBe(j.extras.gltfCts.cells.length);
  });
  it("cells of a sheet never share a probe: distinct pointers, one custom event / button / animation per cell", () => {
    for (const plan of iaPlans("matrix.material.core")) {
      const { json } = judge(plan);
      const cells = json.extras.gltfCts.cells as { pointer: string }[];
      expect(new Set(cells.map((c) => c.pointer)).size).toBe(cells.length);
      if (plan.params.writer === "ia.animStart") expect(json.animations.length).toBe(cells.length);
    }
  });
});
