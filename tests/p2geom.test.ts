import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { colourAt, evaluate, meshKind, visibleAt, type EvalOptions, type Tri } from "../src/oracle/sceneEval";
import { geomImage } from "../src/features/geom/common";

/**
 * P2 geometry modules (audit rows G15-G41): CPU proof that the correct reading covers every red X with a green check at every sample point,
 * and that every mutant shows red exactly where it declares itself effective. Alpha modes are honoured here (the evaluator draws everything opaque).
 */
const IDS = ["node.hierarchy", "mesh.primitives", "mesh.stripWinding", "skin.weights", "skin.joints"];
const dec = new TextDecoder();

function assetJson(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const out = doc.finish("glTF-Embedded", "t");
  return { json: JSON.parse(dec.decode(out.get("t.gltf")!)), markers };
}

type Rect = { x: [number, number]; y: [number, number] };
const area = (r: Rect) => (r.x[1] - r.x[0]) * (r.y[1] - r.y[0]);
/** World rectangles of every red X plate of the unmutated asset (degenerate ones, e.g. under a zero scale, are not areas to cover). */
function xRects(json: any): Rect[] {
  const { prims } = evaluate(json);
  return prims
    .filter((pr) => meshKind(pr.mesh) === "x")
    .map((pr) => ({
      x: [Math.min(...pr.positions.map((v) => v[0])), Math.max(...pr.positions.map((v) => v[0]))] as [number, number],
      y: [Math.min(...pr.positions.map((v) => v[1])), Math.max(...pr.positions.map((v) => v[1]))] as [number, number]
    }))
    .filter((r) => area(r) > 0.005);
}
const grid = (r: Rect, f: (x: number, y: number) => void) => {
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++) f(r.x[0] + 0.02 + ((r.x[1] - r.x[0] - 0.04) * i) / 12, r.y[0] + 0.02 + ((r.y[1] - r.y[0] - 0.04) * j) / 12);
};

/** Drop triangles that alpha MASK / BLEND would not draw (alpha = baseColorFactor.a * COLOR_0.a; a VEC3 COLOR_0 has alpha 1). */
function alphaCull(json: any, tris: Tri[]): Tri[] {
  return tris.filter((t) => {
    const mat = t.material !== undefined ? json.materials[t.material] : undefined;
    if (!mat || !mat.alphaMode || mat.alphaMode === "OPAQUE") return true;
    let a = mat.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1;
    if (t.color) a *= t.color.reduce((s, c) => s + (c.length > 3 ? c[3] : 1), 0) / 3;
    return a >= (mat.alphaMode === "MASK" ? mat.alphaCutoff ?? 0.5 : 0.5);
  });
}
const drawn = (json: any, opts: EvalOptions) => alphaCull(json, evaluate(json, opts).tris);

function fails(json: any, markers: MarkerMeta[], rects: Rect[], opts: EvalOptions = {}): string[] {
  const tris = drawn(json, opts);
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
  const tris = drawn(json, opts);
  let seen = false;
  for (const r of rects)
    grid(r, (x, y) => {
      const hit = visibleAt(tris, x, y);
      if (!hit || meshKind(hit.tri.mesh) === "x" || colourAt(json, tris, x, y, geomImage) === "red") seen = true;
    });
  // an X-kind plate drawn anywhere over the check counts as red too (decoys in front of the check)
  for (const t of tris) if (meshKind(t.mesh) === "x" && t.node.startsWith("x.") && t.node !== "x.plate") seen = seen || decoyOverCheck(tris, t);
  return seen;
}
function decoyOverCheck(tris: Tri[], t: Tri): boolean {
  const cx = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3;
  const cy = (t.p[0][1] + t.p[1][1] + t.p[2][1]) / 3;
  const hit = visibleAt(tris, cx, cy);
  return !!hit && hit.tri === t;
}

export { assetJson, xRects, fails, redSeen };

