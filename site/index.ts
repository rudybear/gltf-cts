import type { ManifestEntry } from "../src/emit";
import { assetPath } from "../src/api";
import { createViewerPanel, type ViewerPanel } from "./viewers/panel";

const VIEWER = "https://github.khronos.org/glTF-Sample-Viewer-Release/";
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const abs = (rel: string) => new URL(rel, location.href).href;
const link = (text: string, href: string) => el("a", { textContent: text, href });
const dot = () => document.createTextNode(" · ");

type Fmt = "glTF-Binary" | "glTF-Embedded" | "glTF";
/** Path of a format if this test has it (e.g. Buffer_Layout cells with a data-URI second buffer have no GLB). */
const fileOf = (t: ManifestEntry, f: Fmt): string | undefined => (t.files[f] ? assetPath(t.files[f]!) : undefined);
/** Best single-file variant for previews and external viewers: GLB, else embedded .gltf. */
const primaryFile = (t: ManifestEntry): string | undefined => fileOf(t, "glTF-Binary") ?? fileOf(t, "glTF-Embedded");

let panel: ViewerPanel | undefined;
async function openPreview(t: ManifestEntry): Promise<void> {
  const wrap = document.getElementById("preview-wrap")!;
  wrap.hidden = false;
  panel ??= createViewerPanel(document.getElementById("preview-viewers")!, ["three", "babylon"]);
  document.getElementById("preview-name")!.textContent = t.name;
  const status = document.getElementById("preview-status")!;
  status.textContent = "loading...";
  try {
    const url = primaryFile(t);
    if (!url) throw new Error("no single-file variant");
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    await panel.show({ bytes: new Uint8Array(await r.arrayBuffer()), kind: url.endsWith(".glb") ? "glb" : "gltf", assetCamera: t.assetCamera, viewport: t.viewport });
    status.textContent = (t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", "))
      + (t.assetCamera !== undefined ? ` | camera test: seen through glTF camera ${t.assetCamera} at ${t.viewport?.width}x${t.viewport?.height}` : "");
  } catch (e) {
    status.textContent = `failed: ${(e as Error).message}`;
  }
}

/** Subset of harness/report.json the page uses (present only when the CI render step ran). */
interface RenderReport {
  summary: Record<string, { info: string; real: Record<string, number>; mutants: Record<string, number>; weak: number }>;
  results: { renderer: string; test: string; mutant?: string; status: string; golden?: string; goldenSource?: string }[];
}
let render: RenderReport | undefined;
const shotResult = (test: string) => render?.results.find((r) => r.test === test && !r.mutant && r.golden);
const shotOf = (test: string): string | undefined => shotResult(test)?.golden;
const RENDERER_LABEL: Record<string, string> = { sample: "Khronos Sample Renderer", babylon: "Babylon.js", three: "three.js" };
const refLabel = (test: string): string => { const s = shotResult(test)?.goldenSource; return s ? `reference render: ${RENDERER_LABEL[s] ?? s}` : "reference render"; };
const failShots = (test: string) => (render?.results ?? []).filter((r) => r.test === test && r.mutant && r.golden);
const asset = (golden: string) => `assets/${golden}`;

function showRenderSummary(): void {
  if (!render) return;
  const box = document.getElementById("render-summary")!;
  const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  const lines = Object.entries(render.summary).map(([name, s]) => {
    const real = s.real.pass ?? 0;
    const caught = s.mutants.caught ?? 0;
    const rendered = caught + (s.mutants.missed ?? 0) + (s.mutants.xfail ?? 0);
    return `${name} (${s.info}): ${real} of ${total(s.real)} real assets show green${s.real.xfail ? `, ${s.real.xfail} known renderer gaps` : ""}; ${caught} of ${rendered} rendered broken-viewer variants show the failure.`;
  });
  box.hidden = false;
  box.replaceChildren(el("div", { className: "note" }, el("b", {}, "Render check "), ...lines.flatMap((l) => [el("div", {}, l)]), link("Full render report", "render/index.html")));
}

