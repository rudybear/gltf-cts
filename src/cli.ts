#!/usr/bin/env node
import path from "node:path";
import { describeFeature, generateSuite, queryFromParams, type Query } from "./core";
import { buildCoverage, coverageMarkdown, filterReport } from "./coverage";
import { listFeatures } from "./features/registry";
import { detectScreenshots, diffCount, diffTree, isScreenshot, readTree, writeTree } from "./node/disk";
import { QueryError } from "./permute";
import { listen } from "./server";
import { acceptedIssue, validateTree } from "./validate";
import fs from "node:fs";

const USAGE = `gltf-cts <command>

  list                                   features, axes, counts (full vs pairwise)
  generate [options]                     write the test tree
  check [--out DIR] [options]            determinism self-check (generate twice in memory);
                                         with --out also verify the tree on disk (stale/missing/extra)
  coverage [--extension core|KHR_x] [--format md|json]
                                         spec-coverage matrix: core glTF 2.0 + every KHR extension (items x status);
                                         --extension restricts it to one (e.g. KHR_texture_transform, KHR_interactivity)
  validate [DIR]                         run gltf-validator on every .gltf/.glb (default Output)
  serve [--port 8090] [--host 127.0.0.1] on-demand HTTP server

options: --feature ID[,ID] --where axis=v1,v2[;axis2=v] --coverage full|pairwise
         --format glb,gltf,embedded --layout cells,sheet --out DIR (default Output)`;

interface Args {
  cmd: string;
  flags: Map<string, string[]>;
  pos: string[];
}
function parseArgs(argv: string[]): Args {
  const [cmd = "help", ...rest] = argv;
  const flags = new Map<string, string[]>();
  const pos: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      const val = eq > 0 ? a.slice(eq + 1) : rest[i + 1] !== undefined && !rest[i + 1].startsWith("--") ? rest[++i] : "true";
      flags.set(key, [...(flags.get(key) ?? []), val]);
    } else pos.push(a);
  }
  return { cmd, flags, pos };
}

const queryOf = (a: Args): Query => queryFromParams((k) => a.flags.get(k) ?? []);
const outDir = (a: Args) => path.resolve(a.flags.get("out")?.[0] ?? "Output");

function cmdList(): void {
  for (const f of listFeatures()) {
    const d = describeFeature(f);
    console.log(`${d.id}  (${d.group}, oracle=${d.oracle})`);
    console.log(`  ${d.summary}`);
    for (const a of d.axes) console.log(`  axis ${a.name}: ${a.values.join(" | ")}`);
    console.log(`  counts: cartesian=${d.counts.cartesian} valid/full=${d.counts.full} pairwise=${d.counts.pairwise}`);
    console.log(`  mutants: ${d.mutants.map((m) => m.id).join(", ") || "-"}`);
  }
}

function cmdGenerate(a: Args): void {
  const dir = outDir(a);
  const { files, tests } = generateSuite({ ...queryOf(a), screenshots: detectScreenshots(dir) });
  writeTree(dir, files);
  console.log(`wrote ${files.size} files (${tests.length} assets) to ${path.relative(process.cwd(), dir) || "."}`);
}

function cmdCheck(a: Args): number {
  // rendered screenshots in the checked tree are not generator output: READMEs link them, the PNGs themselves are ignored
  const q: Query = { ...queryOf(a), screenshots: a.flags.has("out") ? detectScreenshots(outDir(a)) : undefined };
  const one = generateSuite(q).files;
  const two = generateSuite(q).files;
  const self = diffTree(one, two);
  if (diffCount(self)) {
    console.error(`NOT deterministic: ${[...self.stale, ...self.missing, ...self.extra].join(", ")}`);
    return 1;
  }
  console.log(`deterministic: two in-memory generations are byte-identical (${one.size} files)`);
  if (a.flags.has("out")) {
    const dir = outDir(a);
    const onDisk = readTree(dir);
    for (const rel of [...onDisk.keys()]) if (isScreenshot(rel)) onDisk.delete(rel);
    const d = diffTree(one, onDisk);
    for (const [label, list] of [["stale", d.stale], ["missing", d.missing], ["extra", d.extra]] as const)
      for (const rel of list.slice(0, 20)) console.error(`${label}: ${rel}`);
    if (diffCount(d)) {
      console.error(`${dir} differs: ${d.stale.length} stale, ${d.missing.length} missing, ${d.extra.length} extra`);
      return 1;
    }
    console.log(`${dir} matches the generated tree`);
  }
  return 0;
}

async function cmdValidate(a: Args): Promise<number> {
  const dir = path.resolve(a.pos[0] ?? "Output");
  if (!fs.existsSync(dir)) {
    console.error(`no such directory: ${dir}`);
    return 1;
  }
  const results = await validateTree(readTree(dir));
  let errors = 0;
  let warnings = 0;
  let accepted = 0;
  for (const r of results) {
    for (const [sev, list] of [["ERROR", r.errors], ["WARNING", r.warnings], ["INFO", r.infos]] as const)
      for (const m of list) {
        const why = sev === "INFO" ? undefined : acceptedIssue(r.name, m);
        if (why) accepted++;
        else if (sev === "ERROR") errors++;
        else if (sev === "WARNING") warnings++;
        console.log(`${why ? `ACCEPTED-${sev}` : sev} ${r.name} ${m.code} ${m.pointer ?? ""} ${m.message}${why ? ` [${why}]` : ""}`);
      }
  }
  console.log(`validated ${results.length} assets: ${errors} errors, ${warnings} warnings (${accepted} documented validator limitations accepted, see acceptedIssue in src/validate.ts)`);
  return errors > 0 || results.length === 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const a = parseArgs(process.argv.slice(2));
  try {
    switch (a.cmd) {
      case "list": cmdList(); return 0;
      case "generate": cmdGenerate(a); return 0;
      case "check": return cmdCheck(a);
      case "coverage": {
        const fmt = a.flags.get("format")?.[0] ?? "md";
        if (fmt !== "md" && fmt !== "json") throw new QueryError(`unknown format "${fmt}"`, { formats: ["md", "json"] });
        // wait for the flush: process.exit() right after an async pipe write would truncate large output
        const ext = a.flags.get("extension")?.[0];
        let report = buildCoverage();
        if (ext) {
          try { report = filterReport(report, ext); } catch (e) { throw new QueryError((e as Error).message, { extensions: ["core", ...report.extensions.map((x) => x.id)] }); }
        }
        await new Promise<void>((done) => process.stdout.write(fmt === "json" ? JSON.stringify(report, null, 2) + "\n" : coverageMarkdown(report) + "\n", () => done()));
        return 0;
      }
      case "validate": return await cmdValidate(a);
      case "serve": {
        const port = Number(a.flags.get("port")?.[0] ?? 8090);
        const host = a.flags.get("host")?.[0] ?? "127.0.0.1";
        const server = await listen({ port, host });
        const addr = server.address();
        console.log(`gltf-cts serving on http://${host}:${typeof addr === "object" && addr ? addr.port : port}/`);
        return -1; // keep running
      }
      default:
        console.log(USAGE);
        return a.cmd === "help" || a.cmd === "--help" ? 0 : 2;
    }
  } catch (e) {
    if (e instanceof QueryError) {
      console.error(`error: ${e.message}${e.detail ? " " + JSON.stringify(e.detail) : ""}`);
      return 2;
    }
    throw e;
  }
}

main().then((code) => {
  if (code >= 0) process.exit(code);
});
