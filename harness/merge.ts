/**
 * `pnpm render:merge <dir>... --out DIR [--goldens DIR]`: merge partial render reports (one `pnpm render --shard` /
 * `--renderer` run each) into one report.json / report.md / index.html with summaries recomputed, the images copied
 * next to it, and (with --goldens) every `<dir>/goldens` tree copied into DIR with the group READMEs refreshed.
 * Exit code 1 on any unexpected failure, like `pnpm render`.
 */
import fs from "node:fs";
import path from "node:path";
import { manifestFor } from "../src/core";
import { writeGoldens } from "./goldens";
import { isFailure, reportHtml, reportJson, reportMd, summarise, type RendererSummary, type Result } from "./report";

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

function walk(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]));
}

export function main(argv: string[]): number {
  const dirs: string[] = [];
  let out = "reports/render", goldens: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out = argv[++i];
    else if (argv[i] === "--goldens") goldens = argv[++i];
    else dirs.push(argv[i]);
  }
  if (!dirs.length) {
    console.error("usage: pnpm render:merge <report dir>... --out DIR [--goldens DIR]");
    return 2;
  }
  const parts = dirs.map((d) => JSON.parse(fs.readFileSync(path.join(d, "report.json"), "utf8")));
  const { results, summaries } = mergeReports(parts);
  const outDir = path.resolve(out);
  const sources = dirs.map((d) => path.resolve(d)).filter((d) => d !== outDir);
  fs.mkdirSync(outDir, { recursive: true });
  for (const d of sources) if (fs.existsSync(path.join(d, "images"))) fs.cpSync(path.join(d, "images"), path.join(outDir, "images"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "report.json"), reportJson(results, summaries));
  fs.writeFileSync(path.join(outDir, "report.md"), reportMd(results, summaries));
  fs.writeFileSync(path.join(outDir, "index.html"), reportHtml(results, summaries));
  if (goldens) {
    const files = new Map<string, Uint8Array>();
    for (const d of dirs) {
      const g = path.join(d, "goldens");
      if (fs.existsSync(g)) for (const rel of walk(g)) if (rel.endsWith(".png")) files.set(rel, fs.readFileSync(path.join(g, rel)));
    }
    writeGoldens(path.resolve(goldens), files, manifestFor({}));
    console.log(`goldens: ${files.size} screenshot(s) -> ${goldens}`);
  }
  for (const [r, s] of Object.entries(summaries)) console.log(`${r} (${s.info}): real ${JSON.stringify(s.real)}; mutants ${JSON.stringify(s.mutants)}; weak ${s.weak}`);
  const bad = results.filter((r) => isFailure(r.status));
  for (const r of bad.slice(0, 40)) console.log(`UNEXPECTED ${r.renderer} ${r.test} ${r.mutant ?? "(real)"}: ${r.status} ${r.note ?? ""}`);
  const retried = results.filter((r) => r.retries);
  if (retried.length) console.log(`${retried.length} render(s) needed a renderer restart: ${retried.slice(0, 10).map((r) => `${r.renderer}/${r.test}`).join(", ")}`);
  console.log(`merged ${results.length} results from ${dirs.length} report(s); ${bad.length} unexpected failure(s)`);
  return bad.length ? 1 : 0;
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exit(main(process.argv.slice(2)));
