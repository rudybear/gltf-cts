import { InteractivityRuntime } from "@gltfi/runtime";
import { buildCellAsset, planTests, type Params } from "../src";
import { listFeatures } from "../src/features/registry";
import type { FeatureModule } from "../src";

export interface HeadlessResult {
  /** Pointer -> last value written by the graph (e.g. /nodes/5/translation). */
  writes: Map<string, number[] | boolean[] | number | boolean>;
  vars: Map<string, unknown>;
  byIndex: unknown[];
}

/** Run a KHR_interactivity asset's graph with the reference interpreter (@gltfi/runtime): start, then 60 Hz ticks up to `duration`. */
export function runHeadless(json: Record<string, any>, duration: number, hz = 60): HeadlessResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  // validate:false so that a node the interpreter rejects (see KNOWN_DEVIATIONS) only fails its own cell, not the whole asset
  const ext = json.extensions.KHR_interactivity;
  const rt = new InteractivityRuntime(ext.graphs[ext.graph ?? 0], json, null, { validate: false });
  const writes: HeadlessResult["writes"] = new Map();
  rt.bindAdapter({ applyPointer: (p, v) => writes.set(p, v) });
  rt.start();
  for (let t = 0; t < duration; t += 1 / hz) rt.tick(1 / hz);
  const vars = new Map<string, unknown>();
  const byIndex: unknown[] = [];
  (json.extensions.KHR_interactivity.graphs[json.extensions.KHR_interactivity.graph ?? 0].variables ?? []).forEach((v: { name?: string }, i: number) => {
    byIndex.push((rt.getVariableByIndex(i) as { data: unknown[] }).data);
    if (v.name) vars.set(v.name, byIndex[i]);
  });
  return { writes, vars, byIndex };
}

export const interactivityFeatures = (): FeatureModule[] => listFeatures().filter((f) => f.id.startsWith("interactivity."));

export interface CellOutcome { cell: string; marker: string; moved: boolean; passVar: boolean; rows: boolean[] }
/** Judge one generated asset: which cells ended green (check moved over the X AND HasPassed true). */
export function judgeAsset(f: FeatureModule, params: Params, mutate?: (json: any) => void): { outcomes: CellOutcome[]; json: any } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const json = structuredClone(doc.json);
  mutate?.(json);
  const dur = f.interactivity!(params).duration;
  const res = runHeadless(json, dur);
  const outcomes = markers.filter((m) => m.sim).map((m) => {
    const { cell, pointer, value } = m.sim as { cell: string; pointer: string; value?: unknown };
    const w = res.writes.get(pointer);
    // the written value must be the one that reveals the check: translation z in front of the backplate, alpha 1, visible, offset (0,0)
    const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)) : a === b);
    const moved = value !== undefined ? w !== undefined && same(w, value) : w !== undefined && (pointer.endsWith("/translation") ? (w as number[])[2] > 0.015 : pointer.endsWith("baseColorFactor") ? (w as number[])[3] === 1 : pointer.endsWith("/visible") ? w === true : (w as number[])[0] === 0);
    const passVar = (res.vars.get(`TestResult_HasPassed_${cell}`) as boolean[] | undefined)?.[0] === true;
    const rows: boolean[] = [];
    for (let k = 0; ; k++) {
      const v = res.vars.get(`TestResult_Row_${cell}#${k}`) as boolean[] | undefined;
      if (!v) break;
      rows.push(v[0] === true);
    }
    return { cell, marker: m.id, moved, passVar, rows };
  });
  return { outcomes, json };
}
