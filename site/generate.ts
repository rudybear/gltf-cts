/** On-demand page: runs the browser-safe core (`generateOne`) in the page. No server involved. */
import { describeFeature, generateOne, listFeatures, QueryError, validPermutations, type FeatureModule } from "../src";
import { createPreview } from "./preview";

const preview = createPreview(document.getElementById("preview") as HTMLCanvasElement);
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

function buildAxes(f: FeatureModule): void {
  feature = f;
  while (controls.children.length > 2) controls.removeChild(controls.lastChild!);
  const first = validPermutations(f).valid[0] ?? {};
  axisSelects = f.axes.map((a) => {
    const s = select(`axis-${a.name}`, a.name, a.values.map(String), String(first[a.name] ?? a.values[0]));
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

async function run(): Promise<void> {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const params = Object.fromEntries(feature.axes.map((a, i) => [a.name, axisSelects[i].value]));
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
    if (glb) await preview.loadBytes(glb.bytes, "glb");
    else await preview.loadBytes(embedded.bytes, "gltf");
  } catch (e) {
    result.replaceChildren();
    delete result.dataset.name;
    preview.clear();
    errorBox.hidden = false;
    if (e instanceof QueryError) {
      const reason = (e.detail as { reason?: string } | undefined)?.reason;
      errorBox.textContent = reason ? `${e.message}: ${reason}` : e.message;
    } else errorBox.textContent = String(e);
  }
}

const featSel = select("feature", "feature", features.map((f) => f.id));
featSel.onchange = () => { buildAxes(features.find((f) => f.id === featSel.value)!); void run(); };
buildAxes(feature);
void run();
