import { describe, expect, it } from "vitest";
import { markerPasses, markerCatches } from "../harness/classify";
import { markerAt } from "../src/oracle/types";
import { buildCellAsset, getFeature, manifestFor, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { animationDuration, sampleChannel, slerp, type AnimOptions } from "../src/oracle/animation";
import { colourAt, evaluate, loadBuffers, meshKind, readAccessor, visibleAt, type EvalOptions, type Tri } from "../src/oracle/sceneEval";
import { geomImage } from "../src/features/geom/common";
import { MARGIN, PLATE_C, PLATE_X } from "../src/features/anim/common";

export const ANIM_IDS = ["animation.trs", "animation.weights", "animation.skin", "animation.sampler", "animation.rotation", "animation.sparse", "animation.skinJoints", "animation.semantics"];
const dec = new TextDecoder();

export function assetJson(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const out = doc.finish("glTF-Embedded", "t");
  return { json: JSON.parse(dec.decode(out.get("t.gltf")!)), markers, plan };
}

const dur = (json: any) => {
  const bufs = loadBuffers(json);
  return animationDuration(json, (i) => readAccessor(json, bufs, i));
};

/** World corners (BL, BR, TR, TL) of the first drawn primitive of a mesh at time t. */
function plateCorners(json: any, name: string, t: number, opts: EvalOptions): number[][] {
  const { prims } = evaluate(json, { ...opts, time: t });
  const ps = prims.filter((x) => (name === "check.plate" ? x.mesh.startsWith("check") : x.mesh === name)).map((x) => x.positions);
  // the shared-sampler case builds the check plate from two half plates: left BL / TL, right BR / TR
  const [a, b] = [ps[0], ps[ps.length - 1]];
  return [a[0], b[1], b[2], a[5]];
}
const bil = (c: number[][], u: number, v: number) => [0, 1].map((k) => (1 - v) * ((1 - u) * c[0][k] + u * c[1][k]) + v * ((1 - u) * c[3][k] + u * c[2][k]));

export interface Look { red: number; notCheck: string[]; samples: string[]; maxOut: number }
/** What a viewer shows at time t: is the X plate (its own area) fully covered by the check plate? */
export function look(json: any, markers: MarkerMeta[], t: number, opts: EvalOptions = {}, frames = false): Look {
  const o = { ...opts, time: t };
  const { tris } = evaluate(json, o);
  const xs = plateCorners(json, "x.plate", t, opts);
  let red = 0;
  const notCheck: string[] = [];
  const N = 8;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const [x, y] = bil(xs, 0.02 + (0.96 * i) / N, 0.02 + (0.96 * j) / N);
      const hit = visibleAt(tris, x, y);
      if (!hit || meshKind(hit.tri.mesh) !== "check") {
        red++;
        notCheck.push(`${hit ? hit.tri.mesh : "nothing"}@${x.toFixed(2)},${y.toFixed(2)}`);
      }
    }
  const samples: string[] = [];
  if (frames)
    for (const m of markers) {
      const fr = m.timed?.find((f) => f.time === t);
      if (!fr) continue;
      for (const s of fr.samplePoints ?? []) {
        const x = fr.box.min[0] + s.s * (fr.box.max[0] - fr.box.min[0]);
        const y = fr.box.max[1] - s.t * (fr.box.max[1] - fr.box.min[1]);
        const c = colourAt(json, tris, x, y, geomImage);
        if (c !== "green") samples.push(`${c}@${s.s.toFixed(2)},${s.t.toFixed(2)}`);
      }
    }
  // how far the X corners stay inside the check plate: smallest distance of an X corner to the check plate's edge
  const cs = plateCorners(json, "check.plate", t, opts);
  return { red, notCheck, samples, maxOut: outsideBy(xs, cs) };
}

/** Largest amount (world units) by which an X corner lies outside the check quad (parallelogram test on its two axes); <= 0 means inside. */
function outsideBy(x: number[][], c: number[][]): number {
  const o = c[0];
  const e1 = [c[1][0] - o[0], c[1][1] - o[1]];
  const e2 = [c[3][0] - o[0], c[3][1] - o[1]];
  const det = e1[0] * e2[1] - e1[1] * e2[0];
  const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
  let worst = -Infinity;
  for (const p of x) {
    const d = [p[0] - o[0], p[1] - o[1]];
    const u = (d[0] * e2[1] - d[1] * e2[0]) / det;
    const v = (e1[0] * d[1] - e1[1] * d[0]) / det;
    worst = Math.max(worst, -u * l1, (u - 1) * l1, -v * l2, (v - 1) * l2);
  }
  return worst;
}

