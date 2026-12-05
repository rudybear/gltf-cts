import { describe, expect, it } from "vitest";
import { pairGuard } from "../harness/merge";
import { matrixPairsJson, neverRedPairs, pairEvidence, pairOverclaims } from "../harness/matrixPairs";
import type { Result } from "../harness/report";
import { buildCoverage, buildPairs, cellsOfEntry, coverageMarkdown, countsAsRed } from "../src/coverage";
import { manifestFor } from "../src/core";

const entries = manifestFor({ features: ["matrix.material.sheen", "matrix.node"] });
const sheet = entries.find((e) => e.featureId === "matrix.material.sheen" && e.params.writer === "anim.step")!;
const cells = cellsOfEntry(sheet);
const marker = (id: string, fGreen: number, fRed: number) => ({ id, cell: "c", oracle: "reveal", mode: "points", n: 5, fGreen, fRed, mean: [0, 0, 0] }) as never;
const mutantId = "anim-step-channel-dropped";
const real = (renderer: string, green: boolean): Result => ({ renderer, test: sheet.name, feature: sheet.featureId, layout: "cell", status: green ? "pass" : "fail", markers: cells.map((c) => marker(`c${String(c.index).padStart(2, "0")}`, green ? 1 : 0, green ? 0 : 1)) });
const mut = (renderer: string, redCells: number[]): Result => ({ renderer, test: sheet.name, feature: sheet.featureId, layout: "cell", mutant: mutantId, status: "caught", markers: cells.map((c) => marker(`c${String(c.index).padStart(2, "0")}`, redCells.includes(c.index) ? 0 : 1, redCells.includes(c.index) ? 1 : 0)) });

describe("pair coverage: pair <probe template> x <writer>", () => {
  const report = buildCoverage();
  it("has a grid per matrix family and a headline of proven / valid pairs", () => {
    expect(report.pairs.families.map((f) => f.id)).toEqual(report.modules.filter((m) => m.id.startsWith("matrix.")).map((m) => m.id));
    const cellsAll = report.pairs.families.flatMap((f) => f.rows.flatMap((r) => Object.values(r.cells)));
    expect(report.pairs.total).toBe(cellsAll.filter((c) => c.status !== "na").length);
    expect(report.pairs.proven).toBe(cellsAll.filter((c) => c.status === "covered").length);
    expect(report.pairs.total).toBeGreaterThan(500);
    expect(coverageMarkdown(report)).toContain(`Matrix pairs proven: **${report.pairs.proven} / ${report.pairs.total}**`);
  });
  it("every proven pair has a red-counting mutant that changes its cell; every n/a pair says why", () => {
    for (const f of report.pairs.families)
      for (const r of f.rows)
        for (const [w, c] of Object.entries(r.cells)) {
          if (c.status === "covered") { expect(c.mutants.red, `${f.id} ${r.probe} ${w}`).toBeGreaterThan(0); expect(c.tests.length).toBeGreaterThan(0); }
          if (c.status === "na") { expect(c.reason, `${f.id} ${r.probe} ${w}`).not.toBe(""); expect(c.tests).toEqual([]); }
        }
  });
  it("the item percentage keeps its meaning: pairs add a field, not items", () => {
    expect(report.items.every((i) => !i.id.startsWith("pair:"))).toBe(true);
  });
  it("red evidence is never overclaimed: a mutant that does not count as red, or a pair listed in neverRedPairs, is weak", () => {
    const base = buildPairs(entries, countsAsRed);
    const probe = cells[0].probe.id;
    const row = (p: ReturnType<typeof buildPairs>) => p.families.find((f) => f.id === "matrix.material.sheen")!.rows.find((r) => r.probe === probe)!.cells["anim.step"];
    expect(row(base).status).toBe("covered");
    expect(row(buildPairs(entries, () => false)).status).toBe("weak");
    const never = buildPairs(entries, countsAsRed, { "matrix.material.sheen": [`${probe}|anim.step`] });
    expect(row(never).status).toBe("weak");
    expect(never.proven).toBe(base.proven - 1);
  });
});

describe("pair evidence of a render report", () => {
  it("reads red per cell: a sheet's red X in ANOTHER cell does not prove this pair", () => {
    expect(cells.length).toBeGreaterThan(1);
    const ev = pairEvidence([mut("three", [0])], entries, countsAsRed);
    const k = (i: number) => `matrix.material.sheen|${cells[i].probe.id}|anim.step`;
    expect(ev.red.has(k(0))).toBe(true);
    expect(ev.red.has(k(1))).toBe(false);
    expect(ev.rendered.has(k(1))).toBe(true);
    expect(neverRedPairs(ev)["matrix.material.sheen"]).toContain(`${cells[1].probe.id}|anim.step`);
  });
  it("flags proven pairs whose cell never showed red, and only enforces with every CI engine", () => {
    const partial = [mut("three", [0]), real("three", true)];
    const claimed = buildCoverage().pairs;
    const over = pairOverclaims(claimed, pairEvidence(partial, entries, countsAsRed));
    expect(over.length).toBe(cells.length - 1);
    expect(over[0]).toMatch(/counted proven by coverage but no mutant showed red/);
    expect(pairGuard(partial, entries).failures).toBe(0);
    expect(pairGuard(partial, entries).lines[0]).toMatch(/not enforced/);
    const all = ["three", "babylon", "sample"].flatMap((r) => [mut(r, [0]), real(r, true)]);
    expect(pairGuard(all, entries).failures).toBe(cells.length - 1);
    // red in every cell by some engine: no overclaim
    expect(pairGuard(["three", "babylon", "sample"].flatMap((r) => [mut(r, cells.map((c) => c.index)), real(r, true)]), entries).failures).toBe(0);
  });
  it("matrix-pairs.json: engine verdicts of the real cells, per pair and renderer", () => {
    const ev = pairEvidence([real("three", true), real("babylon", false)], entries, countsAsRed);
    const doc = JSON.parse(matrixPairsJson(ev));
    const k = `matrix.material.sheen|${cells[0].probe.id}|anim.step`;
    expect(doc.pairs[k]).toEqual({ three: { pass: 1, fail: 0 }, babylon: { pass: 0, fail: 1 } });
    expect(doc.renderers).toEqual(["babylon", "three"]);
  });
});
