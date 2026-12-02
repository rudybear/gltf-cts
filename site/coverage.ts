/** Coverage page: glTF 2.0 core spec items x status, joined with the CI render report when it exists. */
import { STATUSES, STATUS_LABEL, type Status } from "../src/coverage/types";
import type { CoverageItem, CoverageReport } from "../src/coverage";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const link = (text: string, href: string, title?: string) => el("a", { textContent: text, href, ...(title ? { title } : {}) });

const GLYPH: Record<Status, string> = { covered: "✓", weak: "~", partial: "½", planned: "…", none: "✗", na: "–" };
const LETTER: Record<Status, string> = { covered: "C", weak: "W", partial: "P", planned: "L", none: "N", na: "–" };
const chip = (s: Status) => el("span", { className: `chip s-${s}`, textContent: `${GLYPH[s]} ${STATUS_LABEL[s]}` });

/** Subset of the render harness report.json the page needs. */
interface RenderReport {
  summary: Record<string, { info: string }>;
  results: { renderer: string; test: string; mutant?: string; status: string; layout?: string }[];
}
const RENDERER_NAMES: Record<string, string> = { three: "three.js", sample: "Khronos", babylon: "Babylon.js" };
const rname = (r: string) => RENDERER_NAMES[r] ?? r;

let report: CoverageReport;
let render: RenderReport | undefined;
/** renderer -> test name -> status of the real (non-mutant) cell render */
const real = new Map<string, Map<string, string>>();

interface Filter { area: string; status: string; gaps: boolean; q: string; view: "table" | "heat" }
const filter: Filter = { area: "", status: "", gaps: false, q: "", view: "table" };

const specUrl = (i: CoverageItem): string => {
  const base = i.schema.replace(".schema.json", "");
  if (i.kind === "behaviour" || !i.schema.endsWith(".schema.json")) return "https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html";
  const prop = i.id.split("=")[0].slice(base.length + 1).toLowerCase();
  return `https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#reference-${base.replace(/\./g, "-").toLowerCase()}${prop && !prop.includes(".") ? `-${prop}` : ""}`;
};
const schemaUrl = (i: CoverageItem): string | undefined =>
  i.schema.endsWith(".schema.json") ? `https://github.com/KhronosGroup/glTF/blob/${report.spec.commit}/${report.spec.path}/${i.schema}` : undefined;

const modulesOf = (i: CoverageItem) => i.covers.map((c) => c.module);
const isGap = (i: CoverageItem) => i.status !== "covered" && i.status !== "na";
const visible = (i: CoverageItem): boolean => {
  if (filter.area && i.area !== filter.area) return false;
  if (filter.status && i.status !== filter.status) return false;
  if (filter.gaps && !isGap(i)) return false;
  const q = filter.q.trim().toLowerCase();
  if (q && !`${i.id} ${i.title} ${i.reason} ${modulesOf(i).join(" ")}`.toLowerCase().includes(q)) return false;
  return true;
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

function itemRow(i: CoverageItem, renderers: string[]): HTMLTableRowElement {
  const tr = el("tr", { className: i.kind === "enum" ? "enum" : "" });
  tr.id = `item-${i.id}`;
  const name = el("td", {}, el("code", { textContent: i.id }), " ", el("span", { className: "muted", textContent: i.title }));
  const spec = el("div", { className: "why" }, link("spec", specUrl(i)));
  const sch = schemaUrl(i);
  if (sch) spec.append(" · ", link("schema", sch));
  if (i.required) spec.append(" · required");
  if (i.default !== undefined) spec.append(` · default ${JSON.stringify(i.default)}`);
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
  for (const r of renderers) tr.append(renderCell(i, r));
  return tr;
}

const countsOf = (items: CoverageItem[]): Record<Status, number> => {
  const c = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const i of items) c[i.status]++;
  return c;
};

function summaryView(): HTMLElement {
  const s = report.summary;
  const box = el("section", {});
  box.append(el("div", { className: "kpi" }, el("b", { textContent: `${s.coveredPct}%` }), ` of ${s.testable} testable core items are covered (self-verifying oracle + red-showing mutant); ${s.touchedPct}% are at least touched. ${s.items} items in total, ${s.byStatus.na} not visually testable.`));
  const bar = el("div", { className: "bar", role: "img" });
  bar.setAttribute("aria-label", STATUSES.map((st) => `${s.byStatus[st]} ${STATUS_LABEL[st]}`).join(", "));
  for (const st of STATUSES) if (s.byStatus[st]) {
    const seg = el("span", { title: `${STATUS_LABEL[st]}: ${s.byStatus[st]}` });
    seg.style.flex = String(s.byStatus[st]);
    seg.style.background = `var(--c-${st})`;
    bar.append(seg);
  }
  const legend = el("div", { className: "legend" });
  for (const st of STATUSES) {
    const b = el("button", { type: "button", title: `show only ${STATUS_LABEL[st]}` }, chip(st), ` ${s.byStatus[st]}`);
    b.setAttribute("aria-pressed", String(filter.status === st));
    b.onclick = () => { filter.status = filter.status === st ? "" : st; sync(); draw(); };
    legend.append(b);
  }
  box.append(bar, legend);
  return box;
}

function toolbar(): HTMLElement {
  const bar = el("div", { className: "toolbar" });
  const area = el("select", { id: "f-area", ariaLabel: "area" });
  area.add(new Option("all areas", ""));
  for (const a of report.areas) area.add(new Option(a, a));
  area.value = filter.area;
  area.onchange = () => { filter.area = area.value; sync(); draw(); };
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
  bar.append(seg, area, status, el("label", {}, gaps, " gaps only"), q);
  return bar;
}

