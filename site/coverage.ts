/**
 * Coverage page: core glTF 2.0 + every ratified / release-candidate KHR extension + KHR_interactivity in depth,
 * joined with the CI render report when it exists.
 */
import { PAIR_STATUS_LABEL, SECTIONS, SECTION_LABEL, STATUSES, STATUS_LABEL, pairKey, type PairFamily, type PairStatus, type Section, type Status } from "../src/coverage/types";
import type { CoverageItem, CoverageReport, ExtensionSummary } from "../src/coverage";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const link = (text: string, href: string, title?: string) => el("a", { textContent: text, href, ...(title ? { title } : {}) });

const GLYPH: Record<Status, string> = { covered: "✓", weak: "~", partial: "½", planned: "…", none: "✗", na: "–" };
const LETTER: Record<Status, string> = { covered: "C", weak: "W", partial: "P", planned: "L", none: "N", na: "–" };
const chip = (s: Status) => el("span", { className: `chip s-${s}`, textContent: `${GLYPH[s]} ${STATUS_LABEL[s]}` });
const statusChip = (s: "ratified" | "rc") => el("span", { className: `chip st-${s}`, textContent: s === "rc" ? "RC" : "ratified", title: s === "rc" ? "Release Candidate" : "Ratified by the Khronos Group" });

/** Subset of the render harness report.json the page needs. */
interface RenderReport {
  summary: Record<string, { info: string }>;
  results: { renderer: string; test: string; mutant?: string; status: string; layout?: string }[];
}
const RENDERER_NAMES: Record<string, string> = { three: "three.js", sample: "Khronos", babylon: "Babylon.js" };
const rname = (r: string) => RENDERER_NAMES[r] ?? r;

/** `render/matrix-pairs.json` (harness/matrixPairs.ts): pass / fail counts of the real cells of a pair per engine, `<feature>|<probe>|<writer>` -> renderer -> counts; covers every sheet, hosted or not. */
interface MatrixPairsReport { renderers: string[]; pairs: Record<string, Record<string, { pass: number; fail: number }>> }
let matrixPairs: MatrixPairsReport | undefined;

let report: CoverageReport;
let render: RenderReport | undefined;
/** renderer -> test name -> status of the real (non-mutant) cell render */
const real = new Map<string, Map<string, string>>();

interface Filter { area: string; status: string; ext: string; gaps: boolean; q: string; view: "table" | "heat" }
const filter: Filter = { area: "", status: "", ext: "", gaps: false, q: "", view: "table" };

const GH = () => `${report.extSource.repo}/blob/${report.extSource.commit}`;
const coreSpec = "https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html";
const lineOfCite = (schema: string): string => {
  const m = /l\.(\d+)/.exec(schema);
  return m ? `#L${m[1]}` : "";
};
const extRec = (id: string): ExtensionSummary | undefined => report.extensions.find((e) => e.id === id);

const specUrl = (i: CoverageItem): string => {
  if (i.extension !== "core") {
    const e = extRec(i.extension);
    const adocOM = /ObjectModel\.adoc/.test(i.schema);
    if (adocOM) return `${GH()}/specification/2.0/ObjectModel.adoc${lineOfCite(i.schema)}`;
    return e ? `${GH()}/${e.spec}${i.schema.startsWith("spec:") ? lineOfCite(i.schema) : ""}` : GH();
  }
  const base = i.schema.replace(".schema.json", "");
  if (i.kind === "behaviour" || !i.schema.endsWith(".schema.json")) return coreSpec;
  const prop = i.id.split("=")[0].slice(base.length + 1).toLowerCase();
  return `${coreSpec}#reference-${base.replace(/\./g, "-").toLowerCase()}${prop && !prop.includes(".") ? `-${prop}` : ""}`;
};
const schemaUrl = (i: CoverageItem): string | undefined => {
  if (!i.schema.endsWith(".schema.json")) return undefined;
  return i.extension === "core" ? `https://github.com/KhronosGroup/glTF/blob/${report.spec.commit}/${report.spec.path}/${i.schema}` : `${GH()}/${report.extSource.path}/${i.extension}/schema/${i.schema}`;
};

