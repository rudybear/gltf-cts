/** On-demand page: runs the browser-safe core (`generateOne`) in the page. No server involved. */
import { describeFeature, generateOne, listFeatures, QueryError, validPermutations, type FeatureModule } from "../src";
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

function buildAxes(f: FeatureModule, preset?: URLSearchParams): void {
  feature = f;
  while (controls.children.length > 2) controls.removeChild(controls.lastChild!);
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

function syncUrl(params: Record<string, string>): void {
  const u = new URL(location.href);
  for (const k of [...u.searchParams.keys()]) if (k !== "viewers") u.searchParams.delete(k);
  u.searchParams.set("feature", feature.id);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  history.replaceState(null, "", u);
}

async function run(): Promise<void> {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const params = Object.fromEntries(feature.axes.map((a, i) => [a.name, axisSelects[i].value]));
  syncUrl(params);
  try {
    // Embedded always exists; GLB is skipped for permutations whose layout a GLB cannot express
    // (e.g. Buffer_Layout with a data-URI second buffer), so fall back to the embedded .gltf.
    const embedded = generateOne(feature.id, params, "glTF-Embedded");
    let glb: ReturnType<typeof generateOne> | undefined;
    try { glb = generateOne(feature.id, params, "glTF-Binary"); } catch (e) { if (!(e instanceof QueryError)) throw e; }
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
panel.onSelectionChange = () => { syncUrl(Object.fromEntries(feature.axes.map((a, i) => [a.name, axisSelects[i].value]))); };
void run();
