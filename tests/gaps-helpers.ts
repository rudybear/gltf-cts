import { expect } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Colour, type FeatureModule, type Params } from "../src";
import { evaluate, meshKind, colourAt, visibleAt, type EvalOptions } from "../src/oracle/sceneEval";
import { geomImage, X_SIZE } from "../src/features/geom/common";

const dec = new TextDecoder();

/** One cell of a feature (the generated asset), by exact params. */
export const cellOf = (f: FeatureModule, p: Params) =>
  buildCellAsset(planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0]);

/** The embedded rendition of one cell, parsed (what any viewer reads). */
export function embeddedJson(f: FeatureModule, p: Params) {
  const { doc, markers } = cellOf(f, p);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers, doc };
}

/** The X plate's half extents (read from the unmutated asset). */
export function xRect(json: any): [number, number] {
  const m = json.meshes.find((x: any) => x.name === "x.plate");
  const a = json.accessors[m.primitives[0].attributes.POSITION];
  return [a.max[0], a.max[1]];
}
const grid = (r: [number, number], f: (x: number, y: number) => void) => {
  const hx = r[0] - 0.02;
  const hy = r[1] - 0.02;
  for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) f(-hx + (2 * hx * i) / 16, -hy + (2 * hy * j) / 16);
};

/** Does the red X plate show (its mesh visible, or a red-classified pixel) anywhere over its area? */
export function redSeen(json: any, opts: EvalOptions = {}): boolean {
  const { tris } = evaluate(json, opts);
  let seen = false;
  grid(xRect(json), (x, y) => {
    const hit = visibleAt(tris, x, y);
    if (hit && (meshKind(hit.tri.mesh) === "x" || colourAt(json, tris, x, y, geomImage) === "red")) seen = true;
  });
  return seen;
}

/** Failures of a geometric cell: X plate visible anywhere, or a marker sample point that is not green. */
export function verdict(json: any, markers: { id: string; oracle: string; box: any; samplePoints?: { s: number; t: number }[] }[], opts: EvalOptions = {}): string[] {
  const { tris } = evaluate(json, opts);
  const fails: string[] = [];
  grid(xRect(json), (x, y) => {
    const hit = visibleAt(tris, x, y);
    if (!hit) fails.push(`nothing at (${x.toFixed(2)},${y.toFixed(2)})`);
    else if (meshKind(hit.tri.mesh) !== "check") fails.push(`${hit.tri.mesh} visible at (${x.toFixed(2)},${y.toFixed(2)})`);
  });
  for (const m of markers) {
    if (m.oracle === "goldenOnly") continue;
    for (const s of m.samplePoints ?? []) {
      const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]);
      const y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
      const c = colourAt(json, tris, x, y, geomImage);
      if (c !== "green") fails.push(`${m.id} sample (${s.s.toFixed(2)},${s.t.toFixed(2)}) is ${c}`);
    }
  }
  void X_SIZE;
  return fails;
}

/** Pair modules: correct reading all green; every mutant not-all-green somewhere (red where the CPU simulator can say). */
export function pairReport(id: string) {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  const bites = new Map<string, number>();
  for (const m of f.mutants!) bites.set(m.id, 0);
  for (const p of valid) {
    const { markers } = cellOf(f, p);
    const good = f.simulate!(markers, p).flat();
    expect(good.every((c) => c === "green"), `${id} correct reading not green for ${JSON.stringify(p)}: ${good}`).toBe(true);
    for (const m of f.mutants!) {
      if (m.appliesTo && !m.appliesTo(p)) continue;
      const cols: Colour[] = f.simulate!(markers, m.mutate(p)).flat();
      if (cols.includes("red")) bites.set(m.id, bites.get(m.id)! + 1);
      else expect(cols.every((c) => c === "green"), `${m.id}`).toBe(true);
    }
  }
  return { f, valid, bites };
}
