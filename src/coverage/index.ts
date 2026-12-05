/**
 * Spec-coverage matrix (browser-safe). Joins the spec catalogue (spec-2.0.json + hand-written behaviours) with
 * what the feature modules declare in `covers` / `coverWhere`, and derives per item: covering modules, the valid
 * permutations that exercise it, oracle kinds, mutants (render-verifiable vs evaluator-only) and a status.
 */
import { manifestFor } from "../core";
import type { ManifestEntry } from "../emit";
import "../features/index";
import { listFeatures } from "../features/registry";
import type { FeatureModule, Mutant, Params } from "../features/types";
import type { OracleKind } from "../oracle/types";
import { matchesWhere, type Where } from "../permute";
import { BEHAVIOURS, PLANNED_AREAS, PLANNED_NOTE } from "./behaviours";
import { EXT_BEHAVIOURS } from "./ext-behaviours";
import { buildPairs } from "./pairs";
import extCatalogue from "./ext-catalogue.json";
import redEvidence from "./red-evidence.json";
import spec from "./spec-2.0.json";
import { AREAS, SECTIONS, SECTION_LABEL, STATUSES, type Area, type ExtStatus, type PairReport, type Section, type SpecItem, type Status } from "./types";

export * from "./types";
export { BEHAVIOURS } from "./behaviours";
export { EXT_BEHAVIOURS } from "./ext-behaviours";
export { buildPairs, cellMarkerPrefix, cellsOfEntry, mutantsOfCell } from "./pairs";

export const INTERACTIVITY = "KHR_interactivity";
/** Extension record of ext-catalogue.json (derived from the Khronos schemas; see scripts/gen-ext-catalogue.ts). */
export interface ExtensionInfo {
  id: string;
  status: ExtStatus;
  area: string;
  /** Path of the README / Specification.adoc in KhronosGroup/glTF. */
  spec: string;
  statusSource: string;
  attachesTo: string[];
  schemas: string[];
}
export const EXTENSIONS: ExtensionInfo[] = extCatalogue.extensions as ExtensionInfo[];
export const EXT_SOURCE = extCatalogue.source;
const extInfo = new Map(EXTENSIONS.map((e) => [e.id, e]));
/** Ids of KHR_interactivity nodes, with their overload / configuration / socket inventory (spec-derived). */
export const INTERACTIVITY_NODES = extCatalogue.interactivity.nodes;

/** Core, ratified KHR extension, release candidate, or KHR_interactivity (its own section). */
export function sectionOf(it: { extension?: string; extStatus?: ExtStatus }): Section {
  if (!it.extension || it.extension === "core") return "core";
  if (it.extension === INTERACTIVITY) return "interactivity";
  return (it.extStatus ?? extInfo.get(it.extension)?.status) === "rc" ? "rc" : "ratified";
}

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
  /** "core" or the extension name. */
  extension: string;
  section: Section;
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

export interface StatusSummary {
  items: number;
  byStatus: Record<Status, number>;
  testable: number;
  /** covered / testable, in percent (one decimal). */
  coveredPct: number;
  /** covered + weak + partial / testable. */
  touchedPct: number;
}

/** One row of the extension summary table. */
export interface ExtensionSummary extends StatusSummary {
  id: string;
  status: ExtStatus;
  section: Section;
  area: string;
  /** Path of the extension's spec text inside KhronosGroup/glTF. */
  spec: string;
  /** Modules that declare the extension in `extensionsUsed` (their cell tests are the extension's tests). */
  modules: string[];
  /** Cell test names of those modules; the site joins them with the render report for the support matrix. */
  tests: string[];
  /** Sum over its items of covering-module permutations. */
  permutations: number;
  byKind: Record<string, number>;
}

export interface CoverageReport {
  generator: string;
  spec: { repo: string; commit: string; path: string };
  /** Core spec source (the extension catalogue's source is `extSource`). */
  extSource: { repo: string; commit: string; path: string; inputsHash: string };
  /** Over every item (core + extensions). */
  summary: StatusSummary & { byArea: Record<string, Record<Status, number>> };
  bySection: Record<Section, StatusSummary>;
  extensions: ExtensionSummary[];
  /** Core areas (Area), and the areas of each section in display order. */
  areas: Area[];
  areasBySection: Record<Section, string[]>;
  modules: CoverageModule[];
  items: CoverageItem[];
  /** The property x writer matrix: `pair: <probe template> x <writer>` (separate from the per-item numbers above). */
  pairs: PairReport;
}

