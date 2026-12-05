/**
 * `pnpm render [--renderer three|sample|babylon|all] [--shard i/n] [--matrix-coverage full|pairwise] [--matrix-axes all] [--feature id[,id]] [--where axis=v1,v2;axis2=v] [--out DIR] [--goldens DIR]`
 * Renders every manifest test (and every renderable mutant) in headless Chromium, checks the markers, writes
 * report.json / report.md (+ every render as a PNG) to --out (default reports/render), and optionally goldens.
 */
import fs from "node:fs";
import path from "node:path";
import { widenMatrixAxes } from "../src/features/matrix";
import { buildCellAsset, generateSuite, manifestFor, planTests, queryFromParams } from "../src/core";
import { type ManifestEntry } from "../src/emit";
import { getFeature } from "../src/features/registry";
import { assetStats, redFraction, judgeMutant, judgeReal, markerCatches, isAsserted, type MarkerStats, type Pixels } from "./classify";
import { markerAt } from "../src/oracle/types";
import { RGBAImage } from "../src/raster/image";
import { encodePng } from "../src/raster/png";
import { fitCamera, imageSize } from "./camera";
import { CELL_WIDTH, SHEET_WIDTH } from "../src/oracle/frontview";
import { launch, openRenderer, type RendererPage } from "./browser";
import { loadExpected, findExpected } from "./expected";
import { applyMutant, applyMutantGlb, injectCamera, injectCameraGlb } from "./mutate";
import { goldenSummary, isFailure, reportHtml, reportJson, reportMd, slim, summarise, type Result, type Status } from "./report";
import { chooseGoldens, writeGoldens } from "./goldens";
import { startPageServer, type PageServer } from "./server";
import { THRESHOLDS } from "./thresholds";

/**
 * Per-run context of the external-file and raw-JSON tests: the page server that serves a test's directory (`FeatureModule.external`), the output tree, and
 * the text serializers of tests whose JSON text carries raw forms (`FeatureModule.rawJson`: `4.0`, duplicate keys).
 */
const ctx: { server?: PageServer; files?: Map<string, Uint8Array>; raw: Map<string, (j: object) => string> } = { raw: new Map() };

type RendererId = "three" | "sample" | "babylon";
const ALL: RendererId[] = ["three", "sample", "babylon"];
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

/**
 * Estimated render cost of a test: renders (the real asset + each mutant) x sample times, weighted up for interactivity
 * assets (graph ticking, and real-time pacing on the Sample Renderer) and for sheets.
 */
export function testCost(t: { mutants: unknown[]; times?: number[]; interactivity?: { duration: number }; layout?: string }): number {
  const renders = 1 + t.mutants.length;
  const perRender = Math.max(1, t.times?.length ?? 1) * (t.interactivity ? 4 + 8 * t.interactivity.duration : 1) * (t.layout === "sheet" ? 3 : 1);
  return renders * perRender;
}

/** Deterministic cost-balanced split (greedy longest-processing-time): shard `i` of `n`, in the original test order. */
export function shardTests<T extends { name: string; mutants: unknown[]; times?: number[]; interactivity?: { duration: number }; layout?: string }>(
  tests: T[], shard: { i: number; n: number }
): T[] {
  const order = tests.map((t, idx) => ({ idx, cost: testCost(t), name: t.name }))
    .sort((a, b) => b.cost - a.cost || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.idx - b.idx));
  const load = new Array(shard.n).fill(0);
  const owner = new Array<number>(tests.length);
  for (const o of order) {
    let best = 0;
    for (let k = 1; k < shard.n; k++) if (load[k] < load[best]) best = k;
    load[best] += o.cost;
    owner[o.idx] = best;
  }
  return tests.filter((_, idx) => owner[idx] === shard.i - 1);
}

/** `--shard i/n`: deterministic cost-balanced split of the (stably ordered) test list; undefined = no sharding, null = malformed. */
export function parseShard(v: string | undefined): { i: number; n: number } | undefined | null {
  if (v === undefined) return undefined;
  const m = /^(\d+)\/(\d+)$/.exec(v);
  if (!m) return null;
  const i = Number(m[1]), n = Number(m[2]);
  return i >= 1 && i <= n ? { i, n } : null;
}


