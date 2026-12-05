/**
 * Coverage dimension `pair: <probe template> x <writer>` of the property x writer matrix (docs/plans/property-writer-matrix.md, section 7).
 *
 * A pair is a row (probe) and a column (writer) of a family's grid. Status, under the SAME red-evidence rule as the item coverage:
 * - n/a: the writer cannot drive the probe (its own `valid` reason) with any trigger / value class the family runs;
 * - covered ("proven"): some writer mutant changes the pair's cell, is `countsAsRed` (a rewrite mutant, not `notRed`, not listed in red-evidence.json `neverRed`)
 *   and the pair itself is not listed in red-evidence.json `neverRedPairs` (a cell whose rendered mutants never showed a red X in any engine); the oracle of
 *   the matrix is `reveal`, which is self-verifying;
 * - weak: the pair is built but no mutant of it is known to show a red X.
 * Evidence is regenerated from CI render reports (`pnpm red-evidence`), never overclaimed: `render:merge` re-checks every proven pair against the cell's own markers.
 */
import type { ManifestEntry } from "../emit";
import { getFeature } from "../features/registry";
import type { Mutant } from "../features/types";
import { FAMILIES, familyPlan, type FamilyPlan } from "../features/matrix";
import type { Probe } from "../probes";
import type { CellRecord } from "../writers";
import { pairKey, type PairCell, type PairFamily, type PairReport, type PairRow, type PairStatus } from "./types";

const pad2 = (i: number) => String(i + 1).padStart(2, "0");

/** The cells of a (matrix) manifest entry: the plan's sheet of its params, as `{probe, index}` (the marker ids of cell `index` start with `c<index>`). */
export function cellsOfEntry(e: Pick<ManifestEntry, "featureId" | "params">): { family: string; writer: string; probe: Probe; index: number }[] {
  const fp = familyPlan(e.featureId);
  if (!fp) return [];
  const sheet = fp.plan.get(`${e.params.writer}|${e.params.trigger}|${e.params.value}`)?.[Number(e.params.sheet) - 1];
  return (sheet?.probes ?? []).map((probe, index) => ({ family: e.featureId, writer: String(e.params.writer), probe, index }));
}

/** The marker-id prefix of cell `index` of a sheet (`c03`, `c03a`, ...). */
export const cellMarkerPrefix = (index: number): string => `c${String(index).padStart(2, "0")}`;

const fakeRecord = (pr: Probe, trigger: string, value: string): CellRecord => ({ probe: pr.id, pointer: pr.tmpl, V: pr.V, W: pr.W, sig: pr.sig, trigger, value });

/**
 * Writer mutants (module mutant ids) that change this probe's cell in this entry: those of the entry's manifest mutant list (the sheet level) that also apply to the cell
 * itself (`WriterMutant.applies`).
 */
export function mutantsOfCell(fp: FamilyPlan, entry: Pick<ManifestEntry, "mutants" | "params">, probe: Probe): string[] {
  const w = fp.writers.find((x) => x.id === entry.params.writer);
  if (!w) return [];
  const rec = fakeRecord(probe, String(entry.params.trigger), String(entry.params.value));
  return entry.mutants
    .filter((em) => w.mutants.some((m) => `${w.id.replace(/\./g, "-")}-${m.id}` === em.id && m.applies(probe, rec)))
    .map((em) => em.id);
}


/**
 * The pair report from the cell manifest entries (`entries` of every feature, as buildCoverage has them).
 * `countsAsRed(featureId, mutant)` is the item coverage's red rule; `neverRedPairs` the committed pair evidence (`{featureId: ["<probe>|<writer>"]}`).
 */
export function buildPairs(
  entries: ManifestEntry[],
  countsAsRed: (featureId: string, m: Mutant) => boolean,
  neverRedPairs: Record<string, string[]> = {}
): PairReport {
  const families: PairFamily[] = [];
  for (const def of FAMILIES) {
    const fp = familyPlan(def.id);
    const f = getFeature(def.id);
    if (!fp || !f) continue;
    const mine = entries.filter((e) => e.featureId === def.id);
    const never = new Set(neverRedPairs[def.id] ?? []);
    const rows: PairRow[] = fp.probes.map((probe) => {
      const cells: Record<string, PairCell> = {};
      for (const w of fp.writers) {
        const refs = mine.filter((e) => e.params.writer === w.id && cellsOfEntry(e).some((c) => c.probe.id === probe.id));
        if (!refs.length) {
          const why = w.triggers.flatMap((trigger) => w.values.map((value) => w.valid(probe, { trigger, value }))).filter((r): r is string => r !== true);
          cells[w.id] = { status: "na", reason: why[0] ?? "no sheet", mutants: { total: 0, red: 0 }, tests: [], axes: [] };
          continue;
        }
        const seen = new Set<string>(), red = new Set<string>();
        for (const e of refs)
          for (const id of mutantsOfCell(fp, e, probe)) {
            seen.add(id);
            const m = f.mutants?.find((x) => x.id === id);
            if (m && countsAsRed(def.id, m)) red.add(id);
          }
        const proven = red.size > 0 && !never.has(pairKey(probe.id, w.id));
        cells[w.id] = {
          status: proven ? "covered" : "weak",
          reason: proven ? `${[...red][0]}${red.size > 1 ? ` and ${red.size - 1} more` : ""} shows a red X` : red.size ? "its rendered mutants never showed a red X in any engine (red-evidence.json neverRedPairs)" : seen.size ? "no mutant of this cell is known to show a red X" : "no mutant changes this cell",
          mutants: { total: seen.size, red: red.size },
          tests: refs.map((e) => e.name),
          axes: refs.map((e) => ({ trigger: String(e.params.trigger), value: String(e.params.value) }))
        };
      }
      return { probe: probe.id, label: probe.label.join(" "), cells };
    });
    const counts: Record<PairStatus, number> = { covered: 0, weak: 0, na: 0 };
    for (const r of rows) for (const c of Object.values(r.cells)) counts[c.status]++;
    families.push({ id: def.id, title: def.title, writers: fp.writers.map((w) => w.id), rows, counts });
  }
  const sum = (s: PairStatus) => families.reduce((n, x) => n + x.counts[s], 0);
  return { families, total: sum("covered") + sum("weak"), proven: sum("covered"), weak: sum("weak") };
}
