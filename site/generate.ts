/** On-demand page: runs the browser-safe core (`generateOne`) in the page. No server involved. */
import { describeFeature, generateMatrix, generateOne, listFeatures, matrixPicker, matrixSheets, matrixValid, QueryError, validPermutations, type FeatureModule, type MatrixPickerInfo } from "../src";
import { inputScript } from "./viewers/inputScript";
import { createViewerPanel, type Model } from "./viewers/panel";

// Default: every viewer, because comparing them is the point of this page.
const panel = createViewerPanel(document.getElementById("viewers")!, ["three", "babylon", "khronos", "modelviewer"]);
const query = new URLSearchParams(location.search);
const controls = document.getElementById("controls")!;
const errorBox = document.getElementById("error")!;
const result = document.getElementById("result")!;
const features = listFeatures();

function select(id: string, label: string, options: string[], value?: string): HTMLSelectElement {
  const s = document.createElement("select");
  s.id = id;
  for (const o of options) s.add(new Option(o, o));
  if (value !== undefined) s.value = value;
  const l = document.createElement("label");
  l.htmlFor = id;
  l.textContent = label;
  controls.append(l, s);
  return s;
}

let axisSelects: HTMLSelectElement[] = [];
let feature: FeatureModule = features[0];
const urls: string[] = [];

/** The matrix picker (family = the selected `matrix.*` feature): probes x writer x trigger x value, only the combinations the writers' own validity rules allow. */
interface MatrixUi {
  info: MatrixPickerInfo;
  boxes: Map<string, HTMLInputElement>;
  writer: HTMLSelectElement;
  trigger: HTMLSelectElement;
  value: HTMLSelectElement;
  sheet: HTMLSelectElement;
  hint: HTMLElement;
}
let matrixUi: MatrixUi | undefined;
const pickerInfos = matrixPicker();
const axesOf = (m: MatrixUi) => ({ trigger: m.trigger.value as never, value: m.value.value as never });

function setOptions(s: HTMLSelectElement, options: string[], prefer?: string): void {
  s.replaceChildren(...options.map((o) => new Option(o, o)));
  s.value = prefer !== undefined && options.includes(prefer) ? prefer : options[0] ?? "";
}

/** Re-derive the writer's trigger / value options and which probes are selectable; keeps the current choice where it is still valid. */
function refreshMatrix(m: MatrixUi, changed: "writer" | "trigger" | "value" | "probe" | "init"): void {
  const w = m.info.writers.find((x) => x.id === m.writer.value)!;
  const anyValid = (trigger: string, value: string) => m.info.probes.some((p) => matrixValid(m.info.id, p.id, w.id, { trigger: trigger as never, value: value as never }) === true);
  const triggers = w.triggers.filter((t) => w.values.some((v) => anyValid(t, v)));
  setOptions(m.trigger, triggers, m.trigger.value);
  const values = w.values.filter((v) => anyValid(m.trigger.value, v));
  setOptions(m.value, values, m.value.value);
  const ax = axesOf(m);
  for (const p of m.info.probes) {
    const ok = matrixValid(m.info.id, p.id, w.id, ax);
    const box = m.boxes.get(p.id)!;
    box.disabled = ok !== true;
    (box.parentElement as HTMLElement).title = ok === true ? p.id : `${p.id}: ${ok}`;
    (box.parentElement as HTMLElement).style.opacity = ok === true ? "1" : "0.45";
  }
  const picked = selectedProbes(m);
  const n = picked.length ? matrixSheets(m.info.id, { probes: picked, writer: w.id, trigger: ax.trigger, value: ax.value }) : 0;
  setOptions(m.sheet, Array.from({ length: n }, (_, i) => String(i + 1)), m.sheet.value);
  m.sheet.disabled = n < 2;
  m.hint.textContent = picked.length ? `${picked.length} cell(s) in ${n} sheet(s) (up to 30 cells per sheet; the writer's own validity rules decide which probes are selectable).` : "Select at least one probe the writer can drive.";
  void changed;
}

const selectedProbes = (m: MatrixUi): string[] => m.info.probes.filter((p) => m.boxes.get(p.id)!.checked && !m.boxes.get(p.id)!.disabled).map((p) => p.id);

