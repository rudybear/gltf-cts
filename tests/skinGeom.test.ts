import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt, type EvalOptions } from "../src/oracle/sceneEval";
import { geomImage } from "../src/features/geom/common";
import { ruleSign } from "../src/features/geom/skinWinding";

/** Skin, winding, morph-order and instancing modules: CPU proof that the correct reading covers every red X and each mutant shows red. */
const IDS = ["skin.meshNode", "skin.winding", "skin.morphOrder", "mesh.instancing"];
const dec = new TextDecoder();

function assetJson(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const out = doc.finish("glTF-Embedded", "t");
  return { json: JSON.parse(dec.decode(out.get("t.gltf")!)), markers };
}

type Rect = { x: [number, number]; y: [number, number] };
/** World rectangles of every red X plate of the unmutated asset. */
function xRects(json: any): Rect[] {
  const { prims } = evaluate(json);
  return prims
    .filter((pr) => meshKind(pr.mesh) === "x")
    .map((pr) => ({
      x: [Math.min(...pr.positions.map((v) => v[0])), Math.max(...pr.positions.map((v) => v[0]))],
      y: [Math.min(...pr.positions.map((v) => v[1])), Math.max(...pr.positions.map((v) => v[1]))]
    }));
}
const grid = (r: Rect, f: (x: number, y: number) => void) => {
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++) f(r.x[0] + 0.02 + ((r.x[1] - r.x[0] - 0.04) * i) / 12, r.y[0] + 0.02 + ((r.y[1] - r.y[0] - 0.04) * j) / 12);
};

function fails(json: any, markers: MarkerMeta[], rects: Rect[], opts: EvalOptions = {}): string[] {
  const { tris } = evaluate(json, opts);
  const out: string[] = [];
  for (const r of rects)
    grid(r, (x, y) => {
      const hit = visibleAt(tris, x, y);
      if (!hit) out.push(`nothing at (${x.toFixed(2)},${y.toFixed(2)})`);
      else if (meshKind(hit.tri.mesh) !== "check") out.push(`${hit.tri.mesh} visible at (${x.toFixed(2)},${y.toFixed(2)})`);
    });
  for (const m of markers)
    for (const s of m.samplePoints ?? []) {
      const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]);
      const y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
      const c = colourAt(json, tris, x, y, geomImage);
      if (c !== "green") out.push(`${m.id} sample (${s.s.toFixed(2)},${s.t.toFixed(2)}) is ${c}`);
    }
  return out;
}
function redSeen(json: any, rects: Rect[], opts: EvalOptions = {}): boolean {
  const { tris } = evaluate(json, opts);
  let seen = false;
  for (const r of rects)
    grid(r, (x, y) => {
      const hit = visibleAt(tris, x, y);
      if (hit && (meshKind(hit.tri.mesh) === "x" || colourAt(json, tris, x, y, geomImage) === "red")) seen = true;
    });
  return seen;
}