/** Display order inside a group: schema properties before behaviours; interactivity nodes in specification order. */
const specLine = (schema: string): number => Number(/l\.(\d+)/.exec(schema)?.[1] ?? 0);
let nodeLine = new Map<string, number>();
const order = (a: CoverageItem, b: CoverageItem): number => {
  const ra = a.kind === "behaviour" ? 1 : 0, rb = b.kind === "behaviour" ? 1 : 0;
  if (ra !== rb) return ra - rb;
  const la = nodeLine.get(String(a.meta?.op ?? "")) ?? 0, lb = nodeLine.get(String(b.meta?.op ?? "")) ?? 0;
  if (la !== lb) return la - lb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

const modulesOf = (i: CoverageItem) => i.covers.map((c) => c.module);
const isGap = (i: CoverageItem) => i.status !== "covered" && i.status !== "na";
const visible = (i: CoverageItem): boolean => {
  if (filter.area && i.area !== filter.area) return false;
  if (filter.ext && i.extension !== filter.ext) return false;
  if (filter.status && i.status !== filter.status) return false;
  if (filter.gaps && !isGap(i)) return false;
  const q = filter.q.trim().toLowerCase();
  if (q && !`${i.id} ${i.title} ${i.reason} ${modulesOf(i).join(" ")}`.toLowerCase().includes(q)) return false;
  return true;
};
const filtering = () => Boolean(filter.area || filter.status || filter.ext || filter.gaps || filter.q);

const countsOf = (items: CoverageItem[]): Record<Status, number> => {
  const c = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const i of items) c[i.status]++;
  return c;
};
const pctOf = (c: Record<Status, number>): number => {
  const t = STATUSES.reduce((n, s) => n + c[s], 0) - c.na;
  return t ? Math.round((c.covered / t) * 1000) / 10 : 0;
};
const miniChips = (c: Record<Status, number>) => {
  const mini = el("span", { className: "mini" });
  for (const st of STATUSES) if (c[st]) mini.append(el("span", { className: `chip s-${st}`, textContent: `${GLYPH[st]} ${c[st]}`, title: `${STATUS_LABEL[st]}: ${c[st]}` }));
  return mini;
};
const stackBar = (c: Record<Status, number>, label: string): HTMLElement => {
  const bar = el("div", { className: "bar", role: "img" });
  bar.setAttribute("aria-label", `${label}: ${STATUSES.map((st) => `${c[st]} ${STATUS_LABEL[st]}`).join(", ")}`);
  for (const st of STATUSES) if (c[st]) {
    const seg = el("span", { title: `${STATUS_LABEL[st]}: ${c[st]}` });
    seg.style.flex = String(c[st]);
    seg.style.background = `var(--c-${st})`;
    bar.append(seg);
  }
  return bar;
};

// ---------------------------------------------------------------- render joins
type Support = "supported" | "partial" | "unsupported" | "no tests" | "no render data";
const SUPPORT_LABEL: Record<Support, string> = { supported: "supported", partial: "partial", unsupported: "not supported", "no tests": "no tests", "no render data": "not rendered" };
const renderers = (): string[] => (render ? Object.keys(render.summary) : []);

/** Verdict of one renderer on the tests of modules that declare the extension in `extensionsUsed`. */
function supportOf(e: ExtensionSummary, r: string): { s: Support; pass: number; total: number } {
  if (!e.tests.length) return { s: "no tests", pass: 0, total: 0 };
  const m = real.get(r);
  let pass = 0, total = 0;
  if (m) for (const t of e.tests) {
    const st = m.get(t);
    if (!st || st === "info") continue;
    total++;
    if (st === "pass" || st === "xpass") pass++;
  }
  if (!total) return { s: "no render data", pass, total };
  return { s: pass === total ? "supported" : pass === 0 ? "unsupported" : "partial", pass, total };
}
const supportChip = (e: ExtensionSummary, r: string): HTMLElement => {
  const v = supportOf(e, r);
  return el("span", { className: `chip sup-${v.s.replace(" ", "-")}`, textContent: v.total ? `${SUPPORT_LABEL[v.s]} ${v.pass}/${v.total}` : SUPPORT_LABEL[v.s], title: `${rname(r)} on ${e.id}: ${v.total ? `${v.pass} of ${v.total} test renders pass` : SUPPORT_LABEL[v.s]}` });
};

function renderCell(i: CoverageItem, r: string): HTMLElement {
  const td = el("td", { className: "rend" });
  const m = real.get(r);
  const tests = new Set(i.covers.flatMap((c) => c.tests));
  let pass = 0, total = 0, xfail = 0, info = 0, bad = 0;
  if (m) for (const t of tests) {
    const s = m.get(t);
    if (!s) continue;
    if (s === "info") info++;
    else {
      total++;
      if (s === "pass" || s === "xpass") pass++;
      else if (s === "xfail") xfail++;
      else bad++;
    }
  }
  if (!total) {
    td.append(el("span", { className: "na-cell", textContent: info ? `– golden only (${info})` : "–", title: info ? "only golden screenshots, no pass/fail" : "no render result" }));
    return td;
  }
  const good = bad === 0 && xfail === 0;
  td.append(el("span", { className: good ? "ok-cell" : "bad-cell", textContent: `${good ? "✓" : "✗"} ${pass}/${total}` }));
  const notes = [xfail ? `${xfail} known gap${xfail > 1 ? "s" : ""} (xfail)` : "", bad ? `${bad} failing` : "", info ? `${info} golden only` : ""].filter(Boolean);
  if (notes.length) td.append(el("div", { className: "why", textContent: notes.join(", ") }));
  return td;
}

