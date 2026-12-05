import type { ManifestEntry } from "../src/emit";
import { assetPath } from "../src/api";
import { createViewerPanel, type ViewerPanel } from "./viewers/panel";
import { inputScript } from "./viewers/inputScript";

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

/** The suite page shows one section at a time: rendering every test (with goldens) on one page was too heavy. */
type Section = "core" | "extensions" | "interactivity" | "all";
const SECTIONS: { id: Section; label: string }[] = [
  { id: "core", label: "Core glTF 2.0" }, { id: "extensions", label: "Extensions" }, { id: "interactivity", label: "KHR_interactivity" }, { id: "all", label: "All" }
];
const sectionOf = (t: ManifestEntry): Exclude<Section, "all"> =>
  t.interactivity || t.featureId.startsWith("interactivity") ? "interactivity"
    : (t.extensionsUsed?.length || /^(ext|khr)\./.test(t.featureId)) ? "extensions" : "core";
const currentSection = (): Section => {
  const v = new URLSearchParams(location.search).get("section");
  return SECTIONS.some((x) => x.id === v) ? (v as Section) : "core";
};

/** The glTF JSON of an asset: chunk 0 of a GLB, or the .gltf text. Long data URIs are shortened so the JSON stays readable. */
function gltfJson(bytes: Uint8Array, kind: "glb" | "gltf"): string {
  let text: string;
  if (kind === "glb") {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
    const version = dv.getUint32(4, true);
    // GLB v2: 8-byte chunk header (length u32, type u32); GLB v3 (glTF 2.1): 16-byte header (length u64, type, encoding)
    const [len, start] = version >= 3 ? [Number(dv.getBigUint64(16, true)), 32] : [dv.getUint32(12, true), 20];
    text = new TextDecoder().decode(bytes.subarray(start, start + len));
  } else text = new TextDecoder().decode(bytes);
  const json = JSON.parse(text, (_k, v) => (typeof v === "string" && v.startsWith("data:") && v.length > 120 ? `${v.slice(0, v.indexOf(",") + 1)}… (${v.length} characters)` : v));
  return JSON.stringify(json, null, 2);
}

const JSON_KEY = "gltf-cts.showJson";
let showJson = (() => { try { return localStorage.getItem(JSON_KEY) === "1"; } catch { return false; } })();
let currentJson = "";
function renderJsonPane(): void {
  const pane = document.getElementById("preview-json")!;
  const toggle = document.getElementById("preview-json-toggle") as HTMLButtonElement;
  toggle.textContent = showJson ? "Hide glTF JSON" : "Show glTF JSON";
  toggle.setAttribute("aria-pressed", String(showJson));
  pane.hidden = !showJson;
  document.getElementById("preview-wrap")!.classList.toggle("with-json", showJson);
  if (showJson) document.getElementById("preview-json-text")!.textContent = currentJson || "(no asset loaded)";
}
function setShowJson(on: boolean): void {
  showJson = on;
  try { localStorage.setItem(JSON_KEY, on ? "1" : "0"); } catch { /* storage unavailable: the toggle still works for this visit */ }
  renderJsonPane();
}

let panel: ViewerPanel | undefined;
async function openPreview(t: ManifestEntry, json?: boolean): Promise<void> {
  if (json !== undefined) setShowJson(json);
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
    const bytes = new Uint8Array(await r.arrayBuffer());
    const kind = url.endsWith(".glb") ? "glb" : "gltf";
    try { currentJson = gltfJson(bytes, kind); } catch (e) { currentJson = `could not read the glTF JSON: ${(e as Error).message}`; }
    renderJsonPane();
    await panel.show({ bytes, kind, assetCamera: t.assetCamera, viewport: t.viewport, script: inputScript(t) });
    status.textContent = (t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", "))
      + (t.assetCamera !== undefined ? ` | camera test: seen through glTF camera ${t.assetCamera} at ${t.viewport?.width}x${t.viewport?.height}` : "")
      + (t.interactivity?.input?.length ? ` | replays the test's ${t.interactivity.input.length} scripted pointer events on every load and Restart; you can also click and hover yourself` : "");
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
  // the site hosts one container per test (the GLB): the separate-file / embedded forms are produced on demand by generate.html (which writes a self-contained
  // .gltf with embedded buffers, not a .gltf + .bin folder)
  if (t.files["glTF-Binary"] && !t.files["glTF"] && t.layout === "cell" && !t.featureId.startsWith("matrix.")) {
    const q = new URLSearchParams({ feature: t.featureId, ...Object.fromEntries(Object.entries(t.params).map(([k, v]) => [k, String(v)])) });
    const gen = link("glTF (generate)", `generate.html?${q}`);
    gen.title = "Not hosted (the GLB is): generate this test in the browser and download it as an embedded .gltf";
    links.push(...(links.length ? [dot()] : []), gen);
  }
  if (t.metadata) links.push(...(links.length ? [dot()] : []), link("metadata", assetPath(t.metadata)));
  const primary = primaryFile(t);
  if (primary) links.push(dot(), el("button", { textContent: "JSON", title: "Show this asset's glTF JSON next to the preview", className: "linkish", onclick: () => openPreview(t, true) }));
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
  const section = currentSection();
  const counts = new Map<Section, number>([["all", manifest.tests.length]]);
  for (const t of manifest.tests) counts.set(sectionOf(t), (counts.get(sectionOf(t)) ?? 0) + 1);
  const tabs = el("nav", { className: "sections" }, ...SECTIONS.map((x) => {
    const a = link(`${x.label} (${counts.get(x.id) ?? 0})`, `?section=${x.id}`);
    if (x.id === section) a.setAttribute("aria-current", "page");
    return a;
  }));
  root.append(tabs);
  const tests = section === "all" ? manifest.tests : manifest.tests.filter((t) => sectionOf(t) === section);
  const groups = [...new Set(tests.map((t) => t.group))];
  // Jump list, and an initial preview so the page shows a model right away: the first group's sheet.
  root.append(el("p", { className: "toc" }, ...groups.flatMap((g, i) => [...(i ? [dot()] : []), link(g, `#${g}`)])));
  const first = tests.find((t) => t.layout === "sheet") ?? tests[0];
  if (first) void openPreview(first);
  for (const g of groups) {
    const f = feats.features.find((x) => x.group === g);
    const groupTests = tests.filter((t) => t.group === g);
    const heads = render ? ["Test", "Golden", "Parameters", "Preview", "Download", "Viewer", "Broken viewer (failure modes)"] : ["Test", "Parameters", "Preview", "Download", "Viewer"];
    const table = el("table", {}, el("thead", {}, ...heads.map((h) => el("th", {}, h))));
    table.append(el("tbody", {}, ...groupTests.map(row)));
    root.append(el("h2", { textContent: g, id: g }), el("p", {}, f ? `${f.summary} (oracle: ${f.oracle}, ${f.counts.full} valid permutations)` : ""), table);
  }
}
document.getElementById("preview-json-toggle")!.addEventListener("click", () => setShowJson(!showJson));
document.getElementById("preview-json-copy")!.addEventListener("click", () => { void navigator.clipboard?.writeText(currentJson).catch(() => undefined); });
renderJsonPane();
main().catch((e) => { document.getElementById("groups")!.textContent = `Failed to load suite: ${e}`; });