for (const id of IDS) {
  const f = getFeature(id)!;
  describe(`skin / instancing oracle: ${id}`, () => {
    const { valid } = validPermutations(f);
    it("registers with at least three mutants", () => {
      expect(f.mutants!.length).toBeGreaterThanOrEqual(3);
      for (const m of f.mutants!) expect(m.rewrite || m.evalOptions, m.id).toBeTruthy();
    });
    it("correct semantics: every X is fully covered and every sample point is green", () => {
      for (const p of valid) {
        const { json, markers } = assetJson(f, p);
        expect(fails(json, markers, xRects(json)), JSON.stringify(p)).toEqual([]);
      }
    });
    it("every mutant shows red exactly where it claims to be effective", () => {
      const bitten = new Map<string, number>();
      for (const m of f.mutants!) {
        for (const p of valid) {
          const { json, markers } = assetJson(f, p);
          const viewer = m.mutate(p);
          const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite?.(clone, p);
          const rects = xRects(json);
          const fl = fails(clone, markers, rects, m.rewrite ? undefined : m.evalOptions);
          if (effective) {
            expect(redSeen(clone, rects, m.rewrite ? undefined : m.evalOptions), `${m.id} must show red on ${JSON.stringify(p)}`).toBe(true);
            expect(fl.length, `${m.id} must be caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
            bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else expect(fl, `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toEqual([]);
        }
      }
      for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
    });
  });
}

describe("skin.meshNode: the evaluator option agrees with the baked rewrite", () => {
  it("applyMeshNodeToSkinned shows red wherever the IBM-baked mutant does", () => {
    const f = getFeature("skin.meshNode")!;
    const m = f.mutants!.find((x) => x.id === "mesh-node-transform-applied")!;
    for (const p of validPermutations(f).valid) {
      const { json } = assetJson(f, p);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const rects = xRects(json);
      expect(redSeen(clone, rects), JSON.stringify(p)).toBe(true);
      expect(redSeen(json, rects, m.evalOptions), JSON.stringify(p)).toBe(true);
    }
  });
});

describe("skin.winding: rule sign table (issue #312)", () => {
  it("matches the six cases of the issue (single joint, skeleton unset)", () => {
    const c = (meshNode: string, jointMirror: string) => ruleSign({ instance: "skinned", meshNode, jointMirror, skeleton: "unset", joints: 1 });
    expect([c("pos", "none"), c("pos", "joint"), c("neg", "none"), c("neg", "joint")]).toEqual([1, -1, 1, -1]);
    expect(ruleSign({ instance: "rigid", meshNode: "neg", jointMirror: "none", skeleton: "unset", joints: 1 })).toBe(-1);
    expect(ruleSign({ instance: "rigid", meshNode: "pos", jointMirror: "none", skeleton: "unset", joints: 1 })).toBe(1);
  });
});

/* ---------- animation.instancingWeights: lockstep oracle at the manifest times and a dense grid ---------- */
import { markerAt } from "../src/oracle/types";
import { animationDuration } from "../src/oracle/animation";
import { loadBuffers, readAccessor } from "../src/oracle/sceneEval";

describe("lockstep oracle: animation.instancingWeights", () => {
  const f = getFeature("animation.instancingWeights")!;
  const { valid } = validPermutations(f);
  const assets = valid.map((p) => ({ p, ...assetJson(f, p) }));
  const rectsAt = (json: any, t: number): Rect[] =>
    evaluate(json, { time: t }).prims
      .filter((pr) => meshKind(pr.mesh) === "x")
      .map((pr) => ({
        x: [Math.min(...pr.positions.map((v) => v[0])), Math.max(...pr.positions.map((v) => v[0]))],
        y: [Math.min(...pr.positions.map((v) => v[1])), Math.max(...pr.positions.map((v) => v[1]))]
      }));
  const at = (json: any, markers: MarkerMeta[], t: number, opts: EvalOptions = {}) =>
    fails(json, markers.map((m) => markerAt(m, t)), rectsAt(assetJson0(json), t), { ...opts, time: t });
  // the correct asset's X rects: pass the unmutated json
  let ref: any;
  const assetJson0 = (j: any) => ref ?? j;
  const dur = (json: any) => { const b = loadBuffers(json); return animationDuration(json, (i) => readAccessor(json, b, i)); };

  it("declares times and a frame per time for both instances", () => {
    for (const { p, markers } of assets) {
      expect(markers.map((m) => m.id).sort()).toEqual(["check", "check.b"]);
      for (const m of markers) expect(m.timed?.map((x) => x.time), JSON.stringify(p)).toEqual(f.times!(p));
    }
  });
  it("correct viewer: both instances cover their X at every sample time and on a dense grid", () => {
    for (const { p, json, markers } of assets) {
      ref = json;
      const times = new Set([...Array.from({ length: 36 }, (_, k) => k * (dur(json) / 36) + 0.0037), ...f.times!(p)]);
      for (const t of times) expect(at(json, f.times!(p).includes(t) ? markers : [], t), `${JSON.stringify(p)} t=${t}`).toEqual([]);
    }
  });
  it("mutants: red at some manifest time exactly where `mutate` says they are effective", () => {
    const bitten = new Map<string, number>();
    const problems: string[] = [];
    for (const m of f.mutants!) {
      for (const { p, json, markers } of assets) {
        ref = json;
        const viewer = m.mutate(p);
        const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        const bad = f.times!(p).filter((t) => at(clone, markers, t).length > 0);
        if (effective) bad.length ? bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1) : problems.push(`${m.id}: never red on ${JSON.stringify(p)}`);
        else if (bad.length) problems.push(`${m.id}: declared ineffective but red on ${JSON.stringify(p)}`);
      }
    }
    for (const m of f.mutants!) if (!(bitten.get(m.id) ?? 0)) problems.push(`${m.id} bites nowhere`);
    expect(problems).toEqual([]);
  });
});