const emptyCounts = (): Record<Status, number> => Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;

export function catalogue(): SpecItem[] {
  const core = [...(spec.items as SpecItem[]), ...BEHAVIOURS].map((i) => ({ ...i, extension: "core" }));
  const ext = [...(extCatalogue.items as SpecItem[]), ...EXT_BEHAVIOURS].map((i) => ({ ...i, extStatus: i.extStatus ?? extInfo.get(i.extension ?? "")?.status }));
  return [...core, ...ext].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const asWheres = (w: Where | Where[] | "implicit" | undefined): Where[] | "implicit" | undefined => (w === "implicit" || w === undefined ? w : Array.isArray(w) ? w : [w]);

/** Problems with the modules' declarations (unknown ids, bad coverWhere keys / axes / values, empty selections). */
export function coverageProblems(features: FeatureModule[] = listFeatures()): string[] {
  const known = new Set(catalogue().map((i) => i.id));
  const out: string[] = [];
  for (const f of features) {
    for (const id of f.covers ?? []) if (!known.has(id)) out.push(`${f.id}: covers unknown id "${id}"`);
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
    // extensions: a module covering KHR_x/... must put KHR_x in the asset's extensionsUsed; extensionsRequired is a subset of extensionsUsed
    const used = new Set(f.extensionsUsed ?? []);
    for (const ext of new Set((f.covers ?? []).filter((id) => known.has(id) && id.startsWith("KHR_")).map((id) => id.slice(0, id.indexOf("/")))))
      if (!used.has(ext)) out.push(`${f.id}: covers ${ext}/... items but does not list ${ext} in extensionsUsed`);
    for (const ext of f.extensionsRequired ?? []) if (!used.has(ext)) out.push(`${f.id}: extensionsRequired "${ext}" is not in extensionsUsed`);
    for (const ext of used) if (ext.startsWith("KHR_") && !extInfo.has(ext)) out.push(`${f.id}: extensionsUsed lists "${ext}", which is not a ratified / release-candidate KHR extension in ext-catalogue.json`);
  }
  return out;
}

/** Mutants (per feature id) whose rendered wrong output never showed a red X in any engine (red-evidence.json, generated by scripts/red-evidence.ts). */
const NEVER_RED = new Map<string, Set<string>>(Object.entries(redEvidence.neverRed as Record<string, string[]>).map(([f, ids]) => [f, new Set(ids)]));
/** Pairs (`<probe>|<writer>` per matrix feature) whose rendered mutants never showed a red X in any engine (red-evidence.json `neverRedPairs`, generated by scripts/red-evidence.ts). */
export const NEVER_RED_PAIRS: Record<string, string[]> = (redEvidence as { neverRedPairs?: Record<string, string[]> }).neverRedPairs ?? {};
/** Whether coverage counts this rewrite mutant as red-showing: a rewrite / sceneEval mutant, not declared `notRed`, and not listed as never red in a render. */
export const countsAsRed = (featureId: string, m: Mutant): boolean => !m.notRed && !!(m.rewrite || m.rewriteGlb || m.evalOptions) && !NEVER_RED.get(featureId)?.has(m.id);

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
          if (m.notRed) red = false;
          else if (m.rewrite || m.rewriteGlb || m.evalOptions) red = countsAsRed(f.id, m); // red only with rendered evidence (red-evidence.json lists the exceptions)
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
      ...it, extension: it.extension ?? "core", section: sectionOf(it), status: "none", reason: "", covers, permutations: tests.length,
      oracles: [...new Set(covers.flatMap((c) => c.oracles))].sort(),
      mutants: covers.reduce((a, c) => ({ total: a.total + c.mutants.total, renderVerified: a.renderVerified + c.mutants.renderVerified, evaluatorOnly: a.evaluatorOnly + c.mutants.evaluatorOnly, red: a.red + c.mutants.red }), { total: 0, renderVerified: 0, evaluatorOnly: 0, red: 0 })
    });
  }
  const CHILD_KINDS = new Set(["enum", "overload", "config"]);
  const childrenOf = (id: string) => [...items.values()].filter((c) => CHILD_KINDS.has(c.kind) && (c.id.startsWith(`${id}=`) || c.id.startsWith(`${id}#`) || c.id.startsWith(`${id}.config:`))).map((c) => c.id);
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
    if (CHILD_KINDS.has(it.kind) || !kids.length) {
      it.status = own(it);
      it.reason = reasonOf(it, it.status);
    }
  }
  for (const it of items.values()) {
    const kids = childrenOf(it.id);
    if (CHILD_KINDS.has(it.kind) || !kids.length) continue;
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
  const list = [...items.values()];
  const summarize = (its: CoverageItem[]): StatusSummary => {
    const byStatus = emptyCounts();
    for (const it of its) byStatus[it.status]++;
    const testable = its.length - byStatus.na;
    const pct = (n: number) => (testable ? Math.round((n / testable) * 1000) / 10 : 0);
    return { items: its.length, byStatus, testable, coveredPct: pct(byStatus.covered), touchedPct: pct(byStatus.covered + byStatus.weak + byStatus.partial) };
  };
  const byArea: Record<string, Record<Status, number>> = {};
  for (const it of list) (byArea[it.area] ??= emptyCounts())[it.status]++;
  const bySection = Object.fromEntries(SECTIONS.map((sec) => [sec, summarize(list.filter((i) => i.section === sec))])) as Record<Section, StatusSummary>;
  const areasBySection = Object.fromEntries(SECTIONS.map((sec) => {
    const seen = [...new Set(list.filter((i) => i.section === sec).map((i) => i.area))];
    return [sec, sec === "core" ? AREAS.filter((a) => seen.includes(a)) : sec === "interactivity" ? INTERACTIVITY_AREA_ORDER.filter((a) => seen.includes(a)).concat(seen.filter((a) => !INTERACTIVITY_AREA_ORDER.includes(a))) : seen.sort()];
  })) as Record<Section, string[]>;
  const extensions: ExtensionSummary[] = EXTENSIONS.map((e) => {
    const its = list.filter((i) => i.extension === e.id);
    const mods = features.filter((f) => f.extensionsUsed?.includes(e.id));
    const byKind: Record<string, number> = {};
    for (const it of its) byKind[it.kind] = (byKind[it.kind] ?? 0) + 1;
    return {
      id: e.id, status: e.status, section: sectionOf({ extension: e.id, extStatus: e.status }), area: e.area, spec: e.spec, ...summarize(its),
      modules: mods.map((f) => f.id), tests: [...new Set(mods.flatMap((f) => (byFeature.get(f.id) ?? []).map((x) => x.name)))],
      permutations: its.reduce((n, it) => n + it.permutations, 0), byKind
    };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  cached = {
    generator: "gltf-cts coverage",
    spec: (spec as { source: CoverageReport["spec"] }).source,
    extSource: EXT_SOURCE,
    summary: { ...summarize(list), byArea },
    bySection, extensions,
    areas: [...AREAS], areasBySection,
    modules: features.map((f) => ({
      id: f.id, group: f.group, summary: f.summary, oracle: f.oracle, permutations: (byFeature.get(f.id) ?? []).length,
      mutants: f.mutants?.length ?? 0, claims: f.covers?.length ?? 0
    })),
    items: list,
    pairs: buildPairs(entries, countsAsRed, NEVER_RED_PAIRS)
  };
  return cached;
}

/** Display order of the KHR_interactivity sub-areas. */
export const INTERACTIVITY_AREA_ORDER = [
  "Interactivity", "Behaviours: lifecycle & events", "Behaviours: graph & validation", "Behaviours: sockets & configuration", "Behaviours: type system", "Behaviours: numerics", "Behaviours: flow", "Behaviours: variables", "Behaviours: Object Model", "Behaviours: animation",
  "Events", "Flow", "Variables", "Pointers", "Animation", "Debug", "Type conversion", "References",
  "Math: constants", "Math: arithmetic", "Math: comparison", "Math: special", "Math: trigonometry", "Math: hyperbolic", "Math: exponential", "Math: vector", "Math: matrix", "Math: quaternion", "Math: swizzle", "Math: integer", "Math: boolean", "Math: color",
  "Pointers: core", "Pointers: extensions", "Pointers: KHR_interactivity"
];

/**
 * Restrict a report to one extension (or "core") with its own summary. Used by `gltf-cts coverage --extension KHR_x`;
 * the module / extension tables are kept whole.
 */
export function filterReport(r: CoverageReport, extension: string): CoverageReport {
  const items = r.items.filter((i) => i.extension === extension);
  if (!items.length) throw new Error(`no coverage items for extension "${extension}" (use "core" or one of: ${r.extensions.map((e) => e.id).join(", ")})`);
  const byStatus = emptyCounts();
  for (const it of items) byStatus[it.status]++;
  const testable = items.length - byStatus.na;
  const pct = (n: number) => (testable ? Math.round((n / testable) * 1000) / 10 : 0);
  const byArea: Record<string, Record<Status, number>> = {};
  for (const it of items) (byArea[it.area] ??= emptyCounts())[it.status]++;
  const sec = items[0].section;
  return {
    ...r, items, extensions: r.extensions.filter((e) => e.id === extension),
    summary: { items: items.length, byStatus, testable, coveredPct: pct(byStatus.covered), touchedPct: pct(byStatus.covered + byStatus.weak + byStatus.partial), byArea },
    bySection: Object.fromEntries(SECTIONS.map((x) => [x, x === sec ? { items: items.length, byStatus, testable, coveredPct: pct(byStatus.covered), touchedPct: pct(byStatus.covered + byStatus.weak + byStatus.partial) } : { items: 0, byStatus: emptyCounts(), testable: 0, coveredPct: 0, touchedPct: 0 }])) as Record<Section, StatusSummary>,
    areasBySection: { ...r.areasBySection, [sec]: r.areasBySection[sec].filter((a) => items.some((i) => i.area === a)) }
  };
}

const cell = (s: string) => s.replace(/\|/g, "\\|");
/** `gltf-cts coverage --format md`: core, then every extension, grouped by section and area. */
export function coverageMarkdown(r: CoverageReport = buildCoverage()): string {
  const s = r.summary;
  const L: string[] = ["# glTF coverage: core 2.0 and KHR extensions", ""];
  L.push(`Core items from KhronosGroup/glTF \`${r.spec.commit.slice(0, 10)}\` (${r.spec.path}) plus ${BEHAVIOURS.length} hand-listed behaviours; extension items derived from \`${r.extSource.commit.slice(0, 10)}\` (${r.extSource.path}) plus ${EXT_BEHAVIOURS.length} hand-listed extension behaviours. **${s.items}** items, ${s.testable} testable.`, "");
  L.push("| status | items |", "| --- | ---: |", ...STATUSES.map((st) => `| ${st} | ${s.byStatus[st]} |`), "");
  L.push(`Covered: **${s.coveredPct}%** of testable items; covered, weak or partial: ${s.touchedPct}%.`, "");
  L.push(`Matrix pairs proven: **${r.pairs.proven} / ${r.pairs.total}** (\`pair: <probe template> x <writer>\`, a separate dimension; ${r.pairs.weak} weak).`, "");
  L.push("| section | items | testable | covered | % covered | touched % |", "| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const sec of SECTIONS) {
    const x = r.bySection[sec];
    if (x?.items) L.push(`| ${SECTION_LABEL[sec]} | ${x.items} | ${x.testable} | ${x.byStatus.covered} | ${x.coveredPct}% | ${x.touchedPct}% |`);
  }
  L.push("");
  if (r.extensions.length) {
    L.push("| extension | status | items | covered | weak | partial | none | n/a | % covered | modules |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    for (const e of r.extensions) L.push(`| ${e.id} | ${e.status === "rc" ? "release candidate" : "ratified"} | ${e.items} | ${e.byStatus.covered} | ${e.byStatus.weak} | ${e.byStatus.partial} | ${e.byStatus.none + e.byStatus.planned} | ${e.byStatus.na} | ${e.coveredPct}% | ${e.modules.join(", ")} |`);
    L.push("");
  }
  for (const sec of SECTIONS) {
    for (const area of r.areasBySection[sec] ?? []) {
      const its = r.items.filter((i) => i.section === sec && i.area === area);
      if (!its.length) continue;
      L.push(`## ${sec === "core" ? "" : `${SECTION_LABEL[sec]}: `}${area} (${its.length})`, "", "| item | status | modules | perms | oracle | mutants (render / evaluator) | note |", "| --- | --- | --- | ---: | --- | --- | --- |");
      for (const i of its)
        L.push(`| \`${i.id}\` | ${i.status} | ${i.covers.map((c) => c.module).join(", ")} | ${i.permutations || ""} | ${i.oracles.join(", ")} | ${i.mutants.total ? `${i.mutants.total} (${i.mutants.renderVerified} / ${i.mutants.evaluatorOnly})` : ""} | ${cell(i.reason)} |`);
      L.push("");
    }
  }
  return L.join("\n");
}
