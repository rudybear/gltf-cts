/**
 * `pnpm render:merge <dir>... --out DIR [--goldens DIR] [--site] [--matrix-axes all]`: merge partial render reports (one `pnpm render --shard` /
 * `--renderer` run each) into one report.json / report.md / index.html with summaries recomputed, the images copied
 * next to it, and (with --goldens) every `<dir>/goldens` tree copied into DIR with the group READMEs refreshed.
 * `--site` shrinks the output for GitHub Pages: only real renders are copied (mutant links go to the golden failure shot or are dropped)
 * and every PNG written (renders, goldens) is box-downscaled to <= 256 px wide.
 * Exit code 1 on any unexpected failure, like `pnpm render`.
 */
import fs from "node:fs";
import path from "node:path";
import { manifestFor } from "../src/core";
import { buildCoverage, countsAsRed } from "../src/coverage";
import type { ManifestEntry } from "../src/emit";
import redList from "../src/coverage/red-evidence.json";
import { widenMatrixAxes } from "../src/features/matrix";
import { listFeatures } from "../src/features/registry";
import { unpublishedNames } from "../src/publish";
import { chooseGoldens, writeGoldens } from "./goldens";
import { computeEvidence, evidenceKey } from "./redEvidence";
import { matrixPairsJson, pairEvidence, pairOverclaims } from "./matrixPairs";
import { downscalePng, siteResults } from "./site";
import { goldenSummary, isFailure, reportHtml, reportJson, reportMd, summarise, type RendererSummary, type Result } from "./report";

const ORDER = ["three", "sample", "babylon"];

/** Merge results (later entries win on a duplicate renderer/test/mutant) and recompute the per-renderer summaries. */
export function mergeReports(parts: { results: Result[]; summary: Record<string, RendererSummary> }[]): { results: Result[]; summaries: Record<string, RendererSummary> } {
  const byKey = new Map<string, Result>();
  const infos: Record<string, string> = {};
  for (const p of parts) {
    for (const r of p.results) byKey.set(`${r.renderer}\0${r.test}\0${r.mutant ?? ""}`, r);
    for (const [k, v] of Object.entries(p.summary)) infos[k] = v.info;
  }
  const results = [...byKey.values()];
  const names = [...new Set(results.map((r) => r.renderer))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return { results, summaries: Object.fromEntries(names.map((n) => [n, summarise(results, n, infos[n] ?? n)])) };
}

/**
 * Red-evidence guard. Overclaims: a mutant coverage counts as red-showing that rendered in this run but never showed red in any
 * engine (new: add `notRed` to it, or regenerate src/coverage/red-evidence.json). Stale entries: listed mutants that now render red (info).
 * Mutants not rendered in this run (skipped everywhere / partial run) are ignored; with fewer than all CI engines the overclaims are reported
 * but not enforced, since the red may be shown by an engine that did not run.
 */
export function redEvidenceGuard(results: Result[], engines = ORDER): { lines: string[]; failures: number } {
  const ev = computeEvidence(results);
  const lines: string[] = [], over: string[] = [];
  const listed = redList.neverRed as Record<string, string[]>;
  for (const f of listFeatures())
    for (const m of f.mutants ?? []) {
      const k = evidenceKey(f.id, m.id);
      if (!ev.rendered.has(k)) continue;
      if (countsAsRed(f.id, m) && !ev.red.has(k)) over.push(`${f.id} ${m.id}: counted red by coverage but never rendered red in any engine`);
      else if (listed[f.id]?.includes(m.id) && ev.red.has(k)) lines.push(`RED-EVIDENCE info ${f.id} ${m.id}: now renders red, can be removed from red-evidence.json`);
    }
  const full = engines.every((e) => ev.renderers.includes(e));
  for (const o of over) lines.push(`RED-EVIDENCE ${full ? "OVERCLAIM" : "overclaim (not enforced: partial engines " + ev.renderers.join("/") + ")"} ${o}`);
  return { lines, failures: full ? over.length : 0 };
}

/**
 * The same guard one level down, for the matrix grid (`pair: <probe> x <writer>`): a proven pair needs a red X in ITS OWN cell, not only somewhere in the module (a sheet
 * holds many cells). Overclaims fail the merge with all CI engines; the fix is `pnpm red-evidence` (neverRedPairs) or a `notRed` mutant, like the module level.
 */
export function pairGuard(results: Result[], entries: ManifestEntry[], engines = ORDER): { lines: string[]; failures: number; json: string } {
  const ev = pairEvidence(results, entries, countsAsRed);
  const full = engines.every((e) => ev.renderers.includes(e));
  const over = pairOverclaims(buildCoverage().pairs, ev);
  const lines = over.map((o) => `PAIR-EVIDENCE ${full ? "OVERCLAIM" : "overclaim (not enforced: partial engines " + ev.renderers.join("/") + ")"} ${o}`);
  return { lines, failures: full ? over.length : 0, json: matrixPairsJson(ev) };
}

function walk(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]));
}

