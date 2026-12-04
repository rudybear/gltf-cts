/**
 * camera.animated: a camera node (or its parent) is animated; the peephole pieces follow a dense reference of the camera's global pose, so the view through the asset's
 * camera is green at EVERY time. The static camera evaluator (src/oracle/cameraEval.ts) judges the asset with the animation sampled at time t written into the nodes.
 */
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { animatedState, animationDuration } from "../src/oracle/animation";
import { cameraVerdict } from "../src/oracle/cameraEval";
import { loadBuffers, readAccessor } from "../src/oracle/sceneEval";
import { geomImage } from "../src/features/geom/common";

const f = getFeature("camera.animated")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
function asset(p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers, ...f.camera!(p) };
}
/** The document as a static scene at time t: every animated node property is written into the node. */
function atTime(json: any, t: number): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  const j = structuredClone(json);
  const bufs = loadBuffers(j);
  const state = animatedState(j, (i) => readAccessor(j, bufs, i), t);
  for (const [node, s] of state) Object.assign(j.nodes[node], s.translation ? { translation: s.translation } : {}, s.rotation ? { rotation: s.rotation } : {});
  delete j.animations;
  return j;
}
const dur = (json: any) => { const b = loadBuffers(json); return animationDuration(json, (i) => readAccessor(json, b, i)); }; // eslint-disable-line @typescript-eslint/no-explicit-any
const grid = (d: number, step: number) => Array.from({ length: Math.floor(d / step) }, (_, k) => k * step + 0.0037);

describe("camera.animated", () => {
  it("is a camera test with times; the camera is animated and the pieces follow a reference", () => {
    expect(valid).toHaveLength(3);
    for (const p of valid) {
      const a = asset(p);
      expect(a.assetCamera).toBe(0);
      expect(f.times!(p).length).toBeGreaterThan(3);
      expect(a.json.animations[0].channels.length).toBeGreaterThan(2);
      expect(a.markers.length).toBeGreaterThan(4);
    }
  });
  it("correct viewer: every sample point is green through the asset camera at a dense time grid and at the manifest times", () => {
    for (const p of valid) {
      const a = asset(p);
      const times = new Set([...grid(dur(a.json), 1 / 6), ...f.times!(p)]);
      for (const t of times) expect(cameraVerdict(atTime(a.json, t), a.markers, a.assetCamera, a.viewport, geomImage), `${JSON.stringify(p)} t=${t}`).toEqual([]);
    }
  });
  it("a viewer that does not animate fails at rest (the camera's rest pose is displaced)", () => {
    for (const p of valid) {
      const a = asset(p);
      const clone = structuredClone(a.json);
      delete clone.animations;
      expect(cameraVerdict(clone, a.markers, a.assetCamera, a.viewport, geomImage).length, JSON.stringify(p)).toBeGreaterThan(0);
    }
  });
  it("every mutant is caught at some manifest time exactly where `mutate` says it is effective", () => {
    const bitten = new Map<string, number>();
    for (const m of f.mutants!) {
      for (const p of valid) {
        const a = asset(p);
        const viewer = m.mutate(p);
        const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
        const clone = structuredClone(a.json);
        m.rewrite!(clone, p);
        const fails = f.times!(p).filter((t) => cameraVerdict(atTime(clone, t), a.markers, a.assetCamera, a.viewport, geomImage).length > 0);
        if (effective) {
          expect(fails.length, `${m.id} on ${JSON.stringify(p)}`).toBeGreaterThan(0);
          bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        } else expect(fails, `${m.id} declared ineffective on ${JSON.stringify(p)}`).toEqual([]);
      }
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
  });
});