function mutantText(i: CoverageItem): string {
  const m = i.mutants;
  if (!m.total) return i.covers.some((c) => c.implicit) ? "none isolate it" : "–";
  return `${m.total} (${m.renderVerified} render-verified, ${m.evaluatorOnly} evaluator-only)`;
}

function itemRow(i: CoverageItem, rs: string[]): HTMLTableRowElement {
  const child = i.kind === "enum" || i.kind === "overload" || i.kind === "config";
  const tr = el("tr", { className: child ? "enum" : "" });
  tr.id = `item-${i.id}`;
  const label = i.extension === "core" ? i.id : i.id.slice(i.extension.length + 1);
  const name = el("td", {}, el("code", { textContent: label }), " ", el("span", { className: "muted", textContent: i.kind === "pointer" ? i.title.replace(/^\S+ /, "") : i.title }));
  const spec = el("div", { className: "why" }, link("spec", specUrl(i)));
  const sch = schemaUrl(i);
  if (sch) spec.append(" · ", link("schema", sch));
  if (i.required) spec.append(" · required");
  if (i.default !== undefined) spec.append(` · default ${JSON.stringify(i.default)}`);
  if (i.kind !== "property" && i.kind !== "enum") spec.append(` · ${i.kind}`);
  name.append(spec);
  const why = i.status === "covered" ? "" : i.reason;
  const notes = i.covers.map((c) => c.note).filter(Boolean).join("; ");
  if (why || notes) name.append(el("div", { className: "why", textContent: [why, notes].filter(Boolean).join(" | ") }));
  tr.append(name, el("td", {}, chip(i.status)));
  const mods = el("td", { className: "mods" });
  for (const c of i.covers) {
    mods.append(link(c.group, `index.html#${c.group}`, `${c.module}: group table`), link("↗", `generate.html?feature=${encodeURIComponent(c.module)}`, `generate ${c.module} on demand`));
  }
  if (!i.covers.length) mods.append("–");
  tr.append(mods, el("td", { className: "num", textContent: i.permutations ? String(i.permutations) : "–" }), el("td", { textContent: i.oracles.join(", ") || "–" }), el("td", { textContent: mutantText(i) }));
  for (const r of rs) tr.append(renderCell(i, r));
  return tr;
}

function itemTable(rows: CoverageItem[]): HTMLElement {
  const rs = renderers();
  const head = ["Spec item", "Status", "Covering modules", "Perms", "Oracle", "Mutants", ...rs.map(rname)];
  const table = el("table", { className: "cov" }, el("thead", {}, ...head.map((h) => el("th", { textContent: h }))));
  table.append(el("tbody", {}, ...rows.map((i) => itemRow(i, rs))));
  return table;
}

// ---------------------------------------------------------------- top summary
function summaryView(): HTMLElement {
  const s = report.summary;
  const box = el("section", {});
  box.append(el("div", { className: "kpi" }, el("b", { textContent: `${s.coveredPct}%` }), ` of ${s.testable} testable items (core + ${report.extensions.length} KHR extensions) are covered (self-verifying oracle + red-showing mutant); ${s.touchedPct}% are at least touched. ${s.items} items in total, ${s.byStatus.na} not visually testable.`));
  const pr = report.pairs;
  box.append(el("div", { className: "kpi", id: "pairs-kpi" }, "Matrix pairs proven: ", el("b", { textContent: `${pr.proven} / ${pr.total}` }),
    ` (property x writer: a probe template written by a writer, with a mutant that shows a red X in its own cell; ${pr.weak} weak, separate from the item percentage above). `, link("grid per family", "#matrix-pairs")));
  const cards = el("div", { className: "cards" });
  for (const sec of SECTIONS) {
    const x = report.bySection[sec];
    const exts = report.extensions.filter((e) => e.section === sec);
    const c = el("a", { className: "card", href: `#sec-${sec}` },
      el("div", { className: "muted", textContent: SECTION_LABEL[sec] }),
      el("div", { className: "big", textContent: `${x.coveredPct}%` }),
      el("div", { className: "muted", textContent: `${x.items} items, ${x.testable} testable${sec === "core" ? "" : `, ${exts.length} extension${exts.length === 1 ? "" : "s"}`}` }),
      stackBar(x.byStatus, SECTION_LABEL[sec]));
    cards.append(c);
  }
  box.append(cards);
  const legend = el("div", { className: "legend" });
  for (const st of STATUSES) {
    const b = el("button", { type: "button", title: `show only ${STATUS_LABEL[st]}` }, chip(st), ` ${s.byStatus[st]}`);
    b.setAttribute("aria-pressed", String(filter.status === st));
    b.onclick = () => { filter.status = filter.status === st ? "" : st; sync(); draw(); };
    legend.append(b);
  }
  box.append(legend);
  return box;
}

