/**
 * `pnpm render [--renderer three|sample|all] [--feature id[,id]] [--out DIR] [--goldens DIR]`
 * Renders every manifest test (and every renderable mutant) in headless Chromium, checks the markers, writes
 * report.json / report.md (+ every render as a PNG) to --out (default reports/render), and optionally goldens.
 */
import fs from "node:fs";
import path from "node:path";
import { generateSuite, manifestFor, queryFromParams } from "../src/core";
import { groupReadme, type ManifestEntry } from "../src/emit";
import { getFeature } from "../src/features/registry";
import { assetStats, judgeMutant, judgeReal, markerCatches, isAsserted, type Pixels } from "./classify";
import { fitCamera, imageSize } from "./camera";
import { launch, openRenderer, type RendererPage } from "./browser";
import { loadExpected, findExpected } from "./expected";
import { applyMutant, injectCamera } from "./mutate";
import { isFailure, reportHtml, reportJson, reportMd, slim, summarise, type Result, type Status } from "./report";
import { startPageServer } from "./server";
import { THRESHOLDS } from "./thresholds";

type RendererId = "three" | "sample";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function parseArgs(argv: string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) flags.set(a.slice(2, eq), a.slice(eq + 1));
    else flags.set(a.slice(2), argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
  }
  return flags;
}

const CELL_WIDTH = 400;
const SHEET_WIDTH = 800;