export function main(argv: string[]): number {
  const dirs: string[] = [];
  let out = "reports/render", goldens: string | undefined, site = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out = argv[++i];
    else if (argv[i] === "--goldens") goldens = argv[++i];
    else if (argv[i] === "--site") site = true;
    else if (argv[i] === "--matrix-axes") { if (argv[++i] === "all") widenMatrixAxes(); } // reports of `pnpm render --matrix-axes all` (nightly): same plans
    else dirs.push(argv[i]);
  }
  if (!dirs.length) {
    console.error("usage: pnpm render:merge <report dir>... --out DIR [--goldens DIR] [--site] [--matrix-axes all]");
    return 2;
  }
  const parts = dirs.map((d) => JSON.parse(fs.readFileSync(path.join(d, "report.json"), "utf8")));
  const { results, summaries } = mergeReports(parts);
  const outDir = path.resolve(out);
  const sources = dirs.map((d) => path.resolve(d)).filter((d) => d !== outDir);
  fs.mkdirSync(outDir, { recursive: true });
  if (!site) for (const d of sources) if (fs.existsSync(path.join(d, "images"))) fs.cpSync(path.join(d, "images"), path.join(outDir, "images"), { recursive: true });
  let finalResults = results;
  let goldenSum: ReturnType<typeof goldenSummary> | undefined;
  if (goldens) {
    // candidates are `<dir>/goldens/<renderer>/<Group>/<Name>/screenshot/*.png`; the reference renderer is chosen per test
    const files = new Map<string, Uint8Array>();
    for (const d of dirs) {
      const g = path.join(d, "goldens");
      if (fs.existsSync(g)) for (const rel of walk(g)) if (rel.endsWith(".png")) files.set(rel.split(path.sep).join("/"), fs.readFileSync(path.join(g, rel)));
    }
    // publishing tiers (FeatureModule.publish): goldens, README rows and (--site) report rows exist only for the tests the site hosts; the CI render still judged every test
    const all = manifestFor({});
    const hidden = unpublishedNames(all);
    const choice = chooseGoldens(results.filter((r) => !hidden.has(r.test)), files);
    finalResults = [...choice.results, ...results.filter((r) => hidden.has(r.test))];
    goldenSum = goldenSummary(choice.sources, choice.missing);
    const gfiles = site ? new Map([...choice.files].map(([k, v]) => [k, downscalePng(v)])) : choice.files;
    writeGoldens(path.resolve(goldens), gfiles, all.filter((t) => !hidden.has(t.name)), choice.sources);
    console.log(`goldens: ${choice.files.size} file(s) -> ${goldens}; sources ${JSON.stringify(goldenSum.counts)}; ${choice.missing.length} test(s) with no reference screenshot`);
    for (const m of choice.missing) console.log(`NO REFERENCE SCREENSHOT ${m.test}: ${m.reason}`);
  }
  if (site) {
    const goldensRel = goldens ? path.relative(outDir, path.resolve(goldens)).split(path.sep).join("/") : undefined;
    const hiddenSite = unpublishedNames(manifestFor({}));
    finalResults = finalResults.filter((r) => !hiddenSite.has(r.test));
    for (const n of Object.keys(summaries)) summaries[n] = summarise(finalResults, n, summaries[n].info);
    const sr = siteResults(finalResults, goldensRel);
    finalResults = sr.results;
    // later sources win, like cpSync would; strips exist only for animated tests
    for (const rel of new Set(sr.images))
      for (const d of sources.slice().reverse()) {
        const f = path.join(d, rel);
        if (!fs.existsSync(f)) continue;
        fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
        fs.writeFileSync(path.join(outDir, rel), downscalePng(fs.readFileSync(f)));
        break;
      }
  }
  fs.writeFileSync(path.join(outDir, "report.json"), reportJson(finalResults, summaries, goldenSum));
  fs.writeFileSync(path.join(outDir, "report.md"), reportMd(finalResults, summaries, goldenSum));
  fs.writeFileSync(path.join(outDir, "index.html"), reportHtml(finalResults, summaries));
  for (const [r, s] of Object.entries(summaries)) console.log(`${r} (${s.info}): real ${JSON.stringify(s.real)}; mutants ${JSON.stringify(s.mutants)}; weak ${s.weak}`);
  const bad = results.filter((r) => isFailure(r.status));
  for (const r of bad.slice(0, 40)) console.log(`UNEXPECTED ${r.renderer} ${r.test} ${r.mutant ?? "(real)"}: ${r.status} ${r.note ?? ""}`);
  const retried = results.filter((r) => r.retries);
  if (retried.length) console.log(`${retried.length} render(s) needed a renderer restart: ${retried.slice(0, 10).map((r) => `${r.renderer}/${r.test}`).join(", ")}`);
  const guard = redEvidenceGuard(results);
  for (const l of guard.lines) console.log(l);
  if (guard.failures) console.log(`${guard.failures} mutant(s) overclaim red; regenerate src/coverage/red-evidence.json (pnpm red-evidence) or declare notRed`);
  // the property x writer matrix: per-cell evidence for the coverage grid and the engine verdicts of every real cell (render/matrix-pairs.json, small: no images)
  let pairFailures = 0;
  const matrixIds = listFeatures().filter((f) => f.id.startsWith("matrix.")).map((f) => f.id);
  if (results.some((r) => matrixIds.includes(r.feature))) {
    const pg = pairGuard(results, manifestFor({ features: matrixIds }));
    fs.writeFileSync(path.join(outDir, "matrix-pairs.json"), pg.json);
    for (const l of pg.lines.slice(0, 40)) console.log(l);
    if (pg.failures) console.log(`${pg.failures} matrix pair(s) overclaim a red X; regenerate src/coverage/red-evidence.json (pnpm red-evidence) or declare notRed`);
    pairFailures = pg.failures;
  }
  console.log(`merged ${results.length} results from ${dirs.length} report(s); ${bad.length} unexpected failure(s)`);
  return bad.length || guard.failures || pairFailures ? 1 : 0;
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exit(main(process.argv.slice(2)));
