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
  /** Times the renderer page was restarted and the render retried after a hang or crash (absent: none). */
  retries?: number;
  /** This render's PNG relative to the report directory. */
  image?: string;
  /** Golden / failure-mode screenshot path relative to the goldens root (`<Group>/<Name>/screenshot/*.png`), when written. */
  golden?: string;
  /** Renderer the (chosen) golden came from, set on the chosen renderer's results only. */
  goldenSource?: string;
}
export type Slim = Pick<MarkerStats, "id" | "cell" | "oracle" | "mode" | "n" | "fGreen" | "fRed" | "pair" | "forbidRed" | "timed"> & { mean: number[] };

export const slim = (s: MarkerStats): Slim => ({
  id: s.id, cell: s.cell, oracle: s.oracle, mode: s.mode, n: s.n, fGreen: round(s.fGreen), fRed: round(s.fRed), mean: s.mean.map(round1),
  ...(s.pair ? { pair: { with: s.pair.with, diff: round1(s.pair.diff) } } : {}),
  // the verdict rules of harness/classify.ts (`markerPasses`, `markerCatches`) depend on these: a reader of report.json (matrixPairs, redEvidence) judges a forbidRed marker
  // (a region that must stay free of red, no green) like any other marker without them, so every cell with such a marker (camera zfar) looked failed in matrix-pairs.json
  ...(s.forbidRed ? { forbidRed: true as const } : {}), ...(s.timed ? { timed: true as const } : {})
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

/** Which renderer each golden came from, and the tests without a reference screenshot. */
export interface GoldenSummary {
  counts: Record<string, number>;
  missing: { test: string; reason: string }[];
}
export const goldenSummary = (sources: ReadonlyMap<string, string>, missing: GoldenSummary["missing"]): GoldenSummary => {
  const counts: Record<string, number> = {};
  for (const r of sources.values()) counts[r] = (counts[r] ?? 0) + 1;
  return { counts, missing };
};

export function reportJson(results: Result[], summaries: Record<string, RendererSummary>, goldens?: GoldenSummary): string {
  return JSON.stringify({ thresholds: THRESHOLDS, summary: summaries, ...(goldens ? { goldens } : {}), results }, null, 1) + "\n";
}

const cnt = (o: Record<string, number>, k: string) => o[k] ?? 0;

export function reportMd(results: Result[], summaries: Record<string, RendererSummary>, goldens?: GoldenSummary): string {
  const L: string[] = ["# Render report", ""];
  L.push("Real asset: every marker majority green and at most " + THRESHOLDS.realRedMax * 100 + "% red. Mutant: some marker at least " + THRESHOLDS.mutantRedMin * 100 + "% red (strong), or less than " + THRESHOLDS.mutantGreenMax * 100 + "% green (weak). Sample-point markers: pass at least " + THRESHOLDS.pointsGreenMin * 100 + "% green, caught at " + THRESHOLDS.pointsRedMin * 100 + "% red or below that green. comparePair: mean colours within " + THRESHOLDS.pairTolerance + "/255. mustDiffer: mean colours differ by more than " + THRESHOLDS.differMin + "/255. goldenOnly: screenshot only (info).", "");
  L.push("| Renderer | Real pass | fail | xfail | error | info | Mutants caught | (weak) | missed | xfail | skipped | info |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [name, s] of Object.entries(summaries))
    L.push(`| ${name}: ${s.info} | ${cnt(s.real, "pass")} | ${cnt(s.real, "fail")} | ${cnt(s.real, "xfail")} | ${cnt(s.real, "error")} | ${cnt(s.real, "info")} | ${cnt(s.mutants, "caught")} | ${s.weak} | ${cnt(s.mutants, "missed")} | ${cnt(s.mutants, "xfail")} | ${cnt(s.mutants, "skipped")} | ${cnt(s.mutants, "info")} |`);
  L.push("");
  if (goldens) {
    L.push("## Reference screenshots", "", `Golden source renderer counts: ${Object.entries(goldens.counts).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`, "");
    if (goldens.missing.length) L.push("No reference screenshot:", "", ...goldens.missing.map((m) => `- ${m.test}: ${m.reason}`), "");
  }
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
    const stat = renderers.map((rn) => results.find((r) => r.test === t && r.renderer === rn && !r.mutant)?.status ?? "-");
    L.push(`| ${t}${renderers.length > 1 && new Set(stat).size > 1 ? " (differ)" : ""} | ${cols.join(" | ")} |`);
  }
  return L.join("\n") + "\n";
}

function worst(r: Result): string {
  const m = r.markers ?? [];
  if (!m.length) return "";
  const pick = r.mutant ? m.reduce((a, b) => (b.fRed > a.fRed ? b : a)) : m.reduce((a, b) => (b.fGreen < a.fGreen ? b : a));
  return `${pick.cell ?? ""} ${pick.id}: green ${pick.fGreen}, red ${pick.fRed}${pick.pair ? `, pair diff ${pick.pair.diff}` : ""}`.trim();
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Self-contained HTML page of the same data as report.md (summary, notable results, per-test thumbnails). */
export function reportHtml(results: Result[], summaries: Record<string, RendererSummary>): string {
  const renderers = Object.keys(summaries);
  const n = (o: Record<string, number>, k: string) => o[k] ?? 0;
  const rows = renderers.map((r) => {
    const s = summaries[r];
    return `<tr><th>${esc(r)}</th><td>${esc(s.info)}</td><td class="ok">${n(s.real, "pass")}</td><td class="bad">${n(s.real, "fail") + n(s.real, "error")}</td><td>${n(s.real, "xfail")}</td><td>${n(s.real, "info")}</td><td class="ok">${n(s.mutants, "caught")}</td><td>${s.weak}</td><td class="bad">${n(s.mutants, "missed")}</td><td>${n(s.mutants, "xfail")}</td><td>${n(s.mutants, "skipped") + n(s.mutants, "error")}</td></tr>`;
  });
  const tests = [...new Set(results.map((r) => r.test))];
  const body = tests.map((t) => {
    const cells = renderers.map((rn) => {
      const mine = results.filter((r) => r.test === t && r.renderer === rn);
      const real = mine.find((r) => !r.mutant);
      const m = mine.filter((r) => r.mutant);
      const caught = m.filter((r) => r.status === "caught").length;
      const img = real?.image ? `<a href="${real.image}"><img src="${real.image}" height="90" loading="lazy"></a>` : "";
      return `<td>${img}<br><span class="${real && isFailure(real.status) ? "bad" : real?.status === "pass" ? "ok" : ""}">${real?.status ?? "-"}</span></td><td>${m.length ? `${caught}/${m.length}` : "-"}</td>`;
    });
    const sig = renderers.map((rn) => {
      const mine = results.filter((r) => r.test === t && r.renderer === rn);
      return `${mine.find((r) => !r.mutant)?.status ?? "-"}/${mine.filter((r) => r.mutant && r.status === "caught").length}`;
    });
    const differs = renderers.length > 1 && new Set(sig).size > 1;
    return `<tr class="${differs ? "differs" : ""}"><th>${esc(t)}${differs ? " (renderers differ)" : ""}</th>${cells.join("")}</tr>`;
  });
  const notable = results.filter((r) => isFailure(r.status) || r.status === "xfail" || r.status === "xpass" || (r.status === "caught" && r.strength === "weak"));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>gltf-cts render report</title>
<style>body{font:14px system-ui,sans-serif;margin:16px;max-width:1200px;color:#222}table{border-collapse:collapse;margin:12px 0}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}.ok{color:#0a7a3c}.bad{color:#c0261c;font-weight:600}tr.differs>th{background:#fff1d6}tr.differs>td{background:#fff8ea}img{image-rendering:pixelated;border:1px solid #ccc}</style></head><body>
<h1>Render report</h1><p><a href="../">back to the suite</a> | <a href="report.json">report.json</a> | <a href="report.md">report.md</a></p>
<p>Real asset: every marker majority green (at least ${THRESHOLDS.realGreenMin * 100}%) and at most ${THRESHOLDS.realRedMax * 100}% red. Mutant ("what a broken viewer shows"): some marker at least ${THRESHOLDS.mutantRedMin * 100}% red (strong) or under ${THRESHOLDS.mutantGreenMax * 100}% green (weak). comparePair: mean colours within ${THRESHOLDS.pairTolerance}/255. mustDiffer: mean colours differ by more than ${THRESHOLDS.differMin}/255. goldenOnly: screenshot only.</p>
<table><thead><tr><th>Renderer</th><th>GPU</th><th>Real pass</th><th>fail/error</th><th>xfail</th><th>info</th><th>Mutants caught</th><th>(weak)</th><th>missed</th><th>xfail</th><th>skipped/error</th></tr></thead><tbody>${rows.join("")}</tbody></table>
<h2>Failures, known gaps and weak catches</h2>${notable.length ? `<table><thead><tr><th>Renderer</th><th>Test</th><th>Mutant</th><th>Status</th><th>Note</th></tr></thead><tbody>${notable.map((r) => `<tr><td>${esc(r.renderer)}</td><td>${esc(r.test)}</td><td>${esc(r.mutant ?? "(real)")}</td><td class="${isFailure(r.status) ? "bad" : ""}">${r.status === "caught" ? "weak" : r.status}</td><td>${esc(r.note ?? worst(r))}</td></tr>`).join("")}</tbody></table>` : "<p>None.</p>"}
<h2>Per test</h2><p>One column pair per renderer (render thumbnail + status, mutants caught). Rows highlighted in amber are tests where the renderers disagree on the real status or the number of mutants caught.</p><table><thead><tr><th>Test</th>${renderers.map((r) => `<th>${esc(r)} real</th><th>${esc(r)} mutants caught</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table></body></html>
`;
}