/** Times k * step + 0.0037: never within the 1e-4 s transition window of a STEP edge in the reference (edges sit at "round" times). */
const grid = (d: number, step: number) => Array.from({ length: Math.floor(d / step) }, (_, k) => k * step + 0.0037);

describe("animation sampler (CPU evaluator)", () => {
  const ch = (interp: any, path: any, times: number[], rows: number[][], n = 1) => ({ times, rows, interp, path, n });
  it("clamps before the first and after the last key, hits keys exactly, steps", () => {
    const c = ch("LINEAR", "translation", [1, 2], [[0, 0, 0], [2, 4, 6]]);
    expect(sampleChannel(c, 0)).toEqual([0, 0, 0]);
    expect(sampleChannel(c, 5)).toEqual([2, 4, 6]);
    expect(sampleChannel(c, 1.5)).toEqual([1, 2, 3]);
    expect(sampleChannel({ ...c, interp: "STEP" }, 1.99)).toEqual([0, 0, 0]);
    expect(sampleChannel({ ...c, interp: "STEP" }, 2)).toEqual([2, 4, 6]);
    expect(sampleChannel(c, 0, { clamp: "rest" })).toBeUndefined();
    expect(sampleChannel(c, 0.5, { rebaseTime: true })).toEqual([1, 2, 3]);
  });
  it("slerp: halfway between identity and 90 degrees about Z is 45 degrees, shortest path flips, nlerp / Euler differ", () => {
    const q0 = [0, 0, 0, 1];
    const q90 = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const h = slerp(q0, q90, 0.5);
    expect(h[2]).toBeCloseTo(Math.sin(Math.PI / 8), 9);
    expect(h[3]).toBeCloseTo(Math.cos(Math.PI / 8), 9);
    const flipped = slerp(q0, q90.map((x) => -x), 0.5);
    expect(flipped[2]).toBeCloseTo(h[2], 9);
    const long = slerp(q0, q90.map((x) => -x), 0.5, "noShortest");
    expect(Math.abs(long[3])).toBeLessThan(0.45); // goes the long way: ~ 135 degrees
    const q170 = [0, 0, Math.sin((85 * Math.PI) / 180), Math.cos((85 * Math.PI) / 180)];
    const angle = (q: number[]) => 2 * Math.atan2(q[2], q[3]);
    expect(angle(slerp(q0, q170, 0.25))).toBeCloseTo((170 * Math.PI) / 180 / 4, 9);
    expect(angle(slerp(q0, q170, 0.25, "nlerp"))).not.toBeCloseTo(angle(slerp(q0, q170, 0.25)), 2);
  });
  it("cubic spline: Hermite basis with tangents scaled by t_d (value, in, out layout)", () => {
    // v0 = 0, b0 = 1; v1 = 0, a1 = 0; td = 2: v(t=0.5) = (t^3-2t^2+t) * b0 * td = 0.125 * 2
    const c = ch("CUBICSPLINE", "translation", [0, 2], [[0, 0, 0], [0, 0, 0], [1, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expect(sampleChannel(c, 1)![0]).toBeCloseTo(0.25, 12);
    const w = ch("CUBICSPLINE", "weights", [0, 2], [[0], [0], [0], [0], [0.5], [1], [0], [0], [0], [0], [0], [0]], 2);
    const v = sampleChannel(w, 1)!;
    expect(v[0]).toBeCloseTo(0.125, 12);
    expect(v[1]).toBeCloseTo(0.25, 12);
  });
});

for (const id of ANIM_IDS) {
  const f = getFeature(id);
  if (!f) continue;
  describe(`lockstep oracle: ${id}`, () => {
    const { valid } = validPermutations(f);
    const assets = valid.map((p) => ({ p, ...assetJson(f, p) }));

    it("every permutation declares sample times within the animation and a frame per time", () => {
      for (const { p, json, markers } of assets) {
        const times = f.times!(p);
        expect(times.length, JSON.stringify(p)).toBeGreaterThanOrEqual(3);
        const d = dur(json);
        for (const t of times) expect(t, JSON.stringify(p)).toBeLessThanOrEqual(d + 1e-9);
        for (const m of markers) expect(m.timed?.map((x) => x.time), JSON.stringify(p)).toEqual(times);
      }
    });

    it("correct viewer: the check plate covers the X plate and every sample point is green at a dense grid of times and at the manifest times", () => {
      for (const { p, json, markers } of assets) {
        const times = new Set([...grid(dur(json), 1 / 12), ...f.times!(p)]);
        for (const t of times) {
          const l = look(json, markers, t, {}, f.times!(p).includes(t));
          expect(l.notCheck, `${JSON.stringify(p)} t=${t}`).toEqual([]);
          expect(l.samples, `${JSON.stringify(p)} t=${t}`).toEqual([]);
        }
      }
    });

    it("reference error bound: X corners stay inside the check plate by at least MARGIN/2 on a 1/240 s grid, and the plates stay inside the cell", () => {
      for (const { p, json } of assets) {
        let worst = -Infinity;
        for (const t of grid(dur(json), 1 / 240)) {
          const xs = plateCorners(json, "x.plate", t, {});
          const cs = plateCorners(json, "check.plate", t, {});
          worst = Math.max(worst, outsideBy(xs, cs));
          for (const c of cs) for (const k of [0, 1]) expect(Math.abs(c[k]), `${JSON.stringify(p)} t=${t}`).toBeLessThan(0.5);
        }
        // the X lies inside the check plate with at least this much to spare (nominal margin: MARGIN, shrunk by node scale)
        expect(-worst, JSON.stringify(p)).toBeGreaterThan(MARGIN / 2 * 0.8);
      }
    });

    it("a viewer that does not animate shows the red X at rest, at every sample time", () => {
      for (const { p, json } of assets.slice(0, 40)) {
        const clone = structuredClone(json);
        delete clone.animations;
        const l = look(clone, [], 0, {});
        expect(l.red, JSON.stringify(p)).toBeGreaterThan(0);
      }
    });

    it("mutants: red at some manifest time exactly where `mutate` says they are effective", () => {
      const bitten = new Map<string, number>();
      const problems: string[] = [];
      for (const m of f.mutants!) {
        expect(m.rewrite, m.id).toBeTruthy();
        for (const { p, json, markers } of assets) {
          const viewer = m.mutate(p);
          const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          const times = f.times!(p);
          const reds = times.filter((t) => look(clone, markers, t, m.evalOptions).red > 0);
          const fails = times.filter((t) => look(clone, markers, t, m.evalOptions, true).samples.length > 0);
          if (effective) {
            if (!reds.length) problems.push(`${m.id}: no red at any manifest time on ${JSON.stringify(p)}`);
            else if (!fails.length) problems.push(`${m.id}: sample points never fail on ${JSON.stringify(p)}`);
            else bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else if (reds.length) problems.push(`${m.id}: declared ineffective but red at t=${reds.join(",")} on ${JSON.stringify(p)}`);
        }
      }
      for (const m of f.mutants!) if (!(bitten.get(m.id) ?? 0)) problems.push(`${m.id} bites nowhere`);
      expect(problems).toEqual([]);
    });
  });
}
void PLATE_C; void PLATE_X;
export type { AnimOptions, Tri };

describe("timed markers and the render check", () => {
  const stats = (over: object) => ({ id: "check", oracle: "occlude" as const, mode: "points" as const, n: 250, green: 0, red: 0, other: 0, mean: [0, 0, 0] as [number, number, number], fGreen: 1, fRed: 0, ...over });
  it("an animated marker fails on a single failing rim point; a static sample-point marker tolerates it", () => {
    const one = { fGreen: 0.96, fRed: 0 };
    expect(markerPasses(stats({ timed: true, ...one }))).toBe(false);
    expect(markerCatches(stats({ timed: true, ...one }))).toBe(true);
    expect(markerPasses(stats(one))).toBe(true);
    expect(markerPasses(stats({ timed: true, fGreen: 1, fRed: 0 }))).toBe(true);
    expect(markerCatches(stats({ timed: true, fGreen: 1, fRed: 0 }))).toBe(false);
  });
  it("markerAt picks the frame of a sample time and falls back to the static marker", () => {
    const m = { id: "c", oracle: "occlude" as const, expected: "green" as const, box: { min: [0, 0, 0], max: [1, 1, 0] } as any, samplePoints: [{ s: 0, t: 0 }], timed: [{ time: 1, box: { min: [2, 2, 0], max: [3, 3, 0] } as any, samplePoints: [{ s: 1, t: 1 }] }] };
    expect(markerAt(m, 1).box.min[0]).toBe(2);
    expect(markerAt(m, 1).samplePoints![0].s).toBe(1);
    expect(markerAt(m, 2).box.min[0]).toBe(0);
  });
  it("every animated test ships sample times and a manifest `times` entry equal to its marker frames", () => {
    for (const id of ANIM_IDS) {
      const f = getFeature(id)!;
      const e = manifestFor({ features: [id], layouts: ["cells"] });
      expect(e.length).toBeGreaterThan(0);
      for (const t of e) {
        expect(t.times, t.name).toEqual(f.times!(t.params));
        expect(t.markers[0].timed!.map((x) => x.time), t.name).toEqual(t.times);
      }
    }
  });
});