export async function main(argv: string[]): Promise<number> {
  const flags = parseArgs(argv);
  const which = flags.get("renderer") ?? "all";
  const renderers: RendererId[] = which === "all" ? ["three", "sample"] : which === "three" || which === "sample" ? [which] : [];
  if (!renderers.length) {
    console.error(`unknown --renderer "${which}" (three|sample|all)`);
    return 2;
  }
  const outDir = path.resolve(flags.get("out") ?? "reports/render");
  const goldens = flags.get("goldens") ? path.resolve(flags.get("goldens")!) : undefined;
  const features = flags.get("feature");
  const q = queryFromParams((k) => (k === "feature" && features ? [features] : k === "format" ? ["embedded"] : []));
  const suite = generateSuite(q);
  const expected = loadExpected(JSON.parse(fs.readFileSync(path.join(root, "expected-failures.json"), "utf8")));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const server = await startPageServer();
  const browser = await launch();
  const results: Result[] = [];
  const infos: Record<string, string> = {};
  const goldenFiles = new Map<string, Uint8Array>();
  try {
    for (const rid of renderers) {
      const page = await openRenderer(browser, server.url, rid);
      for (const t of suite.tests) {
        const file = t.files["glTF-Embedded"];
        if (!file) {
          results.push({ renderer: rid, test: t.name, feature: t.featureId, layout: t.layout, status: "skipped", note: "no glTF-Embedded variant" });
          continue;
        }
        const json = JSON.parse(new TextDecoder().decode(suite.files.get(file)!));
        const feature = getFeature(t.featureId)!;
        const jobs: { mutant?: string; json: object | undefined; note?: string }[] = [{ json }];
        for (const m of t.mutants) {
          const def = feature.mutants?.find((x) => x.id === m.id);
          const mutated = def ? applyMutant(json, def, t.params) : undefined;
          jobs.push({ mutant: m.id, json: mutated, note: mutated ? undefined : "no JSON rewrite (evaluator-only mutant)" });
        }
        for (const job of jobs) {
          const base: Result = { renderer: rid, test: t.name, feature: t.featureId, layout: t.layout, mutant: job.mutant, status: "info" };
          if (!job.json) {
            results.push({ ...base, status: "skipped", note: job.note });
            continue;
          }
          const res = await renderOne(page, rid, t, job.json, base, infos);
          const exp = findExpected(expected, rid, t, job.mutant);
          if (exp) {
            if (isFailure(res.result.status)) res.result = { ...res.result, status: "xfail", note: exp.reason };
            else if (res.result.status === "pass" || res.result.status === "caught") res.result = { ...res.result, status: "xpass", note: `expected failure now passes: ${exp.reason}` };
          }
          results.push(res.result);
          if (res.png) {
            const rel = `images/${rid}/${t.name}${job.mutant ? `.${job.mutant}` : ""}.png`;
            fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
            fs.writeFileSync(path.join(outDir, rel), res.png);
            res.result.image = rel;
            if (goldens && rid === (renderers.includes("three") ? "three" : renderers[0])) {
              const g = `${t.group}/${t.name}/screenshot/${job.mutant ? `fail-${job.mutant}` : "screenshot"}.png`;
              goldenFiles.set(g, res.png);
              res.result.golden = g;
            }
          }
        }
        process.stdout.write(`\r${rid}: ${t.name}                    `);
      }
      process.stdout.write("\n");
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const summaries = Object.fromEntries(renderers.map((r) => [r, summarise(results, r, infos[r] ?? r)]));
  fs.writeFileSync(path.join(outDir, "report.json"), reportJson(results, summaries));
  fs.writeFileSync(path.join(outDir, "report.md"), reportMd(results, summaries));
  fs.writeFileSync(path.join(outDir, "index.html"), reportHtml(results, summaries));
  // README rows carry every format's links, so use the unrestricted manifest (the render suite only built Embedded).
  if (goldens) writeGoldens(goldens, goldenFiles, manifestFor({ features: features ? features.split(",") : undefined }));

  for (const [r, s] of Object.entries(summaries)) console.log(`${r} (${s.info}): real ${JSON.stringify(s.real)}; mutants ${JSON.stringify(s.mutants)}; weak ${s.weak}`);
  const bad = results.filter((r) => isFailure(r.status));
  for (const r of bad.slice(0, 40)) console.log(`UNEXPECTED ${r.renderer} ${r.test} ${r.mutant ?? "(real)"}: ${r.status} ${r.note ?? ""}`);
  if (bad.length > 40) console.log(`... and ${bad.length - 40} more (see ${path.join(outDir, "report.md")})`);
  console.log(`report: ${path.relative(process.cwd(), outDir)}/report.{json,md}; ${bad.length} unexpected failure(s)`);
  return bad.length ? 1 : 0;
}

async function renderOne(
  page: RendererPage, rid: RendererId, t: ManifestEntry, json: Record<string, any>, base: Result, infos: Record<string, string>
): Promise<{ result: Result; png?: Uint8Array }> {
  const cam = fitCamera(t.bounds);
  const size = imageSize(cam, t.layout === "sheet" ? SHEET_WIDTH : CELL_WIDTH);
  const zTop = Math.max(0, t.bounds.max[2], ...t.markers.map((m) => m.box.max[2]));
  const doc = structuredClone(json);
  if (rid === "sample") injectCamera(doc, cam, zTop);
  try {
    const out = await page.render({ gltf: JSON.stringify(doc), width: size.width, height: size.height, camera: cam });
    infos[rid] = out.info;
    const px: Pixels = { width: size.width, height: size.height, data: out.rgba };
    if (out.rgba.length !== size.width * size.height * 4) throw new Error(`readback size ${out.rgba.length} != ${size.width}x${size.height}x4`);
    const stats = assetStats(px, size, cam, t.markers);
    const log = page.drainLog();
    if (base.mutant) {
      const v = judgeMutant(stats);
      const strong = stats.some((s) => isAsserted(s) && markerCatches(s) && (s.oracle === "comparePair" || s.fRed >= (s.mode === "points" ? THRESHOLDS.pointsRedMin : THRESHOLDS.mutantRedMin)));
      const status: Status = v === "caught" ? "caught" : v === "missed" ? "missed" : "info";
      const keep = stats.filter((s) => isAsserted(s)).sort((a, b) => b.fRed - a.fRed);
      return { png: out.png, result: { ...base, status, strength: v === "caught" ? (strong ? "strong" : "weak") : undefined, markers: (strong ? keep.slice(0, 1) : keep).map(slim) } };
    }
    const v = judgeReal(stats);
    return { png: out.png, result: { ...base, status: v, markers: stats.map(slim), note: log.length ? `console: ${log[0].slice(0, 200)}` : undefined } };
  } catch (e) {
    page.drainLog();
    const note = String((e as Error).message ?? e).split("\n")[0].replace(/^page\.evaluate: /, "").slice(0, 300);
    // A corrupted (mutated) asset that the renderer cannot load or that crashes it is not an oracle failure; a real asset that does not render is.
    return base.mutant
      ? { result: { ...base, status: "skipped", note: `mutant asset not renderable: ${note}` } }
      : { result: { ...base, status: "error", note } };
  }
}

/** Write screenshots into the generated tree layout (`<Group>/<Name>/screenshot/...`) and refresh group READMEs. */
function writeGoldens(dir: string, files: Map<string, Uint8Array>, tests: ManifestEntry[]): void {
  for (const [rel, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), bytes);
  }
  // READMEs with thumbnails, only where the tree holds the assets (a generated Output/Positive or the site's assets/).
  const shots = new Set([...files.keys()].map((r) => `Positive/${r}`));
  for (const group of new Set(tests.map((t) => t.group))) {
    const rows = tests.filter((t) => t.group === group);
    if (!fs.existsSync(path.join(dir, group, rows[0].name))) continue;
    const f = getFeature(rows[0].featureId)!;
    fs.writeFileSync(path.join(dir, group, "README.md"), groupReadme(group, f.summary, f.axes.map((a) => a.name), rows, shots));
  }
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
