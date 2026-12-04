/**
 * Known renderer gaps (`/expected-failures.json`, repo root). Format: an object whose keys name a renderer
 * ("three.js ..." -> three, "... Sample Renderer" -> sample, "Babylon.js ..." -> babylon) mapping to entry lists, or a plain array of entries
 * with an explicit `renderer`. Entry: { featureId?, where?, test?, mutant?, expect?, reason }.
 *   where   `--where` syntax (a=v1,v2;b=v) matched against the test's params (a sheet matches when any of its cells does)
 *   test    exact test name (e.g. Material_PBR_03), `*` wildcards allowed
 *   mutant  restricts the entry to that mutant's render (`*`: every render; a glob like `anim-*`: the renders of the matching mutants); without it the entry covers the real render only
 * RULE entries cover many cells with one root cause: `rule: { feature?: glob, params?: { axis: glob }, cells?: glob }` (globs: `*` wildcards; `feature` against the module id,
 * every `params` value against the test's param of that axis (as text), `cells` against any cell name of a multi-cell asset, e.g. a matrix sheet's probe ids). All given
 * parts must match. `where` / `test` / `featureId` still apply when present; `expect` is documentation ("fail": every matched test must fail).
 * Any failure of a matching result (red marker, missed mutant, render error) is then reported as xfail, and an unexpected pass of a covered test as xpass.
 */
import { matchesWhere, parseWhere } from "../src/permute";
import type { ManifestEntry } from "../src/emit";
import type { Params } from "../src/features/types";

export interface ExpectedRule {
  feature?: string;
  params?: Record<string, string>;
  cells?: string;
}

export interface ExpectedEntry {
  renderer?: string;
  featureId?: string;
  where?: string;
  test?: string;
  mutant?: string;
  rule?: ExpectedRule;
  expect?: string;
  reason: string;
}
type RendererId = "three" | "sample" | "babylon";

export function loadExpected(raw: unknown): { renderer: RendererId | "*"; entry: ExpectedEntry }[] {
  const out: { renderer: RendererId | "*"; entry: ExpectedEntry }[] = [];
  const rid = (key: string): RendererId | "*" => (/babylon/i.test(key) ? "babylon" : /sample/i.test(key) ? "sample" : /three/i.test(key) ? "three" : "*");
  if (Array.isArray(raw)) for (const e of raw as ExpectedEntry[]) out.push({ renderer: rid(e.renderer ?? "*"), entry: e });
  else if (raw && typeof raw === "object")
    for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) for (const e of v as ExpectedEntry[]) out.push({ renderer: rid(k), entry: e });
  return out;
}

const glob = (pat: string) => new RegExp(`^${pat.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);

/** Cell names look like "a=v,b=w" (describeValue text); compare as strings. */
const cellMatches = (cell: string, where: ReturnType<typeof parseWhere>): boolean => {
  const params: Record<string, string> = Object.fromEntries(cell.split(",").map((kv) => kv.split("=")).map(([k, v]) => [k, v]));
  return Object.entries(where).every(([a, vs]) => params[a] !== undefined && vs.map(String).includes(params[a]));
};

/** Whether a rule entry covers this test (every given part must match; see the header). */
export function ruleMatches(rule: ExpectedRule, t: Pick<ManifestEntry, "featureId" | "params" | "cells">): boolean {
  if (rule.feature && !glob(rule.feature).test(t.featureId)) return false;
  for (const [axis, pat] of Object.entries(rule.params ?? {})) {
    const v = (t.params as Params)[axis];
    if (v === undefined || !glob(pat).test(String(v))) return false;
  }
  if (rule.cells && !(t.cells ?? []).some((c) => glob(rule.cells!).test(c))) return false;
  return true;
}

/** The first entry covering this renderer / test / mutant, if any. */
export function findExpected(
  list: ReturnType<typeof loadExpected>, renderer: RendererId, t: ManifestEntry, mutant?: string
): ExpectedEntry | undefined {
  for (const { renderer: r, entry: e } of list) {
    if (r !== "*" && r !== renderer) continue;
    // `mutant`: an exact id, `*` (every render, the real one too), or a glob such as `anim-*` (mutant renders only: a pattern never matches the real render)
    if (e.mutant !== undefined && e.mutant !== "*" && e.mutant.includes("*")) {
      if (mutant === undefined || !glob(e.mutant).test(mutant)) continue;
    } else if ((e.mutant ?? undefined) !== mutant && e.mutant !== "*") continue;
    if (e.featureId && e.featureId !== t.featureId) continue;
    if (e.rule && !ruleMatches(e.rule, t)) continue;
    if (e.test && !glob(e.test).test(t.name)) continue;
    if (e.where) {
      const where = parseWhere([e.where]);
      const hit = t.layout === "sheet" ? (t.cells ?? []).some((c) => cellMatches(c, where)) : matchesWhere(t.params as Params, where);
      if (!hit) continue;
    }
    return e;
  }
  return undefined;
}