// ---------------------------------------------------------------- property x writer grid
const PAIR_GLYPH: Record<PairStatus, string> = { covered: "✓", weak: "~", na: "–" };

/** Engines that fail the real cell of a pair, from the CI render (`2/5 three.js`: 2 of the pair's 5 cells fail). */
function failingEngines(family: string, probe: string, writer: string): string[] {
  const per = matrixPairs?.pairs[`${family}|${pairKey(probe, writer)}`];
  return Object.entries(per ?? {}).filter(([, c]) => c.fail > 0).map(([r, c]) => `${rname(r)} ${c.fail}/${c.pass + c.fail}`);
}

function familyGrid(f: PairFamily): HTMLElement {
  const d = el("details", { className: "area", id: `pairs-${f.id}` });
  d.append(el("summary", {}, f.id, " ", el("span", { className: "muted", textContent: `(${f.rows.length} probes x ${f.writers.length} writers, ${f.counts.covered} proven, ${f.counts.weak} weak, ${f.counts.na} n/a)` })));
  const table = el("table", { className: "cov pairs" });
  const head = el("tr", {}, el("th", { textContent: "property (probe template)" }));
  for (const w of f.writers) head.append(el("th", { textContent: w }));
  table.append(el("thead", {}, head));
  const body = el("tbody");
  for (const r of f.rows) {
    const tr = el("tr", {}, el("td", {}, el("code", { textContent: r.probe, title: r.label })));
    for (const w of f.writers) {
      const c = r.cells[w];
      const fails = failingEngines(f.id, r.probe, w);
      const td = el("td", { className: "pair" }, el("span", { className: `chip s-${c.status === "covered" ? "covered" : c.status === "weak" ? "weak" : "na"}`, textContent: `${PAIR_GLYPH[c.status]} ${PAIR_STATUS_LABEL[c.status]}`, title: `${r.probe} x ${w}: ${c.reason}${c.mutants.total ? `; ${c.mutants.red} of ${c.mutants.total} mutants show red` : ""}${c.tests.length ? `; tests ${c.tests.join(", ")}` : ""}` }));
      td.dataset.status = c.status;
      if (fails.length) td.append(el("div", { className: "why bad-cell", textContent: `fails: ${fails.join(", ")}`, title: "engines whose real cell for this pair fails in the CI render (counts: failing cells of the pair's trigger / value variants)" }));
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
  d.append(table);
  return d;
}

function pairGrid(): HTMLElement {
  const pr = report.pairs;
  const sec = el("details", { className: "section", id: "matrix-pairs", open: Boolean(location.hash.startsWith("#pairs-") || location.hash === "#matrix-pairs") });
  sec.append(el("summary", {}, el("h2", {}, "Property x writer matrix ", el("span", { className: "muted", textContent: `${pr.proven} / ${pr.total} pairs proven` }))));
  sec.append(el("p", { className: "muted pad", textContent: `Rows are the Object Model templates of a family, columns the writers (static asset, KHR_animation_pointer interpolations, KHR_interactivity writers). proven = a writer mutant changes the cell and shows a red X (same rule as the item coverage, never claimed without render evidence); weak = built, but no mutant is known to show red; n/a = the writer cannot drive the property.${matrixPairs ? ` Engine failures are the real cells of the CI render (${matrixPairs.renderers.map(rname).join(", ")}), hosted or not.` : " No matrix-pairs.json next to this page, so no engine failures."}` }));
  for (const f of pr.families) sec.append(familyGrid(f));
  return sec;
}

// ---------------------------------------------------------------- extension summary table and support matrix
function extensionTable(): HTMLElement {
  const rs = renderers();
  const d = el("details", { className: "area", open: true, id: "ext-table" });
  d.append(el("summary", {}, "Extension summary ", el("span", { className: "muted", textContent: `(${report.extensions.length})` })));
  const head = ["Extension", "Status", "Items", "% covered", "Status mix", "Renderers supporting it", "Spec"];
  const table = el("table", { className: "cov ext" }, el("thead", {}, ...head.map((h) => el("th", { textContent: h }))));
  const body = el("tbody", {});
  for (const e of report.extensions) {
    const sel = filter.ext === e.id;
    const tr = el("tr", { className: sel ? "sel" : "" });
    const nameBtn = el("button", { type: "button", className: "linkish", textContent: e.id, title: `filter to ${e.id}` });
    nameBtn.onclick = () => { filter.ext = sel ? "" : e.id; sync(); draw(); document.getElementById(`ext-${e.id}`)?.scrollIntoView({ block: "start" }); };
    const counts = Object.fromEntries(STATUSES.map((st) => [st, e.byStatus[st]])) as Record<Status, number>;
    const supports = el("td", {});
    if (!rs.length) supports.append(el("span", { className: "muted", textContent: render ? "–" : "no render report" }));
    else {
      const ok = rs.filter((r) => ["supported", "partial"].includes(supportOf(e, r).s));
      if (!e.tests.length) supports.append(el("span", { className: "muted", textContent: "no tests" }));
      else if (!ok.length) supports.append(el("span", { className: "muted", textContent: "none yet" }));
      for (const r of ok) supports.append(supportChip(e, r), " ");
    }
    tr.append(
      el("td", {}, nameBtn, e.id === "KHR_interactivity" ? el("span", { className: "muted", textContent: " (own section)" }) : ""),
      el("td", {}, statusChip(e.status)),
      el("td", { className: "num", textContent: `${e.items}${e.byKind.behaviour ? ` (${e.byKind.behaviour} behaviours)` : ""}` }),
      el("td", { className: "num", textContent: `${e.coveredPct}%` }),
      el("td", { className: "mixcell" }, stackBar(counts, e.id)),
      supports,
      el("td", {}, link("spec", `${GH()}/${e.spec}`))
    );
    body.append(tr);
  }
  table.append(body);
  d.append(table);
  return d;
}

function supportMatrix(): HTMLElement {
  const rs = renderers();
  const d = el("details", { className: "area", open: true, id: "ext-matrix" });
  d.append(el("summary", {}, "Extension support matrix ", el("span", { className: "muted", textContent: "(renderer x extension, from the render report)" })));
  d.append(el("p", { className: "muted pad", textContent: "A cell judges the real (non-mutant) cell renders of the tests whose module lists the extension in extensionsUsed: supported = all pass, partial = some pass, not supported = none pass. \"no tests\" means the suite has no test for the extension yet." }));
  const head = ["Extension", "Status", "Tests", ...(rs.length ? rs.map(rname) : ["Renderers"])];
  const table = el("table", { className: "cov matrix" }, el("thead", {}, ...head.map((h) => el("th", { textContent: h }))));
  const body = el("tbody", {});
  for (const e of report.extensions) {
    const tr = el("tr", {}, el("td", {}, el("code", { textContent: e.id })), el("td", {}, statusChip(e.status)), el("td", { className: "num", textContent: e.tests.length ? String(e.tests.length) : "–" }));
    if (!rs.length) tr.append(el("td", { className: "muted", textContent: e.tests.length ? "no render report next to this page" : "no tests" }));
    for (const r of rs) tr.append(el("td", {}, supportChip(e, r)));
    body.append(tr);
  }
  table.append(body);
  d.append(table);
  return d;
}

// ---------------------------------------------------------------- toolbar
function toolbar(): HTMLElement {
  const bar = el("div", { className: "toolbar" });
  const areas = [...new Set(SECTIONS.flatMap((sec) => report.areasBySection[sec]))];
  const area = el("select", { id: "f-area", ariaLabel: "area" });
  area.add(new Option("all areas", ""));
  for (const a of areas) area.add(new Option(a, a));
  area.value = filter.area;
  area.onchange = () => { filter.area = area.value; sync(); draw(); };
  const ext = el("select", { id: "f-ext", ariaLabel: "extension" });
  ext.add(new Option("all (core + extensions)", ""));
  ext.add(new Option("core glTF 2.0", "core"));
  for (const e of report.extensions) ext.add(new Option(`${e.id}${e.status === "rc" ? " (RC)" : ""}`, e.id));
  ext.value = filter.ext;
  ext.onchange = () => { filter.ext = ext.value; sync(); draw(); };
  const status = el("select", { id: "f-status", ariaLabel: "status" });
  status.add(new Option("all statuses", ""));
  for (const st of STATUSES) status.add(new Option(STATUS_LABEL[st], st));
  status.value = filter.status;
  status.onchange = () => { filter.status = status.value; sync(); draw(); };
  const gaps = el("input", { type: "checkbox", id: "f-gaps", checked: filter.gaps });
  gaps.onchange = () => { filter.gaps = gaps.checked; sync(); draw(); };
  const q = el("input", { type: "search", id: "f-q", value: filter.q, placeholder: "search id, title, module", ariaLabel: "search" });
  q.oninput = () => { filter.q = q.value; sync(); draw(); };
  const seg = el("span", { className: "seg" });
  for (const [v, label] of [["table", "Table"], ["heat", "Heatmap"]] as const) {
    const b = el("button", { type: "button", textContent: label });
    b.setAttribute("aria-pressed", String(filter.view === v));
    b.onclick = () => { filter.view = v; sync(); draw(); };
    seg.append(b);
  }
  bar.append(seg, ext, area, status, el("label", {}, gaps, " gaps only"), q);
  return bar;
}

// ---------------------------------------------------------------- sections (table view)
/** Items of a section grouped for display: core and interactivity by area, extension sections by extension. */
function groupsOf(sec: Section, items: CoverageItem[]): { key: string; label: HTMLElement | string; all: CoverageItem[]; rows: CoverageItem[]; ext?: ExtensionSummary }[] {
  const all = report.items.filter((i) => i.section === sec);
  if (sec === "core" || sec === "interactivity") {
    return report.areasBySection[sec].map((a) => ({ key: a, label: a, all: all.filter((i) => i.area === a), rows: items.filter((i) => i.section === sec && i.area === a).sort(order) }));
  }
  return report.extensions.filter((e) => e.section === sec).map((e) => ({
    key: e.id,
    label: el("span", {}, e.id, " ", statusChip(e.status), " ", el("span", { className: "muted", textContent: e.area })),
    all: all.filter((i) => i.extension === e.id), rows: items.filter((i) => i.extension === e.id).sort(order), ext: e
  }));
}

const SECTION_BLURB: Record<Section, string> = {
  core: "Every property and enum value of the glTF 2.0 JSON schemas plus a hand-kept list of normative behaviours.",
  ratified: "Extensions ratified by the Khronos Group (registry list), without KHR_interactivity. Items are schema properties, enum values and normative behaviours cited to the extension README.",
  rc: "Extensions at Release Candidate status: spec text is stable but not yet ratified.",
  interactivity: "Every node type with its configurations and type overloads, the normative behaviours of the specification, and every Object Model pointer template a graph can address (core and extensions)."
};

function sectionBlock(sec: Section, items: CoverageItem[]): HTMLElement {
  const total = report.bySection[sec];
  const groups = groupsOf(sec, items).filter((g) => g.all.length);
  const wrap = el("details", { className: `section sec-${sec}`, open: true, id: `sec-${sec}` });
  wrap.append(el("summary", {}, el("h2", {}, SECTION_LABEL[sec], " ", el("span", { className: "muted", textContent: `${total.coveredPct}% covered, ${total.items} items` })), miniChips(total.byStatus)));
  wrap.append(el("p", { className: "muted pad", textContent: SECTION_BLURB[sec] }));
  if (sec === "interactivity") wrap.append(overloadHeat());
  for (const g of groups) {
    if (!g.rows.length) continue;
    const c = countsOf(g.all);
    const d = el("details", { className: "area", open: filtering() || (sec === "core" && g.key === report.areas[0]), id: g.ext ? `ext-${g.key}` : undefined });
    const sum = el("summary", {}, g.label, " ", el("span", { className: "muted", textContent: `(${g.rows.length}${g.rows.length !== g.all.length ? ` of ${g.all.length}` : ""}, ${pctOf(c)}% covered)` }), miniChips(c));
    if (g.ext) sum.append(link("spec", `${GH()}/${g.ext.spec}`));
    d.append(sum, itemTable(g.rows));
    wrap.append(d);
  }
  if (!wrap.querySelector("details.area")) wrap.append(el("p", { className: "muted pad", textContent: "No items match the filters." }));
  return wrap;
}

function tableView(items: CoverageItem[]): HTMLElement {
  const wrap = el("div", {});
  for (const sec of SECTIONS) wrap.append(sectionBlock(sec, items));
  return wrap;
}

// ---------------------------------------------------------------- overload heat map (KHR_interactivity)
const OVERLOAD_COLS = ["float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "int", "bool", "ref"];
function overloadHeat(): HTMLElement {
  const d = el("details", { className: "area", open: true, id: "overload-heat" });
  const nodes = report.items.filter((i) => i.section === "interactivity" && i.kind === "node" && (i.children ?? []).some((c) => c.includes("#")));
  const byId = new Map(report.items.map((i) => [i.id, i]));
  const ovs = nodes.flatMap((n) => (n.children ?? []).filter((c) => c.includes("#")).map((c) => byId.get(c)!));
  d.append(el("summary", {}, "Type overload heat map ", el("span", { className: "muted", textContent: `(${nodes.length} polymorphic nodes, ${ovs.length} overloads, ${pctOf(countsOf(ovs))}% covered)` }), miniChips(countsOf(ovs))));
  d.append(el("p", { className: "muted pad", textContent: "One square per node x type overload (math nodes are polymorphic over bool / int / float / float2-4 / float2x2-4x4). Blank = the spec defines no such overload. Click a square for details." }));
  const grid = el("div", { className: "ovl-grid" });
  grid.append(el("div", { className: "h", textContent: "Node" }), ...OVERLOAD_COLS.map((t) => el("div", { className: "h", textContent: t })));
  const detail = el("div", { className: "detail", hidden: true });
  const show = (i: CoverageItem) => {
    detail.hidden = false;
    detail.replaceChildren(chip(i.status), " ", el("code", { textContent: i.id.slice(i.extension.length + 1) }), ` ${i.title}`, el("div", { className: "why", textContent: i.status === "covered" ? `covered by ${modulesOf(i).join(", ")}` : i.reason }));
  };
  let lastArea = "";
  const areaRank = new Map(report.areasBySection.interactivity.map((a, k) => [a, k]));
  nodes.sort((a, b) => (areaRank.get(a.area) ?? 99) - (areaRank.get(b.area) ?? 99) || (nodeLine.get(String(a.meta?.op)) ?? 0) - (nodeLine.get(String(b.meta?.op)) ?? 0));
  for (const n of nodes.filter((x) => visibleNodeOverloads(x, byId))) {
    if (n.area !== lastArea) { lastArea = n.area; grid.append(el("div", { className: "grp", textContent: n.area })); }
    grid.append(el("div", { className: "rowh" }, el("code", { textContent: n.id.slice(n.extension.length + 6) })));
    for (const t of OVERLOAD_COLS) {
      const o = byId.get(`${n.id}#${t}`);
      if (!o) { grid.append(el("div", { className: "none" })); continue; }
      const b = el("button", { type: "button", className: `sq s-${o.status}`, textContent: LETTER[o.status], title: `${o.id.slice(o.extension.length + 1)}: ${STATUS_LABEL[o.status]}` });
      b.setAttribute("aria-label", `${n.id.slice(o.extension.length + 6)} on ${t}, ${STATUS_LABEL[o.status]}`);
      b.onclick = () => show(o);
      grid.append(el("div", { className: "cellsq" }, b));
    }
  }
  d.append(grid, detail);
  return d;
}
const visibleNodeOverloads = (n: CoverageItem, byId: Map<string, CoverageItem>): boolean => {
  if (filter.ext && filter.ext !== n.extension) return false;
  return (n.children ?? []).filter((c) => c.includes("#")).some((c) => visible(byId.get(c)!)) || (!filtering());
};

// ---------------------------------------------------------------- heat view
function heatView(items: CoverageItem[]): HTMLElement {
  const wrap = el("div", {});
  const shown = new Set(items.map((i) => i.id));
  const detail = el("div", { className: "detail", hidden: true });
  detail.setAttribute("aria-live", "polite");
  const show = (i: CoverageItem) => {
    detail.hidden = false;
    detail.replaceChildren(chip(i.status), " ", el("code", { textContent: i.id }), ` ${i.title}`, el("div", { className: "why", textContent: i.status === "covered" ? `covered by ${modulesOf(i).join(", ")}; ${mutantText(i)}` : i.reason }), el("div", {}, link("show in table", `#item-${i.id}`), " · ", link("spec", specUrl(i))));
    detail.querySelector<HTMLAnchorElement>("a")!.onclick = (e) => { e.preventDefault(); filter.view = "table"; filter.q = i.id; filter.area = ""; filter.ext = ""; filter.status = ""; filter.gaps = false; sync(); draw(); };
  };
  for (const sec of SECTIONS) {
    const groups = groupsOf(sec, items).filter((g) => g.all.length);
    wrap.append(el("h2", { id: `sec-${sec}`, textContent: `${SECTION_LABEL[sec]}: ${sec === "ratified" || sec === "rc" ? "extensions" : "areas"} x status` }));
    const grid = el("div", { className: "heat-grid" });
    grid.append(el("div", { className: "h", textContent: sec === "ratified" || sec === "rc" ? "Extension" : "Area" }), ...STATUSES.map((st) => el("div", { className: "h", textContent: STATUS_LABEL[st] })));
    for (const g of groups) {
      const c = countsOf(g.all.filter((i) => shown.has(i.id)));
      grid.append(el("div", { className: "rowh", textContent: `${g.ext ? g.key : g.key} (${g.all.length})` }));
      for (const st of STATUSES) {
        const n = c[st];
        const cellEl = el("div", { className: n ? `s-${st}` : "", textContent: n ? `${GLYPH[st]} ${n}` : "" });
        cellEl.style.opacity = n ? String(0.8 + 0.2 * Math.min(1, n / Math.max(1, g.all.length / 2))) : "1";
        if (n) cellEl.title = `${g.key}: ${n} ${STATUS_LABEL[st]}`;
        grid.append(cellEl);
      }
    }
    wrap.append(grid);
    if (sec === "interactivity") wrap.append(overloadHeat());
    wrap.append(el("p", { className: "muted", textContent: "One square per item: colour and letter give the status (C covered, W weak, P partial, L planned, N not covered, – n/a). Hover, focus or click a square for details." }));
    for (const g of groups) {
      if (!g.rows.length) continue;
      wrap.append(el("h3", { textContent: `${g.key} (${g.rows.length})` }));
      const sq = el("div", { className: "squares" });
      for (const i of g.rows) {
        const b = el("button", { type: "button", className: `sq s-${i.status}`, textContent: LETTER[i.status], title: `${i.id}: ${STATUS_LABEL[i.status]}` });
        b.setAttribute("aria-label", `${i.id}, ${STATUS_LABEL[i.status]}`);
        b.onclick = () => show(i);
        b.onfocus = () => show(i);
        b.onmouseenter = () => show(i);
        sq.append(b);
      }
      wrap.append(sq);
    }
  }
  wrap.append(detail);
  return wrap;
}

function sync(): void {
  const p = new URLSearchParams();
  if (filter.view !== "table") p.set("view", filter.view);
  if (filter.area) p.set("area", filter.area);
  if (filter.ext) p.set("ext", filter.ext);
  if (filter.status) p.set("status", filter.status);
  if (filter.gaps) p.set("gaps", "1");
  if (filter.q) p.set("q", filter.q);
  history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}${location.hash}`);
}

const root = document.getElementById("cov")!;
function draw(): void {
  const items = report.items.filter(visible);
  const focus = document.activeElement?.id;
  root.replaceChildren(
    summaryView(), extensionTable(), supportMatrix(), pairGrid(), toolbar(),
    el("p", { className: "muted", textContent: `${items.length} of ${report.items.length} items shown${render ? "; renderer columns: passing real cell renders over the tests that exercise the item" : "; no render report next to this page, so no renderer columns"}.` }),
    filter.view === "heat" ? heatView(items) : tableView(items)
  );
  if (focus) document.getElementById(focus)?.focus();
}

async function main(): Promise<void> {
  const p = new URLSearchParams(location.search);
  filter.view = p.get("view") === "heat" ? "heat" : "table";
  filter.area = p.get("area") ?? "";
  filter.ext = p.get("ext") ?? "";
  filter.status = p.get("status") ?? "";
  filter.gaps = p.get("gaps") === "1";
  filter.q = p.get("q") ?? "";
  // The render report only exists after the CI render step; without it the page has no renderer columns.
  render = await fetch("render/report.json").then((r) => (r.ok ? (r.json() as Promise<RenderReport>) : undefined), () => undefined);
  for (const r of render?.results ?? []) {
    if (r.mutant || (r.layout && r.layout !== "cell")) continue;
    let m = real.get(r.renderer);
    if (!m) real.set(r.renderer, (m = new Map()));
    m.set(r.test, r.status);
  }
  matrixPairs = await fetch("render/matrix-pairs.json").then((r) => (r.ok ? (r.json() as Promise<MatrixPairsReport>) : undefined), () => undefined);
  report = await fetch("api/coverage.json").then((r) => r.json() as Promise<CoverageReport>);
  nodeLine = new Map(report.items.filter((i) => i.kind === "node").map((i) => [String(i.meta?.op), specLine(i.schema)]));
  draw();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
main().catch((e) => { root.textContent = `Failed to load coverage: ${e}`; });
