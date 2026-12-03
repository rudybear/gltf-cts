/**
 * Compile the GIscript test sources (interactivity/tests/*.ts, the owner's KHR_interactivity <-> TypeScript toolchain, vendored
 * tarballs @gltfi/parse-ts + @gltfi/ir + @gltfi/verify) into committed behaviour-graph JSON under src/features/interactivity/graphs/.
 * The browser-safe generator only reads that JSON.
 *
 *   pnpm interactivity:compile            write the graphs
 *   pnpm interactivity:compile --check    exit 1 when a committed graph differs from its source (CI)
 */
import fs from "node:fs";
import path from "node:path";
import { exportGraph } from "@gltfi/ir";
import { parseModule } from "@gltfi/parse-ts";
import { validateGraph, type VGraph } from "@gltfi/verify";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const SRC_DIR = path.join(root, "interactivity/tests");
export const OUT_DIR = path.join(root, "src/features/interactivity/graphs");

export function compileSource(code: string): { graph: unknown; problems: string[] } {
  const problems: string[] = [];
  const { module, diagnostics } = parseModule(code);
  for (const d of diagnostics) if (d.severity === "error") problems.push(`${d.code} line ${d.line}: ${d.message}`);
  if (problems.length) return { graph: undefined, problems };
  const { graph, diagnostics: ed } = exportGraph(module);
  for (const d of ed) if (d.severity === "error") problems.push(`${d.code}: ${d.message}`);
  const v = validateGraph(graph as unknown as VGraph);
  if (!v.ok) for (const d of v.diagnostics) if (d.severity === "error") problems.push(`${d.code}: ${d.message}`);
  return { graph, problems };
}

export const graphText = (graph: unknown): string => JSON.stringify(graph, null, 1) + "\n";

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const check = process.argv.includes("--check");
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let stale = 0;
  for (const f of fs.readdirSync(SRC_DIR).filter((x) => x.endsWith(".ts")).sort()) {
    const { graph, problems } = compileSource(fs.readFileSync(path.join(SRC_DIR, f), "utf8"));
    if (problems.length) {
      console.error(`${f}:\n  ${problems.join("\n  ")}`);
      process.exit(1);
    }
    const out = path.join(OUT_DIR, f.replace(/\.ts$/, ".json"));
    const text = graphText(graph);
    if (check) {
      if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== text) {
        console.error(`stale: ${path.relative(root, out)} (run pnpm interactivity:compile)`);
        stale++;
      }
    } else fs.writeFileSync(out, text);
  }
  if (stale) process.exit(1);
  console.log(check ? "interactivity graphs are up to date" : "interactivity graphs written");
}