export async function main(argv: string[]): Promise<number> {
  const flags = parseArgs(argv);
  const which = flags.get("renderer") ?? "all";
  const renderers: RendererId[] = which === "all" ? ALL : (ALL as string[]).includes(which) ? [which as RendererId] : [];
  if (!renderers.length) {
    console.error(`unknown --renderer "${which}" (three|sample|babylon|all)`);
    return 2;
  }
  if (flags.get("matrix-axes") === "all") widenMatrixAxes(); // the nightly run: every trigger / value class of every matrix family (before anything reads the registry)
  else if (flags.get("matrix-axes") !== undefined) {
    console.error(`unknown --matrix-axes "${flags.get("matrix-axes")}" (all)`);
    return 2;
  }
  const outDir = path.resolve(flags.get("out") ?? "reports/render");
  const goldens = flags.get("goldens") ? path.resolve(flags.get("goldens")!) : undefined;
  const features = flags.get("feature");
  const where = flags.get("where");
  const q = queryFromParams((k) => (k === "feature" && features ? [features] : k === "format" ? ["embedded", "glb", "gltf"] : k === "where" && where ? [where] : []));
  // the property x writer matrix: `pairwise` (every push: the pairwise set plus the hosted examples) or `full` (the nightly run); every other module is always full
  const matrixCov = flags.get("matrix-coverage");
  if (matrixCov !== undefined && matrixCov !== "full" && matrixCov !== "pairwise") {
    console.error(`unknown --matrix-coverage "${matrixCov}" (full|pairwise)`);
    return 2;
  }
  if (matrixCov) q.matrixCoverage = matrixCov;
  const suite = generateSuite(q);
  ctx.files = suite.files;
  const shard = parseShard(flags.get("shard"));
  if (shard === null) {
    console.error(`bad --shard "${flags.get("shard")}" (expected i/n, 1 <= i <= n)`);
    return 2;
  }
  if (shard) suite.tests = shardTests(suite.tests, shard);
  const expected = loadExpected(JSON.parse(fs.readFileSync(path.join(root, "expected-failures.json"), "utf8")));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const server = await startPageServer();
  ctx.server = server;
  const browser = await launch();
  const results: Result[] = [];
  const infos: Record<string, string> = {};
  const goldenFiles = new Map<string, Uint8Array>();
  try {
    for (const rid of renderers) {
      const t0 = Date.now();
      const page = await openRenderer(browser, server.url, rid);
      for (const t of suite.tests) {
        // the rendition the harness loads: the GLB (container tests), the main file of the external-file directory, or the self-contained embedded glTF
        const mainFmt = t.external ?? (t.container === "glb" ? "glTF-Binary" : "glTF-Embedded");
        const glbTest = mainFmt === "glTF-Binary";
        const file = t.files[mainFmt];
        if (!file) {
          results.push({ renderer: rid, test: t.name, feature: t.featureId, layout: t.layout, status: "skipped", note: `no ${mainFmt} variant` });
          continue;
        }
        const bytes = suite.files.get(file)!;
        let json = glbTest ? undefined : JSON.parse(new TextDecoder().decode(bytes));
        if (t.rawJson && !glbTest) {
          // the file's text has raw forms JSON.parse would lose: regenerate the document's JSON (before the text rewrite) and keep its serializer
          const plan = planTests({ features: [t.featureId] }).find((p) => p.name === t.name)!;
          const doc = buildCellAsset(plan).doc;
          doc.finish("glTF-Embedded", t.name);
          json = doc.lastJson;
          ctx.raw.set(t.name, (j) => new TextDecoder().decode(doc.serialize(j, true)));
        }
        const feature = getFeature(t.featureId)!;
        const jobs: { mutant?: string; json: object | undefined; glb?: Uint8Array; note?: string }[] = [glbTest ? { json: undefined, glb: bytes } : { json }];
        for (const m of t.mutants) {
          const def = feature.mutants?.find((x) => x.id === m.id);
          if (glbTest) {
            const mutated = def ? applyMutantGlb(bytes, def, t.params) : undefined;
            jobs.push({ mutant: m.id, json: undefined, glb: mutated, note: mutated ? undefined : "no GLB rewrite (evaluator-only mutant)" });
            continue;
          }
          const mutated = def ? applyMutant(json, def, t.params) : undefined;
          jobs.push({ mutant: m.id, json: mutated, note: mutated ? undefined : "no JSON rewrite (evaluator-only mutant)" });
        }
        for (const job of jobs) {
          const base: Result = { renderer: rid, test: t.name, feature: t.featureId, layout: t.layout, mutant: job.mutant, status: "info" };
          if (!job.json && !job.glb) {
            results.push({ ...base, status: "skipped", note: job.note });
            continue;
          }
          const res = await renderTimes(page, rid, t, job.json ?? job.glb!, base, infos);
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
            if (res.strip) {
              const sp = `images/${rid}/${t.name}${job.mutant ? `.${job.mutant}` : ""}.strip.png`;
              fs.writeFileSync(path.join(outDir, sp), res.strip);
            }
            if (goldens) {
              // every renderer contributes candidates (keyed `<renderer>/<path>`); the reference renderer is chosen per test afterwards
              const g = `${t.group}/${t.name}/screenshot/${job.mutant ? `fail-${job.mutant}` : "screenshot"}.png`;
              goldenFiles.set(`${rid}/${g}`, res.png);
              // animated tests: the t = 0 screenshot above plus a strip of up to 4 frames (reference viewers show the motion)
              if (res.strip && !job.mutant) goldenFiles.set(`${rid}/${t.group}/${t.name}/screenshot/strip.png`, res.strip);
              res.result.golden = g;
            }
          }
        }
        // a TTY gets one rewriting status line; CI logs get one line per test with the elapsed time, so a slow or hung test is visible
        if (process.stdout.isTTY) process.stdout.write(`\r${rid}: ${t.name}                    `);
        else console.log(`${rid}: ${t.name} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
      }
      process.stdout.write("\n");
      console.log(`${rid}: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const summaries = Object.fromEntries(renderers.map((r) => [r, summarise(results, r, infos[r] ?? r)]));
  let finalResults = results;
  let goldenSum: ReturnType<typeof goldenSummary> | undefined;
  if (goldens && shard) {
    // a shard only offers candidates (`<goldens>/<renderer>/...`); `pnpm render:merge` chooses the reference renderer per test
    writeGoldens(goldens, goldenFiles, []);
  } else if (goldens) {
    const choice = chooseGoldens(results, goldenFiles);
    finalResults = choice.results;
    goldenSum = goldenSummary(choice.sources, choice.missing);
    // README rows carry every format's links, so use the unrestricted manifest (the render suite only built Embedded).
    writeGoldens(goldens, choice.files, manifestFor({ features: features ? features.split(",") : undefined }), choice.sources);
    console.log(`goldens: ${choice.files.size} file(s); sources ${JSON.stringify(goldenSum.counts)}; ${choice.missing.length} test(s) with no reference screenshot`);
    for (const m of choice.missing) console.log(`NO REFERENCE SCREENSHOT ${m.test}: ${m.reason}`);
  }
  fs.writeFileSync(path.join(outDir, "report.json"), reportJson(finalResults, summaries, goldenSum));
  fs.writeFileSync(path.join(outDir, "report.md"), reportMd(finalResults, summaries, goldenSum));
  fs.writeFileSync(path.join(outDir, "index.html"), reportHtml(finalResults, summaries));

  for (const [r, s] of Object.entries(summaries)) console.log(`${r} (${s.info}): real ${JSON.stringify(s.real)}; mutants ${JSON.stringify(s.mutants)}; weak ${s.weak}`);
  const bad = results.filter((r) => isFailure(r.status));
  for (const r of bad.slice(0, 40)) console.log(`UNEXPECTED ${r.renderer} ${r.test} ${r.mutant ?? "(real)"}: ${r.status} ${r.note ?? ""}`);
  if (bad.length > 40) console.log(`... and ${bad.length - 40} more (see ${path.join(outDir, "report.md")})`);
  console.log(`report: ${path.relative(process.cwd(), outDir)}/report.{json,md}; ${bad.length} unexpected failure(s)`);
  return bad.length ? 1 : 0;
}

/** One time of a test (or the static pose when `time` is undefined). */
interface Shot { result: Result; png?: Uint8Array; rgba?: Uint8Array; size?: { width: number; height: number }; stats?: MarkerStats[] }

async function renderOne(
  page: RendererPage, rid: RendererId, t: ManifestEntry, input: Record<string, any> | Uint8Array, base: Result, infos: Record<string, string>, time?: number
): Promise<Shot> {
  const cam = fitCamera(t.bounds);
  // Camera tests render THROUGH the asset's own camera at the viewport the oracle assumes; every other test through the fixed front camera.
  const viaAsset = t.assetCamera !== undefined && !!t.viewport;
  const size = viaAsset ? t.viewport! : imageSize(cam, t.pixelWidth ?? (t.layout === "sheet" ? SHEET_WIDTH : CELL_WIDTH));
  // animated markers carry one frame (box + sample points) per sample time
  const markers = time === undefined ? t.markers : t.markers.map((m) => markerAt(m, time));
  const zTop = Math.max(0, t.bounds.max[2], ...t.markers.flatMap((m) => [m.box.max[2], ...(m.timed ?? []).map((f) => f.box.max[2])]));
  const isGlb = input instanceof Uint8Array;
  const lighting = t.lighting ? { lighting: t.lighting } : {};
  let payload: { gltf: string; glb?: string; url?: string };
  let mount: { release(): void } | undefined;
  if (isGlb) payload = { gltf: "", glb: Buffer.from(rid === "sample" && !viaAsset ? injectCameraGlb(input, cam, zTop) : input).toString("base64") };
  else {
    const doc = structuredClone(input);
    if (rid === "sample" && !viaAsset) injectCamera(doc, cam, zTop);
    payload = { gltf: (ctx.raw.get(t.name) ?? JSON.stringify)(doc) };
  }
  if (t.external) {
    // the whole directory of the external-file rendition is served; the main file is this job's (mutated / camera-injected) bytes
    const mainPath = t.files[t.external]!;
    const dir = mainPath.slice(0, mainPath.lastIndexOf("/") + 1);
    const served = new Map<string, Uint8Array>();
    for (const [rel, b] of ctx.files!) if (rel.startsWith(dir)) served.set(rel.slice(dir.length), b);
    const mainName = mainPath.slice(dir.length);
    served.set(mainName, isGlb ? Buffer.from(payload.glb!, "base64") : new TextEncoder().encode(payload.gltf));
    const m = ctx.server!.mount(served);
    mount = m;
    payload = { gltf: "", url: m.url + encodeURIComponent(mainName) };
  }
  try {
    const out = await page.render({ ...payload, width: size.width, height: size.height, camera: cam, ...lighting, ...(t.interactivity ? { interactivity: { duration: t.interactivity.duration, tickHz: t.interactivity.tickHz }, ...(t.interactivity.input?.length ? { input: t.interactivity.input } : {}) } : {}), ...(t.variant !== undefined ? { variant: t.variant } : {}), ...(viaAsset ? { assetCamera: t.assetCamera } : {}), ...(time !== undefined ? { time } : {}) }, { retry: !base.mutant });
    mount?.release();
    infos[rid] = out.info;
    base.retries = out.retries || undefined;
    const px: Pixels = { width: size.width, height: size.height, data: out.rgba };
    if (out.rgba.length !== size.width * size.height * 4) throw new Error(`readback size ${out.rgba.length} != ${size.width}x${size.height}x4`);
    const stats = assetStats(px, size, cam, markers);
    const log = page.drainLog();
    if (base.mutant) {
      const v = judgeMutant(stats);
      const strong = stats.some((s) => isAsserted(s) && markerCatches(s) && (s.oracle === "comparePair" || s.oracle === "mustDiffer" || s.fRed >= (s.mode === "points" ? THRESHOLDS.pointsRedMin : THRESHOLDS.mutantRedMin)));
      const status: Status = v === "caught" ? "caught" : v === "missed" ? "missed" : "info";
      // a strong mutant keeps its reddest marker only, except in the property x writer matrix: the pair guard (harness/matrixPairs.ts) needs the red X of EVERY cell a writer mutant changes
      const keep = stats.filter((s) => isAsserted(s)).sort((a, b) => b.fRed - a.fRed);
      return { png: out.png, rgba: out.rgba, size, stats, result: { ...base, status, strength: v === "caught" ? (strong ? "strong" : "weak") : undefined, markers: (strong && !base.feature.startsWith("matrix.") ? keep.slice(0, 1) : keep).map(slim) } };
    }
    let v: Status = judgeReal(stats);
    let note = log.length ? `console: ${log[0].slice(0, 200)}` : undefined;
    // Red means FAIL in this suite: a passing real render must not show red anywhere (mustRefuse assets are exempt).
    if (v === "pass" && !t.markers.some((m) => m.oracle === "mustRefuse")) {
      const red = redFraction(px);
      if (red > THRESHOLDS.frameRedMax) { v = "fail"; note = `red visible in a passing render (${(red * 100).toFixed(2)}% of the frame)`; }
    }
    return { png: out.png, rgba: out.rgba, size, stats, result: { ...base, status: v, markers: stats.map(slim), note } };
  } catch (e) {
    mount?.release();
    if ((e as { fatal?: boolean }).fatal) throw e;
    page.drainLog();
    base.retries = (e as { retries?: number }).retries || undefined;
    const note = String((e as Error).message ?? e).split("\n")[0].replace(/^page\.evaluate: /, "").slice(0, 300);
    // mustRefuse: a valid asset that requires something unknown; failing to load IS the correct behaviour.
    if (!base.mutant && t.markers.some((m) => m.oracle === "mustRefuse")) return { result: { ...base, status: "pass", note: `refused to load: ${note}` } };
    // A corrupted (mutated) asset that the renderer cannot load or that crashes it is not an oracle failure; a real asset that does not render is.
    return base.mutant
      ? { result: { ...base, status: "skipped", note: `mutant asset not renderable: ${note}` } }
      : { result: { ...base, status: "error", note } };
  }
}

/** Frames side by side (at most 4, evenly picked) as one PNG. */
function stripOf(frames: { rgba: Uint8Array; size: { width: number; height: number } }[]): Uint8Array {
  const pick = frames.length <= 4 ? frames : [0, 1, 2, 3].map((i) => frames[Math.round((i * (frames.length - 1)) / 3)]);
  const { width, height } = pick[0].size;
  const img = new RGBAImage(width * pick.length, height);
  pick.forEach((f, k) => {
    for (let y = 0; y < height; y++) img.data.set(f.rgba.subarray(y * width * 4, (y + 1) * width * 4), (y * img.width + k * width) * 4);
  });
  return encodePng(img);
}

/**
 * A test at every sample time of its manifest entry (animated tests: `times`; static tests: one render). The real
 * asset must pass at ALL times; a mutant is caught when ANY time catches it. The reported image is the first time's
 * (the failing frame for a caught mutant); animated real assets also get a strip of frames.
 */
async function renderTimes(
  page: RendererPage, rid: RendererId, t: ManifestEntry, json: Record<string, any> | Uint8Array, base: Result, infos: Record<string, string>
): Promise<{ result: Result; png?: Uint8Array; strip?: Uint8Array }> {
  if (!t.times?.length) {
    const r = await renderOne(page, rid, t, json, base, infos);
    return { result: r.result, png: r.png };
  }
  const shots: Shot[] = [];
  for (const time of t.times) {
    const r = await renderOne(page, rid, t, json, { ...base }, infos, time);
    if (r.result.status === "error" || r.result.status === "skipped") return { result: { ...r.result, note: `t=${time}: ${r.result.note ?? ""}` } };
    shots.push(r);
  }
  const strip = shots.every((s) => s.rgba) && !base.mutant ? stripOf(shots.map((s) => ({ rgba: s.rgba!, size: s.size! }))) : undefined;
  const at = (i: number) => `t=${t.times![i]}`;
  if (base.mutant) {
    const caught = shots.map((s, i) => ({ s, i })).filter(({ s }) => s.result.status === "caught");
    const pick = caught.sort((a, b) => (b.s.result.strength === "strong" ? 1 : 0) - (a.s.result.strength === "strong" ? 1 : 0))[0];
    if (pick) return { result: { ...pick.s.result, note: `caught at ${caught.map(({ i }) => at(i)).join(", ")}` }, png: pick.s.png };
    return { result: { ...shots[0].result, status: shots.some((s) => s.result.status === "missed") ? "missed" : "info", markers: shots[0].result.markers }, png: shots[0].png };
  }
  const bad = shots.map((s, i) => ({ s, i })).filter(({ s }) => s.result.status === "fail");
  if (bad.length) return { result: { ...bad[0].s.result, note: `fails at ${bad.map(({ i }) => at(i)).join(", ")}` }, png: bad[0].s.png, strip };
  return { result: { ...shots[0].result, status: shots.every((s) => s.result.status === "pass") ? "pass" : shots[0].result.status, note: shots.find((s) => s.result.note)?.result.note }, png: shots[0].png, strip };
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
