/**
 * `pnpm tsx scripts/matrix-tables.ts [matrix-pairs.json | URL] [--engine three|babylon|sample|all] [--expected expected-failures.json] [--no-reasons] [--max N]`
 *
 * Turns the `matrix-pairs.json` that `pnpm render:merge` writes (CI deploys it as https://rudybear.github.io/gltf-cts/render/matrix-pairs.json) into the
 * markdown of the engine reports: per engine a "Property x writer matrix" table (rows: families, columns: writers, cell: passing / total real cells) and
 * the list of failing family x writer groups with the root cause of the `expected-failures.json` entry that covers them (a RULE entry or a `featureId`
 * entry of that engine; "unexplained" when none does, which means a new regression or a missing entry).
 *
 * The data is a pass / fail count per pair `<family>|<probe template>|<writer>` and engine; a cell of a pair is one (trigger, value) real render.
 */
import fs from "node:fs";
import path from "node:path";

export type Counts = { pass: number; fail: number };
export interface PairsFile { note?: string; renderers: string[]; pairs: Record<string, Record<string, Counts>> }
export interface Entry { featureId?: string; where?: string; test?: string; mutant?: string; rule?: { feature?: string; params?: Record<string, string>; cells?: string }; reason: string }

export const WRITERS = ["static", "anim.step", "anim.linear", "anim.cubic", "anim.slerp", "ia.set", "ia.interpolate", "ia.animStart", "ia.variable"];
const ENGINE_KEY: Record<string, RegExp> = { three: /three/i, babylon: /babylon.*(?<!loader)$/i, sample: /sample/i };
export const ENGINE_NAME: Record<string, string> = { three: "three.js", babylon: "Babylon.js", sample: "Khronos Sample Renderer" };

