/**
 * Property x writer pairs in a render report (pure but for the manifest it is given): the per-cell evidence behind the coverage grid
 * (`pair: <probe template> x <writer>`, src/coverage/pairs.ts) and the engine verdicts of the real cells.
 *
 * A sheet is one render, so a mutant's red X or a real cell's failure is read from the markers of the cell (`c<index>...`) only:
 * - a pair is RENDERED when a mutant that changes the cell (and counts as red under the item coverage's rule) has a non-skipped result; it shows RED when
 *   the cell's own markers show red in at least one engine (the same rule as harness/redEvidence.ts);
 * - the real cell of an engine passes when every marker of the cell passes (`markerPasses`).
 */
import type { ManifestEntry } from "../src/emit";
import { cellMarkerPrefix, cellsOfEntry, mutantsOfCell, pairKey, type PairReport } from "../src/coverage";
import { familyPlan } from "../src/features/matrix";
import { getFeature } from "../src/features/registry";
import type { Mutant } from "../src/features/types";
import { markerPasses } from "./classify";
import { markerShowsRed } from "./redEvidence";
import type { Result, Slim } from "./report";

/** `<feature>|<probe>|<writer>` */
export const fullPairKey = (feature: string, probe: string, writer: string): string => `${feature}|${pairKey(probe, writer)}`;

const inCell = (m: Slim, index: number): boolean => { const p = cellMarkerPrefix(index); return m.id === p || (m.id.startsWith(p) && m.id.length === p.length + 1 && /[a-z]/.test(m.id[p.length])); };

export interface PairEvidence {
  /** Pairs with a non-skipped render of a mutant that backs the claim. */
  rendered: Set<string>;
  /** Pairs whose such mutant showed red in the cell in at least one engine. */
  red: Set<string>;
  /** Real cells, by pair then renderer: how many (trigger / value) cells passed and failed. */
  real: Map<string, Record<string, { pass: number; fail: number }>>;
  renderers: string[];
}

/** `backs(feature, mutant)`: whether a mutant counts as evidence for a red claim (the item coverage's `countsAsRed`, or its evidence-free version when regenerating red-evidence.json). */
export function pairEvidence(results: Result[], entries: ManifestEntry[], backs: (feature: string, m: Mutant) => boolean): PairEvidence {
  const byName = new Map(entries.filter((e) => familyPlan(e.featureId)).map((e) => [e.name, e]));
  const ev: PairEvidence = { rendered: new Set(), red: new Set(), real: new Map(), renderers: [] };
  const renderers = new Set<string>();
  for (const r of results) {
    const e = byName.get(r.test);
    if (!e) continue;
    renderers.add(r.renderer);
    if (r.status === "skipped") continue;
    const fp = familyPlan(e.featureId)!;
    for (const c of cellsOfEntry(e)) {
      const key = fullPairKey(e.featureId, c.probe.id, c.writer);
      const mine = (r.markers ?? []).filter((m) => inCell(m, c.index));
      if (!r.mutant) {
        const slot = ((ev.real.get(key) ?? (ev.real.set(key, {}), ev.real.get(key)!))[r.renderer] ??= { pass: 0, fail: 0 });
        if (r.status === "error" || !mine.length || !mine.every((m) => markerPasses(m as never))) slot.fail++;
        else slot.pass++;
        continue;
      }
      if (r.status === "error") continue;
      const wm = fp.writers.find((w) => w.id === c.writer);
      const mut = getFeature(e.featureId)?.mutants?.find((m) => m.id === r.mutant);
      if (!wm || !mut || !backs(e.featureId, mut) || !mutantsOfCell(fp, e, c.probe).includes(r.mutant)) continue;
      ev.rendered.add(key);
      if (mine.some(markerShowsRed)) ev.red.add(key);
    }
  }
  ev.renderers = [...renderers].sort();
  return ev;
}

/** Proven pairs of the coverage grid whose backing mutants rendered but never showed red in the cell: overclaims (the grid would claim proof the renders do not show). */
export function pairOverclaims(pairs: PairReport, ev: PairEvidence): string[] {
  const out: string[] = [];
  for (const f of pairs.families)
    for (const row of f.rows)
      for (const [w, cell] of Object.entries(row.cells)) {
        const key = fullPairKey(f.id, row.probe, w);
        if (cell.status === "covered" && ev.rendered.has(key) && !ev.red.has(key)) out.push(`${f.id} ${row.probe} x ${w}: counted proven by coverage but no mutant showed red in the cell in any engine`);
      }
  return out;
}

/** `neverRedPairs` of red-evidence.json: `{feature: ["<probe>|<writer>"]}`, the rendered pairs that never showed red. */
export function neverRedPairs(ev: PairEvidence): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const k of [...ev.rendered].filter((x) => !ev.red.has(x)).sort()) {
    const [feature, ...rest] = k.split("|");
    (out[feature] ??= []).push(rest.join("|"));
  }
  return out;
}

/** `render/matrix-pairs.json`: the engine verdicts of every real matrix cell (also of the sheets the site does not host). Small: counts per pair and renderer. */
export function matrixPairsJson(ev: PairEvidence): string {
  const pairs: Record<string, Record<string, { pass: number; fail: number }>> = {};
  for (const k of [...ev.real.keys()].sort()) pairs[k] = ev.real.get(k)!;
  return JSON.stringify({ note: "Engine verdicts of the real cells of the property x writer matrix, from the CI render (every sheet, hosted or not): pass / fail counts of the (trigger, value) cells of a pair.", renderers: ev.renderers, pairs });
}