for (const id of IDS) {
  const f = getFeature(id)!;
  describe(`P2 geometry oracle: ${id}`, () => {
    const { valid } = validPermutations(f);
    it("registers with at least two mutants", () => {
      expect(f.mutants!.length).toBeGreaterThanOrEqual(2);
      for (const m of f.mutants!) expect(m.rewrite || m.evalOptions, m.id).toBeTruthy();
    });
    it("correct semantics: every X is fully covered, no decoy shows, every sample point is green", () => {
      for (const p of valid) {
        const { json, markers } = assetJson(f, p);
        expect(fails(json, markers, xRects(json)), JSON.stringify(p)).toEqual([]);
        expect(redSeen(json, xRects(json)), JSON.stringify(p)).toBe(false);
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
          const o = m.rewrite ? undefined : m.evalOptions;
          const fl = fails(clone, markers, rects, o);
          if (effective) {
            expect(redSeen(clone, rects, o) || fl.length > 0, `${m.id} must show red on ${JSON.stringify(p)}`).toBe(true);
            expect(fl.length + Number(redSeen(clone, rects, o)), `${m.id} must be caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
            bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else {
            expect(fl, `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toEqual([]);
            expect(redSeen(clone, rects, o), `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toBe(false);
          }
        }
      }
      for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
    });
  });
}

/* ---------- animation.mirrorFlip: the determinant rule is re-evaluated at every judged time ---------- */
import { markerAt } from "../src/oracle/types";
import { mirroredAt } from "../src/features/anim/mirrorFlip";

describe("P2 geometry oracle: animation.mirrorFlip (timed)", () => {
  const f = getFeature("animation.mirrorFlip")!;
  const { valid } = validPermutations(f);
  const at = (json: any, markers: MarkerMeta[], rects: Rect[], t: number) => fails(json, markers.map((m) => markerAt(m, t)), rects, { time: t });
  it("correct viewer: the single-sided plate covers the X and every timed sample is green in both determinant states", () => {
    for (const p of valid) {
      const { json, markers } = assetJson(f, p);
      const times = f.times!(p);
      expect(new Set(times.map((t) => mirroredAt(p, t))).size, "both states are judged").toBe(2);
      for (const t of times) expect(at(json, markers, xRects(json), t), `${JSON.stringify(p)} t=${t}`).toEqual([]);
    }
  });
  it("every mutant shows red at some judged time", () => {
    for (const p of valid) {
      const { json, markers } = assetJson(f, p);
      const rects = xRects(json);
      for (const m of f.mutants!) {
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        const bad = f.times!(p).filter((t) => at(clone, markers, rects, t).length > 0);
        const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
        if (effective) expect(bad.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
        else expect(bad, `${m.id} ${JSON.stringify(p)}`).toEqual([]);
      }
    }
  });
});

/* ---------- mesh.pointLineUnlit: independent CPU reader of the unlit sum (the evaluator draws triangles only) ---------- */
import { unlitColour } from "../src/features/geom/pointLineUnlit";

describe("P2 geometry oracle: mesh.pointLineUnlit", () => {
  const f = getFeature("mesh.pointLineUnlit")!;
  const { valid } = validPermutations(f);
  it("declares the asset-lights staging and the reveal oracle; every cell is a dense NORMAL-less glyph", () => {
    expect(f.lighting).toBe("asset");
    expect(f.oracle).toBe("reveal");
    for (const p of valid) {
      const { json } = assetJson(f, p);
      const pr = json.meshes.find((m: any) => m.name === "check.glyph").primitives[0];
      expect(pr.attributes.NORMAL, JSON.stringify(p)).toBeUndefined();
      expect(pr.mode).toBe(p.mode === "LINES" ? 1 : 0);
    }
  });
  it("unlit reading: green; each effective mutant reads not green; ineffective ones stay green", () => {
    const bitten = new Map<string, number>();
    for (const p of valid) {
      const { json } = assetJson(f, p);
      expect(unlitColour(json), JSON.stringify(p)).toBe("green");
      for (const m of f.mutants!) {
        const c = structuredClone(json);
        m.rewrite!(c, p);
        const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
        if (effective) {
          expect(unlitColour(c), `${m.id} ${JSON.stringify(p)}`).not.toBe("green");
          bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        } else expect(unlitColour(c), `${m.id} ${JSON.stringify(p)}`).toBe("green");
      }
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, m.id).toBeGreaterThan(0);
  });
});

/* ---------- ext.nodeVisibilitySkin: the spec's visibility is applied to the JSON first (the evaluator ignores KHR_node_visibility) ---------- */
import { honourVisibility } from "../src/features/khr/nodeVisibilitySkin";

describe("P2 geometry oracle: ext.nodeVisibilitySkin", () => {
  const f = getFeature("ext.nodeVisibilitySkin")!;
  const { valid } = validPermutations(f);
  it("spec visibility: the skinned check covers the X, no decoy draws (also the one attached below a hidden joint)", () => {
    for (const p of valid) {
      const { json, markers } = assetJson(f, p);
      const rects = xRects(json); // the X plate is not in a hidden subtree
      const honoured = structuredClone(json);
      honourVisibility(honoured);
      expect(fails(honoured, markers, rects), JSON.stringify(p)).toEqual([]);
      expect(redSeen(honoured, rects), JSON.stringify(p)).toBe(false);
      // without honouring visibility the decoys draw over the check
      expect(redSeen(json, rects) || fails(json, markers, rects).length > 0, `${JSON.stringify(p)} (decoys hidden only by the extension)`).toBe(true);
    }
  });
  it("every mutant shows red exactly where it declares itself effective", () => {
    const bitten = new Map<string, number>();
    for (const m of f.mutants!) for (const p of valid) {
      const { json, markers } = assetJson(f, p);
      const rects = xRects(json);
      const clone = structuredClone(json);
      m.rewrite!(clone, p);
      const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
      const red = redSeen(clone, rects) || fails(clone, markers, rects).length > 0;
      expect(red, `${m.id} ${JSON.stringify(p)}`).toBe(effective);
      if (effective) bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, m.id).toBeGreaterThan(0);
  });
});