const glob = (pat: string) => new RegExp(`^${pat.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);

/** The expected-failures entries of one engine (the `Babylon.js ... glTF loader` key is the loader's own list and never holds matrix entries). */
export function engineEntries(expected: Record<string, unknown>, engine: string): Entry[] {
  const out: Entry[] = [];
  for (const [k, v] of Object.entries(expected)) {
    if (!Array.isArray(v) || k.startsWith("_")) continue;
    if (engine === "babylon" ? /^Babylon.js \d+\.\d+\.\d+$/.test(k) : ENGINE_KEY[engine].test(k)) out.push(...(v as Entry[]));
  }
  return out;
}

/** The first rule / featureId entry that covers a failing pair of the engine (the same keys as harness/expected.ts: feature, writer, probe id; trigger / value are not in the pair key). */
export function explain(entries: Entry[], family: string, probe: string, writer: string): Entry | undefined {
  for (const e of entries) {
    if (e.mutant !== undefined && e.mutant !== "*") continue;
    if (e.test) continue;
    if (e.featureId && e.featureId !== family) continue;
    if (e.rule) {
      if (e.rule.feature && !glob(e.rule.feature).test(family)) continue;
      const w = e.rule.params?.writer;
      if (w && !glob(w).test(writer)) continue;
      if (e.rule.cells && !glob(e.rule.cells).test(probe)) continue;
    } else if (!e.featureId) continue;
    return e;
  }
  return undefined;
}

/** The reason condensed to its first sentence(s), at most `max` characters. */
export function condense(reason: string, max = 260): string {
  // rule entries start with a "Cells: ..." sentence that only lists what the rule matches: the cause follows
  const text = reason.replace(/\s+/g, " ").replace(/^Cells:[^.]*\.\s*/, "").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const dot = cut.lastIndexOf(". ");
  return (dot > 60 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, "") + " ...");
}

/** Probe template without the Object Model prefix, for narrow tables. */
export const short = (p: string): string => p.replace(/^\/materials\/\{\}\/extensions\//, "").replace(/^\/materials\/\{\}\//, "").replace(/^\/nodes\/\{\}\/extensions\//, "").replace(/^\/nodes\/\{\}\//, "nodes/").replace(/\/extensions\/KHR_texture_transform\//, "/tt.").replace(/^\/extensions\/KHR_lights_punctual\/lights\/\{\}\//, "light/").replace(/^\/cameras\/\{\}\//, "camera/");

const cellText = (c: Counts | undefined): string => (c === undefined || c.pass + c.fail === 0 ? "-" : `${c.pass}/${c.pass + c.fail}`);

export function matrixTables(file: PairsFile, expected: Record<string, unknown>, engine: string, reasons = true, maxReason = 260): string {
  const sums = new Map<string, Map<string, Counts>>(); // family -> writer -> counts
  const failing = new Map<string, { families: Set<string>; writers: Set<string>; probes: Set<string>; cells: number; entry?: Entry }>();
  const entries = engineEntries(expected, engine);
  const total: Counts = { pass: 0, fail: 0 };
  const perWriter = new Map<string, Counts>();
  for (const [key, byEngine] of Object.entries(file.pairs)) {
    const c = byEngine[engine];
    if (!c) continue;
    const [family, probe, writer] = key.split("|");
    const row = sums.get(family) ?? new Map<string, Counts>();
    sums.set(family, row);
    for (const [m, into] of [[row, undefined], [perWriter, undefined]] as const) {
      const cur = m.get(writer) ?? { pass: 0, fail: 0 };
      cur.pass += c.pass; cur.fail += c.fail; m.set(writer, cur); void into;
    }
    total.pass += c.pass; total.fail += c.fail;
    if (c.fail > 0) {
      const e = explain(entries, family, probe, writer);
      const gk = e ? condense(e.reason, 120) : `none:${family}`;
      const g = failing.get(gk) ?? { families: new Set(), writers: new Set(), probes: new Set(), cells: 0, entry: e };
      g.families.add(family); g.writers.add(writer); g.probes.add(probe); g.cells += c.fail; failing.set(gk, g);
    }
  }
  const families = [...sums.keys()].sort();
  const writers = WRITERS.filter((w) => [...sums.values()].some((r) => r.has(w)));
  const lines: string[] = [];
  lines.push(`#### ${ENGINE_NAME[engine] ?? engine}: passing / total real cells`, "");
  lines.push(`| family | ${writers.join(" | ")} | all |`, `|---|${writers.map(() => "---:").join("|")}|---:|`);
  for (const f of families) {
    const row = sums.get(f)!;
    const all = [...row.values()].reduce((a, c) => ({ pass: a.pass + c.pass, fail: a.fail + c.fail }), { pass: 0, fail: 0 });
    lines.push(`| \`${f}\` | ${writers.map((w) => cellText(row.get(w))).join(" | ")} | ${cellText(all)} |`);
  }
  lines.push(`| **all** | ${writers.map((w) => cellText(perWriter.get(w))).join(" | ")} | **${cellText(total)}** |`, "");
  if (failing.size === 0) lines.push("No failing real cell.", "");
  else {
    lines.push("Failing cells by root cause (one row per expected-failures entry that covers them):", "");
    lines.push("| root cause | families | writers | probes | cells |", "|---|---|---|---|---:|");
    const sorted = [...failing.values()].sort((a, b) => b.cells - a.cells);
    for (const g of sorted) {
      const fs_ = [...g.families].sort().map((f) => `\`${f.replace(/^matrix\./, "")}\``).join(", ");
      const ws = WRITERS.filter((w) => g.writers.has(w)).join(", ");
      const probes = [...g.probes].sort().map(short);
      const shown = probes.length > 3 ? `${probes.slice(0, 3).map((p) => `\`${p}\``).join(", ")} and ${probes.length - 3} more` : probes.map((p) => `\`${p}\``).join(", ");
      const why = g.entry ? (reasons ? condense(g.entry.reason, maxReason) : "(covered by an expected-failures entry)") : "**unexplained: no rule / featureId entry covers it (a sheet-level or test-level entry may)**";
      lines.push(`| ${why.replace(/\|/g, "\\|")} | ${fs_} | ${ws} | ${shown} | ${g.cells} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

async function load(src: string): Promise<PairsFile> {
  if (/^https?:\/\//.test(src)) return (await (await fetch(src)).json()) as PairsFile;
  return JSON.parse(fs.readFileSync(src, "utf8")) as PairsFile;
}

async function main(argv: string[]): Promise<number> {
  const flags = new Map<string, string>();
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) flags.set(argv[i].slice(2), argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
    else pos.push(argv[i]);
  }
  const src = pos[0] ?? "reports/render/matrix-pairs.json";
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const expected = JSON.parse(fs.readFileSync(flags.get("expected") ?? path.join(root, "expected-failures.json"), "utf8"));
  const file = await load(src);
  const which = flags.get("engine") ?? "all";
  const engines = which === "all" ? ["three", "babylon", "sample"].filter((e) => file.renderers.includes(e)) : [which];
  console.log(engines.map((e) => matrixTables(file, expected, e, !flags.has("no-reasons"), Number(flags.get("max") ?? 260))).join("\n"));
  return 0;
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