function buildMatrix(info: MatrixPickerInfo, preset?: URLSearchParams): void {
  const row = (id: string, label: string): HTMLSelectElement => select(id, label, []);
  const writer = row("m-writer", "writer");
  setOptions(writer, info.writers.map((w) => w.id), preset?.get("writer") ?? undefined);
  const trigger = row("m-trigger", "trigger");
  const value = row("m-value", "value");
  const sheet = row("m-sheet", "sheet");
  const wanted = preset?.get("probe");
  const ids = wanted && wanted !== "all" ? new Set(wanted.split(",")) : undefined;
  const probesBox = document.createElement("div");
  probesBox.id = "m-probes";
  probesBox.style.cssText = "grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:4px 14px;max-height:220px;overflow:auto";
  const boxes = new Map<string, HTMLInputElement>();
  for (const p of info.probes) {
    const l = document.createElement("label");
    const c = document.createElement("input");
    c.type = "checkbox";
    c.dataset.probe = p.id;
    c.checked = ids ? ids.has(p.id) : true;
    c.onchange = () => { refreshMatrix(m, "probe"); void run(); };
    l.append(c, ` ${p.label}`);
    l.style.whiteSpace = "nowrap";
    boxes.set(p.id, c);
    probesBox.append(l);
  }
  const hint = document.createElement("div");
  hint.style.cssText = "grid-column:1 / -1;color:var(--muted)";
  const shortcut = document.createElement("div");
  shortcut.style.cssText = "grid-column:1 / -1;display:flex;gap:8px";
  const mk = (text: string, f: () => void) => { const b = document.createElement("button"); b.textContent = text; b.type = "button"; b.onclick = f; return b; };
  const m: MatrixUi = { info, boxes, writer, trigger, value, sheet, hint };
  shortcut.append(
    mk("Whole sheet for this family + writer", () => { for (const c of boxes.values()) c.checked = true; refreshMatrix(m, "probe"); void run(); }),
    mk("No probes", () => { for (const c of boxes.values()) c.checked = false; refreshMatrix(m, "probe"); void run(); })
  );
  controls.append(shortcut, probesBox, hint);
  writer.onchange = () => { refreshMatrix(m, "writer"); void run(); };
  trigger.onchange = () => { refreshMatrix(m, "trigger"); void run(); };
  value.onchange = () => { refreshMatrix(m, "value"); void run(); };
  sheet.onchange = () => void run();
  matrixUi = m;
  // the URL's trigger / value may not be valid for the writer: refreshMatrix falls back to the first valid ones
  const wantTrigger = preset?.get("trigger") ?? undefined, wantValue = preset?.get("value") ?? undefined;
  const w = info.writers.find((x) => x.id === writer.value)!;
  setOptions(trigger, w.triggers, wantTrigger);
  setOptions(value, w.values, wantValue);
  refreshMatrix(m, "init");
  if (preset?.get("sheet")) { const want = preset.get("sheet")!.replace(/^0+/, ""); if ([...sheet.options].some((o) => o.value === want)) sheet.value = want; }
}

function buildAxes(f: FeatureModule, preset?: URLSearchParams): void {
  feature = f;
  matrixUi = undefined;
  while (controls.children.length > 2) controls.removeChild(controls.lastChild!);
  const info = pickerInfos.find((x) => x.id === f.id);
  if (info) {
    axisSelects = [];
    buildMatrix(info, preset);
    const sum = document.createElement("div");
    sum.style.gridColumn = "1 / -1";
    sum.style.color = "var(--muted)";
    sum.textContent = `${f.summary} Pick probes (rows) x writer x trigger x value; only combinations the writers can drive are selectable. The page URL keeps the whole selection.`;
    controls.append(sum);
    return;
  }
  const first = validPermutations(f).valid[0] ?? {};
  axisSelects = f.axes.map((a) => {
    const s = select(`axis-${a.name}`, a.name, a.values.map(String), String(first[a.name] ?? a.values[0]));
    const wanted = preset?.get(a.name);
    if (wanted !== null && wanted !== undefined && a.values.map(String).includes(wanted)) s.value = wanted;
    s.onchange = run;
    return s;
  });
  const sum = document.createElement("div");
  sum.style.gridColumn = "1 / -1";
  sum.style.color = "var(--muted)";
  const d = describeFeature(f);
  sum.textContent = `${d.summary} Oracle: ${d.oracle}; ${d.counts.full} valid of ${d.counts.cartesian} combinations.`;
  controls.append(sum);
}

function download(label: string, name: string, bytes: Uint8Array, type: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));
  urls.push(a.href);
  a.download = name;
  a.textContent = label;
  return a;
}

/** An uploaded asset replaces the generated one in every viewer until the user goes back. */
let uploaded: Model | undefined;
const useGenerated = document.getElementById("use-generated") as HTMLButtonElement;

