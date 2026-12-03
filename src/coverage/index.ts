/**
 * Spec-coverage matrix (browser-safe). Joins the spec catalogue (spec-2.0.json + hand-written behaviours) with
 * what the feature modules declare in `covers` / `coverWhere`, and derives per item: covering modules, the valid
 * permutations that exercise it, oracle kinds, mutants (render-verifiable vs evaluator-only) and a status.
 */
import { manifestFor } from "../core";
import type { ManifestEntry } from "../emit";
import "../features/index";
import { listFeatures } from "../features/registry";
import type { FeatureModule, Params } from "../features/types";
import type { OracleKind } from "../oracle/types";
import { matchesWhere, type Where } from "../permute";
import { BEHAVIOURS, PLANNED_AREAS, PLANNED_NOTE } from "./behaviours";
import spec from "./spec-2.0.json";
import { AREAS, STATUSES, type Area, type SpecItem, type Status } from "./types";

export * from "./types";
export { BEHAVIOURS } from "./behaviours";

/** Oracles that decide pass/fail from the render alone (a wrong viewer shows a red X). */
export const SELF_VERIFYING: OracleKind[] = ["occlude", "reveal", "uvSelect", "subtractive", "mustRefuse"];

export interface MutantStats {
  total: number;
  /** Have a JSON `rewrite`: the render harness renders them as broken assets. */
  renderVerified: number;
  /** Evaluator / CPU-simulator only. */
  evaluatorOnly: number;
  /** Show a red X (rewrite / evaluator proof, or red in the CPU simulation); the rest are only "not green". */
  red: number;
}

export interface ItemCover {
  module: string;
  group: string;
  /** Number of valid permutations that exercise the item. */
  permutations: number;
  /** Their cell test names (Group_NN). */
  tests: string[];
  oracles: OracleKind[];
  mutants: MutantStats;
  /** Every asset contains it but no mutant isolates it. */
  implicit?: boolean;
  /** This module's own verdict for the item. */
  status: "covered" | "weak";
  note?: string;
}

export interface CoverageItem extends SpecItem {
  status: Status;
  /** Why the status is what it is. */
  reason: string;
  covers: ItemCover[];
  /** Distinct valid permutations over all covering modules (their cell names are in `covers[].tests`). */
  permutations: number;
  oracles: OracleKind[];
  mutants: MutantStats;
  /** Enum children (ids), for property items. */
  children?: string[];
}

export interface CoverageModule {
  id: string;
  group: string;
  summary: string;
  oracle: OracleKind;
  permutations: number;
  mutants: number;
  claims: number;
}

export interface CoverageReport {
  generator: string;
  spec: { repo: string; commit: string; path: string };
  summary: {
    items: number;
    byStatus: Record<Status, number>;
    testable: number;
    /** covered / testable, in percent (one decimal). */
    coveredPct: number;
    /** covered + weak + partial / testable. */
    touchedPct: number;
    byArea: Record<string, Record<Status, number>>;
  };
  areas: Area[];
  modules: CoverageModule[];
  items: CoverageItem[];
}

const emptyCounts = (): Record<Status, number> => Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;

