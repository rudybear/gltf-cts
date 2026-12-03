import { describe, expect, it } from "vitest";
import {
  buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params
} from "../src";
import { evaluate, meshKind, colourAt, visibleAt, type EvalOptions } from "../src/oracle/sceneEval";
import { geomImage, X_SIZE } from "../src/features/geom/common";

const GEOM_IDS = [
  "buffer.layout", "accessor.componentType", "accessor.sparse", "mesh.primitiveMode", "node.transform", "scene.default", "mesh.morphStatic", "skin.static", "accessor.sparseUse"
];
const dec = new TextDecoder();

/** The embedded rendition of one cell, parsed (what any viewer reads). */
function assetJson(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const out = doc.finish("glTF-Embedded", "t");
  return { json: JSON.parse(dec.decode(out.get("t.gltf")!)), markers, plan };
}

/** Is the cell all-green for a viewer (json, options)? Returns the failures. */
type Rect = [number, number];
/** Half extents of the red X plate (read from the unmutated asset). */
function xRect(json: any): Rect {
  const m = json.meshes.find((x: any) => x.name === "x.plate");
  const a = json.accessors[m.primitives[0].attributes.POSITION];
  return [a.max[0], a.max[1]];
}
const grid = (r: Rect, f: (x: number, y: number) => void) => {
  const hx = r[0] - 0.02;
  const hy = r[1] - 0.02;
  for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) f(-hx + (2 * hx * i) / 16, -hy + (2 * hy * j) / 16);
};

/** Does a viewer show RED anywhere over the X plate's area (the X mesh itself, or a red-classified pixel)? */
function redSeen(json: any, r: Rect, opts: EvalOptions = {}): boolean {
  const { tris } = evaluate(json, opts);
  let seen = false;
  grid(r, (x, y) => {
    const hit = visibleAt(tris, x, y);
    if (hit && (meshKind(hit.tri.mesh) === "x" || colourAt(json, tris, x, y, geomImage) === "red")) seen = true;
  });
  return seen;
}

function verdict(json: any, markers: MarkerMeta[], opts: EvalOptions = {}, rect: Rect = [X_SIZE / 2, X_SIZE / 2]): string[] {
  const { tris } = evaluate(json, opts);
  const fails: string[] = [];
  // 1. the red X plate must not be visible anywhere
  {
    grid(rect, (x, y) => {
      const hit = visibleAt(tris, x, y);
      if (!hit) fails.push(`nothing at (${x.toFixed(2)},${y.toFixed(2)})`);
      else if (meshKind(hit.tri.mesh) !== "check") fails.push(`${hit.tri.mesh} visible at (${x.toFixed(2)},${y.toFixed(2)})`);
    });
  }
  // 2. every marker sample point reads green
  for (const m of markers) {
    if (m.oracle === "goldenOnly") continue;
    for (const s of m.samplePoints ?? []) {
      const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]);
      const y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
      const c = colourAt(json, tris, x, y, geomImage);
      if (c !== "green") fails.push(`${m.id} sample (${s.s.toFixed(2)},${s.t.toFixed(2)}) is ${c}`);
    }
  }
  return fails;
}

const triangleCell = (f: FeatureModule, p: Params) => f.id !== "mesh.primitiveMode" || String(p.mode).startsWith("TRIANGLE");

for (const id of GEOM_IDS) {
  const f = getFeature(id)!;
  describe(`geometric oracle: ${id}`, () => {
    const { valid } = validPermutations(f);

    it("registers with mutants", () => {
      expect(f.mutants!.length).toBeGreaterThanOrEqual(3);
      for (const m of f.mutants!) expect(m.rewrite || m.evalOptions, m.id).toBeTruthy();
    });

    it("correct semantics: the check plate fully covers the X and every sample point is green", () => {
      for (const p of valid) {
        if (!triangleCell(f, p)) continue;
        const { json, markers } = assetJson(f, p);
        expect(verdict(json, markers, {}, xRect(json)), JSON.stringify(p)).toEqual([]);
      }
    });

    it("every mutant shows the red X exactly where its `mutate` claims it is effective", () => {
      const bitten = new Map<string, number>();
      for (const m of f.mutants!) {
        for (const p of valid) {
          if (!triangleCell(f, p)) continue;
          const { json, markers } = assetJson(f, p);
          const viewer = m.mutate(p);
          const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite?.(clone, p);
          const rect = xRect(json);
          const fails = verdict(clone, markers, m.evalOptions, rect);
          if (effective) {
            // a failure must SHOW RED, not merely "not green". Exception: an un-normalised COLOR_0 saturates
            // to cyan/white (a multiplicative colour can never turn red), so only "not green" is asserted there.
            const saturates = m.id === "ignores-normalized" && p.texcoord === "float";
            if (!saturates) expect(redSeen(clone, rect, m.evalOptions), `${m.id} must show red on ${JSON.stringify(p)}`).toBe(true);
            expect(fails.length, `${m.id} must be caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
            bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else {
            expect(fails, `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toEqual([]);
          }
        }
      }
      for (const m of f.mutants!) {
        const goldenOnly = f.id === "mesh.primitiveMode" && /^(line|lines)-/.test(m.id);
        if (!goldenOnly) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
      }
    });
  });
}