/** The page state as URL parameters: the axes of an ordinary feature, `probe` (comma-separated ids, or `all`) / `writer` / `trigger` / `value` / `sheet` of a matrix family. */
function currentParams(): Record<string, string> {
  const m = matrixUi;
  if (!m) return Object.fromEntries(feature.axes.map((a, i) => [a.name, axisSelects[i].value]));
  const picked = selectedProbes(m);
  const allValid = m.info.probes.filter((p) => !m.boxes.get(p.id)!.disabled).length;
  return { probe: picked.length === allValid ? "all" : picked.join(","), writer: m.writer.value, trigger: m.trigger.value, value: m.value.value, ...(m.sheet.disabled ? {} : { sheet: m.sheet.value }) };
}

function syncUrl(params: Record<string, string>): void {
  const u = new URL(location.href);
  for (const k of [...u.searchParams.keys()]) if (k !== "viewers") u.searchParams.delete(k);
  u.searchParams.set("feature", feature.id);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  history.replaceState(null, "", u);
}

async function run(): Promise<void> {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const params = currentParams();
  syncUrl(params);
  try {
    // Embedded always exists; GLB is skipped for permutations whose layout a GLB cannot express
    // (e.g. Buffer_Layout with a data-URI second buffer), so fall back to the embedded .gltf.
    const gen = (fmt: "glTF-Embedded" | "glTF-Binary") => {
      if (!matrixUi) return generateOne(feature.id, params, fmt);
      const m = matrixUi;
      const probes = selectedProbes(m);
      if (!probes.length) throw new Error("Select at least one probe the writer can drive.");
      return generateMatrix(m.info.id, { probes, writer: m.writer.value, trigger: m.trigger.value, value: m.value.value }, Number(m.sheet.value || 1), fmt);
    };
    const embedded = gen("glTF-Embedded");
    let glb: ReturnType<typeof generateOne> | undefined;
    try { glb = gen("glTF-Binary"); } catch (e) { if (!(e instanceof QueryError)) throw e; }
    errorBox.hidden = true;
    const parts: (Node | string)[] = [`${embedded.name} — download: `];
    if (glb) parts.push(download("GLB", `${glb.name}.glb`, glb.bytes, "model/gltf-binary"), " · ");
    parts.push(download("glTF (embedded)", `${embedded.name}.gltf`, embedded.bytes, "model/gltf+json"));
    if (!glb) parts.push(" (no GLB variant for this combination)");
    result.replaceChildren(...parts);
    result.dataset.name = embedded.name;
    const cam = { assetCamera: embedded.entry.assetCamera, viewport: embedded.entry.viewport };
    if (cam.assetCamera !== undefined)
      parts.push(` — camera test: render through glTF camera ${cam.assetCamera} at ${cam.viewport!.width}x${cam.viewport!.height} (the viewers below start on it; model-viewer cannot)`);
    result.replaceChildren(...parts);
    const script = inputScript(embedded.entry);
    if (!uploaded) await panel.show(glb ? { bytes: glb.bytes, kind: "glb", ...cam, script } : { bytes: embedded.bytes, kind: "gltf", ...cam, script });
  } catch (e) {
    result.replaceChildren();
    delete result.dataset.name;
    if (!uploaded) panel.clear();
    errorBox.hidden = false;
    if (e instanceof QueryError) {
      const reason = (e.detail as { reason?: string } | undefined)?.reason;
      errorBox.textContent = reason ? `${e.message}: ${reason}` : e.message;
    } else errorBox.textContent = String(e);
  }
}

const featSel = select("feature", "feature", features.map((f) => f.id));
featSel.onchange = () => { buildAxes(features.find((f) => f.id === featSel.value)!); void run(); };
const fromUrl = features.find((f) => f.id === query.get("feature"));
if (fromUrl) featSel.value = fromUrl.id;
buildAxes(fromUrl ?? feature, fromUrl ? query : undefined);

const upload = document.getElementById("upload") as HTMLInputElement;
upload.onchange = async () => {
  const f = upload.files?.[0];
  if (!f) return;
  uploaded = { bytes: new Uint8Array(await f.arrayBuffer()), kind: /\.gltf$/i.test(f.name) ? "gltf" : "glb" };
  useGenerated.hidden = false;
  errorBox.hidden = true;
  result.textContent = `Uploaded: ${f.name}`;
  delete result.dataset.name;
  await panel.show(uploaded);
};
useGenerated.onclick = () => { uploaded = undefined; useGenerated.hidden = true; upload.value = ""; void run(); };
panel.onSelectionChange = () => { syncUrl(currentParams()); };
void run();