function row(t: ManifestEntry): HTMLTableRowElement {
  const tr = document.createElement("tr");
  const params = t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", ");
  const btn = el("button", { textContent: "Preview", onclick: () => openPreview(t) });
  btn.dataset.test = t.name;
  const links: (Node | string)[] = [];
  for (const [label, f] of [["GLB", "glTF-Binary"], ["glTF (embedded)", "glTF-Embedded"], ["glTF", "glTF"]] as const) {
    const href = fileOf(t, f);
    if (href) links.push(...(links.length ? [dot()] : []), link(label, href));
  }
  if (t.metadata) links.push(...(links.length ? [dot()] : []), link("metadata", assetPath(t.metadata)));
  const primary = primaryFile(t);
  const viewCell = el("td", {});
  if (primary) {
    const view = el("a", { textContent: t.assetCamera !== undefined ? `View in Khronos Sample Viewer (pick camera ${t.assetCamera})` : "View in Khronos Sample Viewer", href: `${VIEWER}?model=${encodeURIComponent(abs(primary))}` });
    view.target = "_blank";
    view.rel = "noopener";
    viewCell.append(view);
  } else btn.disabled = true;
  tr.append(el("td", {}, t.name));
  if (render) {
    const g = shotOf(t.name);
    tr.append(el("td", {}, g ? el("a", { href: asset(g), title: refLabel(t.name) }, Object.assign(new Image(), { src: asset(g), className: "shot", alt: `${t.name} golden`, title: refLabel(t.name), loading: "lazy" })) : ""));
  }
  tr.append(el("td", { className: "params" }, params), el("td", {}, btn), el("td", {}, ...links), viewCell);
  if (render) {
    const fails = failShots(t.name);
    tr.append(el("td", { className: "fails" }, ...fails.map((f) => el("a", { href: asset(f.golden!), title: `${f.mutant}: what a broken viewer shows` }, Object.assign(new Image(), { src: asset(f.golden!), className: "shot", alt: f.mutant!, loading: "lazy" }), f.mutant!.slice(0, 18)))));
  }
  return tr;
}

async function main(): Promise<void> {
  const root = document.getElementById("groups")!;
  // The render report only exists after the CI render step; without it the page shows no screenshots.
  render = await fetch("render/report.json").then((r) => (r.ok ? (r.json() as Promise<RenderReport>) : undefined), () => undefined);
  showRenderSummary();
  const [manifest, feats] = await Promise.all([
    fetch("api/manifest.json").then((r) => r.json() as Promise<{ tests: ManifestEntry[] }>),
    fetch("api/features.json").then((r) => r.json() as Promise<{ features: { group: string; id: string; summary: string; oracle: string; counts: { full: number } }[] }>)
  ]);
  root.replaceChildren();
  const groups = [...new Set(manifest.tests.map((t) => t.group))];
  // Jump list, and an initial preview so the page shows a model right away: the first group's sheet.
  root.append(el("p", { className: "toc" }, ...groups.flatMap((g, i) => [...(i ? [dot()] : []), link(g, `#${g}`)])));
  const first = manifest.tests.find((t) => t.layout === "sheet") ?? manifest.tests[0];
  if (first) void openPreview(first);
  for (const g of groups) {
    const f = feats.features.find((x) => x.group === g);
    const tests = manifest.tests.filter((t) => t.group === g);
    const heads = render ? ["Test", "Golden", "Parameters", "Preview", "Download", "Viewer", "Broken viewer (failure modes)"] : ["Test", "Parameters", "Preview", "Download", "Viewer"];
    const table = el("table", {}, el("thead", {}, ...heads.map((h) => el("th", {}, h))));
    table.append(el("tbody", {}, ...tests.map(row)));
    root.append(el("h2", { textContent: g, id: g }), el("p", {}, f ? `${f.summary} (oracle: ${f.oracle}, ${f.counts.full} valid permutations)` : ""), table);
  }
}
main().catch((e) => { document.getElementById("groups")!.textContent = `Failed to load suite: ${e}`; });