function tableView(items: CoverageItem[]): HTMLElement {
  const renderers = render ? Object.keys(render.summary) : [];
  const wrap = el("div", {});
  for (const a of report.areas) {
    const rows = items.filter((i) => i.area === a);
    if (!rows.length) continue;
    const all = report.items.filter((i) => i.area === a);
    const d = el("details", { className: "area", open: Boolean(filter.area || filter.status || filter.gaps || filter.q) || a === report.areas[0] });
    const mini = el("span", { className: "mini" });
    const c = countsOf(all);
    for (const st of STATUSES) if (c[st]) mini.append(el("span", { className: `chip s-${st}`, textContent: `${GLYPH[st]} ${c[st]}`, title: `${STATUS_LABEL[st]}: ${c[st]}` }));
    d.append(el("summary", {}, `${a} `, el("span", { className: "muted", textContent: `(${rows.length}${rows.length !== all.length ? ` of ${all.length}` : ""})` }), mini));
    const head = ["Spec item", "Status", "Covering modules", "Perms", "Oracle", "Mutants", ...renderers.map(rname)];
    const table = el("table", { className: "cov" }, el("thead", {}, ...head.map((h) => el("th", { textContent: h }))));
    table.append(el("tbody", {}, ...rows.map((i) => itemRow(i, renderers))));
    d.append(table);
    wrap.append(d);
  }
  if (!wrap.children.length) wrap.append(el("p", { className: "muted", textContent: "No items match the filters." }));
  return wrap;
}

function heatView(items: CoverageItem[]): HTMLElement {
  const wrap = el("div", {});
  wrap.append(el("h2", { textContent: "Areas x status" }));
  const grid = el("div", { className: "heat-grid" });
  grid.append(el("div", { className: "h", textContent: "Area" }), ...STATUSES.map((st) => el("div", { className: "h", textContent: STATUS_LABEL[st] })));
  const shown = new Set(items.map((i) => i.id));
  for (const a of report.areas) {
    const all = report.items.filter((i) => i.area === a);
    const c = countsOf(all.filter((i) => shown.has(i.id)));
    grid.append(el("div", { className: "rowh", textContent: `${a} (${all.length})` }));
    for (const st of STATUSES) {
      const n = c[st];
      const cellEl = el("div", { className: n ? `s-${st}` : "", textContent: n ? `${GLYPH[st]} ${n}` : "" });
      cellEl.style.opacity = n ? String(0.8 + 0.2 * Math.min(1, n / Math.max(1, all.length / 2))) : "1";
      if (n) cellEl.title = `${a}: ${n} ${STATUS_LABEL[st]}`;
      grid.append(cellEl);
    }
  }
  wrap.append(grid, el("h2", { textContent: "Items" }), el("p", { className: "muted", textContent: "One square per item: colour and letter give the status (C covered, W weak, P partial, L planned, N not covered, – n/a). Hover, focus or click a square for details." }));
  const detail = el("div", { className: "detail", hidden: true });
  detail.setAttribute("aria-live", "polite");
  const show = (i: CoverageItem) => {
    detail.hidden = false;
    detail.replaceChildren(chip(i.status), " ", el("code", { textContent: i.id }), ` ${i.title}`, el("div", { className: "why", textContent: i.status === "covered" ? `covered by ${modulesOf(i).join(", ")}; ${mutantText(i)}` : i.reason }), el("div", {}, link("show in table", `#item-${i.id}`), " · ", link("spec", specUrl(i))));
    detail.querySelector<HTMLAnchorElement>("a")!.onclick = (e) => { e.preventDefault(); filter.view = "table"; filter.q = i.id; filter.area = ""; filter.status = ""; filter.gaps = false; sync(); draw(); };
  };
  for (const a of report.areas) {
    const rows = items.filter((i) => i.area === a);
    if (!rows.length) continue;
    wrap.append(el("h3", { textContent: `${a} (${rows.length})` }));
    const sq = el("div", { className: "squares" });
    for (const i of rows) {
      const b = el("button", { type: "button", className: `sq s-${i.status}`, textContent: LETTER[i.status], title: `${i.id}: ${STATUS_LABEL[i.status]}` });
      b.setAttribute("aria-label", `${i.id}, ${STATUS_LABEL[i.status]}`);
      b.onclick = () => show(i);
      b.onfocus = () => show(i);
      b.onmouseenter = () => show(i);
      sq.append(b);
    }
    wrap.append(sq);
  }
  wrap.append(detail);
  return wrap;
}

function sync(): void {
  const p = new URLSearchParams();
  if (filter.view !== "table") p.set("view", filter.view);
  if (filter.area) p.set("area", filter.area);
  if (filter.status) p.set("status", filter.status);
  if (filter.gaps) p.set("gaps", "1");
  if (filter.q) p.set("q", filter.q);
  history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}${location.hash}`);
}

const root = document.getElementById("cov")!;
function draw(): void {
  const items = report.items.filter(visible);
  const focus = document.activeElement?.id;
  root.replaceChildren(summaryView(), toolbar(), el("p", { className: "muted", textContent: `${items.length} of ${report.items.length} items shown${render ? "; renderer columns: passing real cell renders over the tests that exercise the item" : "; no render report next to this page, so no renderer columns"}.` }), filter.view === "heat" ? heatView(items) : tableView(items));
  if (focus) document.getElementById(focus)?.focus();
}

async function main(): Promise<void> {
  const p = new URLSearchParams(location.search);
  filter.view = p.get("view") === "heat" ? "heat" : "table";
  filter.area = p.get("area") ?? "";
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
  report = await fetch("api/coverage.json").then((r) => r.json() as Promise<CoverageReport>);
  draw();
}
main().catch((e) => { root.textContent = `Failed to load coverage: ${e}`; });
