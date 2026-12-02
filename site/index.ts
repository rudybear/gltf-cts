import type { ManifestEntry } from "../src/emit";
import { assetPath } from "../src/api";
import { createPreview, type Preview } from "./preview";

const VIEWER = "https://github.khronos.org/glTF-Sample-Viewer-Release/";
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const abs = (rel: string) => new URL(rel, location.href).href;
const link = (text: string, href: string) => el("a", { textContent: text, href });
const dot = () => document.createTextNode(" · ");

let preview: Preview | undefined;
async function openPreview(t: ManifestEntry): Promise<void> {
  const wrap = document.getElementById("preview-wrap")!;
  wrap.hidden = false;
  preview ??= createPreview(document.getElementById("preview") as HTMLCanvasElement);
  document.getElementById("preview-name")!.textContent = t.name;
  const status = document.getElementById("preview-status")!;
  status.textContent = "loading...";
  try {
    await preview.loadUrl(assetPath(t.files["glTF-Binary"]!));
    status.textContent = t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", ");
  } catch (e) {
    status.textContent = `failed: ${(e as Error).message}`;
  }
}

function row(t: ManifestEntry): HTMLTableRowElement {
  const p = (f: "glTF-Binary" | "glTF-Embedded" | "glTF") => assetPath(t.files[f]!);
  const tr = document.createElement("tr");
  const params = t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", ");
  const btn = el("button", { textContent: "Preview", onclick: () => openPreview(t) });
  btn.dataset.test = t.name;
  const dl = el("td", {}, link("GLB", p("glTF-Binary")), dot(), link("glTF (embedded)", p("glTF-Embedded")), dot(), link("glTF", p("glTF")), dot(), link("metadata", assetPath(t.metadata)));
  const view = el("a", { textContent: "View in Khronos Sample Viewer", href: `${VIEWER}?model=${encodeURIComponent(abs(p("glTF-Binary")))}` });
  view.target = "_blank";
  view.rel = "noopener";
  tr.append(el("td", {}, t.name), el("td", { className: "params" }, params), el("td", {}, btn), dl, el("td", {}, view));
  return tr;
}

async function main(): Promise<void> {
  const root = document.getElementById("groups")!;
  const [manifest, feats] = await Promise.all([
    fetch("api/manifest.json").then((r) => r.json() as Promise<{ tests: ManifestEntry[] }>),
    fetch("api/features.json").then((r) => r.json() as Promise<{ features: { group: string; id: string; summary: string; oracle: string; counts: { full: number } }[] }>)
  ]);
  root.replaceChildren();
  const groups = [...new Set(manifest.tests.map((t) => t.group))];
  for (const g of groups) {
    const f = feats.features.find((x) => x.group === g);
    const tests = manifest.tests.filter((t) => t.group === g);
    const table = el("table", {}, el("thead", {}, ...["Test", "Parameters", "Preview", "Download", "Viewer"].map((h) => el("th", {}, h))));
    table.append(el("tbody", {}, ...tests.map(row)));
    root.append(el("h2", { textContent: g, id: g }), el("p", {}, f ? `${f.summary} (oracle: ${f.oracle}, ${f.counts.full} valid permutations)` : ""), table);
  }
}
main().catch((e) => { document.getElementById("groups")!.textContent = `Failed to load suite: ${e}`; });
