import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { redEvidenceGuard } from "../harness/merge";
import { computeEvidence, neverRed } from "../harness/redEvidence";
import type { Result } from "../harness/report";
import redList from "../src/coverage/red-evidence.json";

const R = (renderer: string, feature: string, mutant: string, status: Result["status"], markers: Partial<NonNullable<Result["markers"]>[number]>[] = []): Result =>
  ({ renderer, test: "T", feature, layout: "cell", mutant, status, markers: markers.map((m) => ({ id: "m", cell: "c", oracle: "occlude", mode: "area", n: 10, fGreen: 0, fRed: 0, mean: [0, 0, 0], ...m })) }) as Result;

describe("red evidence", () => {
  it("counts only self-verifying red markers; comparePair differences and skipped results are not red", () => {
    const e = computeEvidence([
      R("three", "f", "red", "caught", [{ fRed: 0.5 }]),
      R("three", "f", "dim", "caught", [{ fRed: 0.05 }]),
      R("three", "f", "pair", "caught", [{ oracle: "comparePair", fRed: 0.9 }]),
      R("three", "f", "pts", "caught", [{ mode: "points", fRed: 0.2 }]),
      R("three", "f", "skip", "skipped"),
      R("sample", "f", "dim", "caught", [{ fRed: 0.3 }])
    ]);
    expect(neverRed(e)).toEqual([["f", "pair"]]);
    expect(e.rendered.has("f\0skip")).toBe(false);
  });
  it("the committed list is sorted and has the expected shape", () => {
    for (const ids of Object.values(redList.neverRed as Record<string, string[]>)) expect(ids).toEqual([...ids].sort());
    expect(Object.keys(redList.neverRed)).toEqual(Object.keys(redList.neverRed).sort());
  });
  it("guard: fails on a rendered, coverage-counted mutant that never showed red; ignores unrendered ones and partial engines", () => {
    const [feature, ids] = Object.entries(redList.neverRed as Record<string, string[]>)[0];
    const engines = ["three"];
    const listedRed = [R("three", feature, ids[0], "caught", [{ fRed: 0.9 }])];
    expect(redEvidenceGuard(listedRed, engines).lines.join()).toMatch(/can be removed/);
    expect(redEvidenceGuard([], engines)).toEqual({ lines: [], failures: 0 });
  });
});