export function catalogue(): SpecItem[] {
  const items = (spec.items as SpecItem[]).map((i) => ({ ...i, kind: i.kind }));
  return [...items, ...BEHAVIOURS].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const asWheres = (w: Where | Where[] | "implicit" | undefined): Where[] | "implicit" | undefined => (w === "implicit" || w === undefined ? w : Array.isArray(w) ? w : [w]);

/**
 * TEMPORARY (khr-misc branch, until ext-infra's extension catalogue merges): `covers` ids that start with "KHR_" are not validated
 * against the catalogue and are ignored by the matrix. The owner reconciles at merge.
 */
export const TEMP_SKIP_UNKNOWN_KHR_COVERS = true;
const tempKhr = (id: string): boolean => TEMP_SKIP_UNKNOWN_KHR_COVERS && id.startsWith("KHR_");

/** Problems with the modules' declarations (unknown ids, bad coverWhere keys / axes / values, empty selections). */
export function coverageProblems(features: FeatureModule[] = listFeatures()): string[] {
  const known = new Set(catalogue().map((i) => i.id));
  const out: string[] = [];
  for (const f of features) {
    for (const id of f.covers ?? []) if (!known.has(id) && !tempKhr(id)) out.push(`${f.id}: covers unknown id "${id}"`);
    for (const [id, w] of Object.entries(f.coverWhere ?? {})) {
      if (!(f.covers ?? []).includes(id)) out.push(`${f.id}: coverWhere for "${id}" which is not in covers`);
      for (const one of w === "implicit" ? [] : Array.isArray(w) ? w : [w])
        for (const [axis, values] of Object.entries(one)) {
          const a = f.axes.find((x) => x.name === axis);
          if (!a) out.push(`${f.id}: coverWhere "${id}" uses unknown axis "${axis}"`);
          else for (const v of values) if (!a.values.some((x) => String(x) === v)) out.push(`${f.id}: coverWhere "${id}" uses unknown value ${axis}=${v}`);
        }
    }
    for (const id of Object.keys(f.coverNotes ?? {})) if (!(f.covers ?? []).includes(id)) out.push(`${f.id}: coverNotes for "${id}" which is not in covers`);
  }
  return out;
}

const matches = (p: Params, ws: Where[] | undefined): boolean => !ws || ws.some((w) => matchesWhere(p, w));

function coverOf(f: FeatureModule, id: string, entries: ManifestEntry[]): ItemCover {
  const w = asWheres(f.coverWhere?.[id]);
  const implicit = w === "implicit";
  const mine = entries.filter((e) => implicit || matches(e.params, w as Where[] | undefined));
  const oracles = new Set<OracleKind>();
  for (const e of mine) for (const m of e.markers) oracles.add(m.oracle);
  if (mine.some((e) => e.markers.length === 0)) oracles.add("goldenOnly");
  // distinct mutants that are effective on these permutations
  const seen = new Map<string, boolean>(); // id -> red somewhere
  if (!implicit)
    for (const e of mine)
      for (const em of e.mutants) {
        const m = f.mutants?.find((x) => x.id === em.id);
        if (!m || (m.covers && !m.covers.includes(id))) continue;
        let red = seen.get(em.id) ?? false;
        if (!red) {
          if (m.rewrite || m.rewriteGlb || m.evalOptions) red = true; // proven red by the geometry tests (rewrite / sceneEval)
          else if (f.simulate) red = f.simulate(e.markers, em.viewer).flat().includes("red");
        }
        seen.set(em.id, red);
      }
  const defs = [...seen.keys()].map((k) => f.mutants!.find((x) => x.id === k)!);
  const mutants: MutantStats = {
    total: defs.length,
    renderVerified: defs.filter((m) => m.rewrite || m.rewriteGlb).length,
    evaluatorOnly: defs.filter((m) => !m.rewrite && !m.rewriteGlb).length,
    red: [...seen.values()].filter(Boolean).length
  };
  const selfVerifying = [...oracles].some((o) => SELF_VERIFYING.includes(o));
  const status = !implicit && selfVerifying && mutants.red > 0 ? "covered" : "weak";
  return {
    module: f.id, group: f.group, permutations: mine.length, tests: mine.map((e) => e.name), oracles: [...oracles].sort(), mutants,
    ...(implicit ? { implicit: true } : {}), status, ...(f.coverNotes?.[id] ? { note: f.coverNotes[id] } : {})
  };
}

function whyWeak(c: ItemCover): string {
  if (c.implicit) return `${c.module}: every asset contains it but no mutant isolates it`;
  const o = c.oracles.filter((x) => !SELF_VERIFYING.includes(x));
  if (!c.oracles.some((x) => SELF_VERIFYING.includes(x))) return `${c.module}: only ${o.join("/") || "no"} oracle on these permutations`;
  return `${c.module}: no mutant shows a red X for it (only "not green")`;
}

let cached: CoverageReport | undefined;
/** The whole matrix. Builds every cell's manifest once (a few seconds); memoised. */
export function buildCoverage(): CoverageReport {
  if (cached) return cached;
  const problems = coverageProblems();
  if (problems.length) throw new Error(`invalid coverage declarations:\n${problems.join("\n")}`);
  const features = listFeatures();
  const entries = manifestFor({ layouts: ["cells"] }).filter((e) => e.layout === "cell");
  const byFeature = new Map<string, ManifestEntry[]>();
  for (const e of entries) byFeature.set(e.featureId, [...(byFeature.get(e.featureId) ?? []), e]);
  const claims = new Map<string, FeatureModule[]>();
  for (const f of features) for (const id of f.covers ?? []) claims.set(id, [...(claims.get(id) ?? []), f]);

  const base = catalogue();
  const items = new Map<string, CoverageItem>();
  for (const it of base) {
    const covers = (claims.get(it.id) ?? []).map((f) => coverOf(f, it.id, byFeature.get(f.id) ?? []));
    const tests = [...new Set(covers.flatMap((c) => c.tests))];
    items.set(it.id, {
      ...it, status: "none", reason: "", covers, permutations: tests.length,
      oracles: [...new Set(covers.flatMap((c) => c.oracles))].sort(),
      mutants: covers.reduce((a, c) => ({ total: a.total + c.mutants.total, renderVerified: a.renderVerified + c.mutants.renderVerified, evaluatorOnly: a.evaluatorOnly + c.mutants.evaluatorOnly, red: a.red + c.mutants.red }), { total: 0, renderVerified: 0, evaluatorOnly: 0, red: 0 })
    });
  }
  const childrenOf = (id: string) => [...items.values()].filter((c) => c.kind === "enum" && c.id.startsWith(`${id}=`)).map((c) => c.id);
  const own = (it: CoverageItem): Status => {
    if (it.testable === false) return "na";
    if (it.covers.some((c) => c.status === "covered")) return "covered";
    if (it.covers.length) return "weak";
    return PLANNED_AREAS.includes(it.area) ? "planned" : "none";
  };
  const reasonOf = (it: CoverageItem, s: Status): string => {
    if (s === "na") return it.note ?? "not visually testable";
    if (s === "planned") return PLANNED_NOTE;
    if (s === "none") return "no feature module exercises it";
    const w = it.covers.filter((c) => c.status === "weak");
    return s === "covered" ? `${it.covers.filter((c) => c.status === "covered").map((c) => c.module).join(", ")}: self-verifying oracle and a red-showing mutant` : w.map(whyWeak).join("; ");
  };
  // leaves first, then parents (enum values refine their property)
  for (const it of items.values()) {
    const kids = childrenOf(it.id);
    if (it.kind === "enum" || !kids.length) {
      it.status = own(it);
      it.reason = reasonOf(it, it.status);
    }
  }
  for (const it of items.values()) {
    const kids = childrenOf(it.id);
    if (it.kind === "enum" || !kids.length) continue;
    it.children = kids;
    const ks = kids.map((k) => items.get(k)!.status);
    const o = own(it);
    const missing = ks.filter((s) => s === "none" || s === "planned");
    const touched = ks.some((s) => s === "covered" || s === "weak" || s === "partial");
    if (o === "planned" || o === "na") { it.status = o; it.reason = reasonOf(it, o); continue; }
    const names = (s: Status[]) => kids.filter((k, i) => s.includes(ks[i])).map((k) => k.slice(it.id.length + 1)).join(", ");
    if (o === "none" && touched && !missing.length) {
      it.status = ks.every((s) => s === "covered") ? "covered" : "weak";
      it.reason = ks.every((s) => s === "covered") ? "all values covered" : `all values touched, but weak for: ${names(["weak", "partial"])}`;
    } else if (o === "none") {
      it.status = touched ? "partial" : "none";
      it.reason = touched ? `no module claims the property itself; values touched: ${names(["covered", "weak", "partial"])}; missing: ${names(["none", "planned"])}` : reasonOf(it, "none");
    } else if (missing.length) {
      it.status = "partial";
      it.reason = `values not covered: ${names(["none", "planned"])}`;
    } else if (o === "covered" && ks.some((s) => s === "weak" || s === "partial")) {
      it.status = "weak";
      it.reason = `all values touched, but weak for: ${names(["weak", "partial"])}`;
    } else {
      it.status = o;
      it.reason = reasonOf(it, o);
    }
  }
  // Behaviours/other items whose own status is covered but which are marked with a note (e.g. implementation-defined) keep it.
  const list = [...items.values()];
  const byStatus = emptyCounts();
  const byArea: Record<string, Record<Status, number>> = Object.fromEntries(AREAS.map((a) => [a, emptyCounts()]));
  for (const it of list) {
    byStatus[it.status]++;
    byArea[it.area][it.status]++;
  }
  const testable = list.length - byStatus.na;
  const pct = (n: number) => Math.round((n / testable) * 1000) / 10;
  cached = {
    generator: "gltf-cts coverage",
    spec: (spec as { source: CoverageReport["spec"] }).source,
    summary: { items: list.length, byStatus, testable, coveredPct: pct(byStatus.covered), touchedPct: pct(byStatus.covered + byStatus.weak + byStatus.partial), byArea },
    areas: [...AREAS],
    modules: features.map((f) => ({
      id: f.id, group: f.group, summary: f.summary, oracle: f.oracle, permutations: (byFeature.get(f.id) ?? []).length,
      mutants: f.mutants?.length ?? 0, claims: f.covers?.length ?? 0
    })),
    items: list
  };
  return cached;
}

const cell = (s: string) => s.replace(/\|/g, "\\|");
/** `gltf-cts coverage --format md`. */
export function coverageMarkdown(r: CoverageReport = buildCoverage()): string {
  const s = r.summary;
  const L: string[] = ["# glTF 2.0 core coverage", ""];
  L.push(`Spec items from KhronosGroup/glTF \`${r.spec.commit.slice(0, 10)}\` (${r.spec.path}) plus ${BEHAVIOURS.length} hand-listed behaviours: **${s.items}** items, ${s.testable} testable.`, "");
  L.push("| status | items |", "| --- | ---: |", ...STATUSES.map((st) => `| ${st} | ${s.byStatus[st]} |`), "");
  L.push(`Covered: **${s.coveredPct}%** of testable items; covered, weak or partial: ${s.touchedPct}%.`, "");
  for (const area of r.areas) {
    const its = r.items.filter((i) => i.area === area);
    L.push(`## ${area} (${its.length})`, "", "| item | status | modules | perms | oracle | mutants (render / evaluator) | note |", "| --- | --- | --- | ---: | --- | --- | --- |");
    for (const i of its)
      L.push(`| \`${i.id}\` | ${i.status} | ${i.covers.map((c) => c.module).join(", ")} | ${i.permutations || ""} | ${i.oracles.join(", ")} | ${i.mutants.total ? `${i.mutants.total} (${i.mutants.renderVerified} / ${i.mutants.evaluatorOnly})` : ""} | ${cell(i.reason)} |`);
    L.push("");
  }
  return L.join("\n");
}
