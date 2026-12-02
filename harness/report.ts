/** Result model and report.json / report.md writers (pure: returns text). */
import { THRESHOLDS } from "./thresholds";
import type { MarkerStats } from "./classify";

export type Status = "pass" | "fail" | "info" | "caught" | "missed" | "skipped" | "error" | "xfail" | "xpass";
export const isFailure = (s: Status): boolean => s === "fail" || s === "missed" || s === "error";

export interface Result {
  renderer: string;
  test: string;
  feature: string;
  layout: "cell" | "sheet";
  /** Absent for the real asset. */
  mutant?: string;
  status: Status;
  /** Mutants: caught only by "clearly not green" (no red / pair mismatch) is weak. */
  strength?: "strong" | "weak";
  /** xfail/xpass: why; skipped/error: what happened. */
  note?: string;
  markers?: Slim[];
  image?: string;
}
export type Slim = Pick<MarkerStats, "id" | "cell" | "oracle" | "mode" | "n" | "fGreen" | "fRed" | "pair"> & { mean: number[] };

export const slim = (s: MarkerStats): Slim => ({
  id: s.id, cell: s.cell, oracle: s.oracle, mode: s.mode, n: s.n, fGreen: round(s.fGreen), fRed: round(s.fRed), mean: s.mean.map(round1),
  ...(s.pair ? { pair: { with: s.pair.with, diff: round1(s.pair.diff) } } : {})
});
const round = (x: number) => Math.round(x * 1000) / 1000;
const round1 = (x: number) => Math.round(x * 10) / 10;

export interface RendererSummary {
  info: string;
  real: Record<string, number>;
  mutants: Record<string, number>;
  weak: number;
}

export function summarise(results: Result[], renderer: string, info: string): RendererSummary {
  const s: RendererSummary = { info, real: {}, mutants: {}, weak: 0 };
  for (const r of results.filter((x) => x.renderer === renderer)) {
    const bucket = r.mutant ? s.mutants : s.real;
    bucket[r.status] = (bucket[r.status] ?? 0) + 1;
    if (r.mutant && r.status === "caught" && r.strength === "weak") s.weak++;
  }
  return s;
}

export function reportJson(results: Result[], summaries: Record<string, RendererSummary>): string {
  return JSON.stringify({ thresholds: THRESHOLDS, summary: summaries, results }, null, 1) + "\n";
}

const cnt = (o: Record<string, number>, k: string) => o[k] ?? 0;

export function reportMd(results: Result[], summaries: Record<string, RendererSummary>): string {
  const L: string[] = ["# Render report", ""];
  L.push("Real asset: every marker majority green and at most " + THRESHOLDS.realRedMax * 100 + "% red. Mutant: some marker at least " + THRESHOLDS.mutantRedMin * 100 + "% red (strong), or less than " + THRESHOLDS.mutantGreenMax * 100 + "% green (weak). comparePair: mean colours within " + THRESHOLDS.pairTolerance + "/255. goldenOnly: screenshot only (info).", "");
  L.push("| Renderer | Real pass | fail | xfail | error | info | Mutants caught | (weak) | missed | xfail | skipped | info |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [name, s] of Object.entries(summaries))
    L.push(`| ${name}: ${s.info} | ${cnt(s.real, "pass")} | ${cnt(s.real, "fail")} | ${cnt(s.real, "xfail")} | ${cnt(s.real, "error")} | ${cnt(s.real, "info")} | ${cnt(s.mutants, "caught")} | ${s.weak} | ${cnt(s.mutants, "missed")} | ${cnt(s.mutants, "xfail")} | ${cnt(s.mutants, "skipped")} | ${cnt(s.mutants, "info")} |`);
  L.push("");
  const notable = results.filter((r) => isFailure(r.status) || r.status === "xfail" || r.status === "xpass" || (r.status === "caught" && r.strength === "weak"));
  if (notable.length) {
    L.push("## Failures, known gaps and weak catches", "", "| Renderer | Test | Mutant | Status | Note |", "| --- | --- | --- | --- | --- |");
    for (const r of notable) L.push(`| ${r.renderer} | ${r.test} | ${r.mutant ?? "(real)"} | ${r.status === "caught" ? "weak" : r.status} | ${(r.note ?? worst(r)).replace(/\|/g, "/")} |`);
    L.push("");
  }
  const skipped = new Map<string, Set<string>>();
  for (const r of results) if (r.status === "skipped" && r.mutant) (skipped.get(r.feature) ?? skipped.set(r.feature, new Set()).get(r.feature)!).add(r.mutant);
  if (skipped.size) {
    L.push("## Mutants not rendered (no JSON rewrite: evaluator-only)", "");
    for (const [f, ids] of skipped) L.push(`- ${f}: ${[...ids].join(", ")}`);
    L.push("");
  }
  const renderers = Object.keys(summaries);
  const tests = [...new Set(results.map((r) => r.test))];
  L.push("## Per test", "", `| Test | ${renderers.map((r) => `${r} real | ${r} mutants`).join(" | ")} |`, `| --- | ${renderers.map(() => "--- | ---").join(" | ")} |`);
  for (const t of tests) {
    const cols = renderers.map((rn) => {
      const mine = results.filter((r) => r.test === t && r.renderer === rn);
      const real = mine.find((r) => !r.mutant)?.status ?? "-";
      const m = mine.filter((r) => r.mutant);
      const caught = m.filter((r) => r.status === "caught" || r.status === "xfail").length;
      return `${real} | ${m.length ? `${m.filter((r) => r.status === "caught").length}/${m.length}${caught !== m.filter((r) => r.status === "caught").length ? "+xfail" : ""}` : "-"}`;
    });
    L.push(`| ${t} | ${cols.join(" | ")} |`);
  }
  return L.join("\n") + "\n";
}

function worst(r: Result): string {
  const m = r.markers ?? [];
  if (!m.length) return "";
  const pick = r.mutant ? m.reduce((a, b) => (b.fRed > a.fRed ? b : a)) : m.reduce((a, b) => (b.fGreen < a.fGreen ? b : a));
  return `${pick.cell ?? ""} ${pick.id}: green ${pick.fGreen}, red ${pick.fRed}${pick.pair ? `, pair diff ${pick.pair.diff}` : ""}`.trim();
}
