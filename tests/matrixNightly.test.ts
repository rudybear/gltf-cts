import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { main as renderMain } from "../harness/run";
import { planTests, resolveFeatures } from "../src/core";
import { widenMatrixAxes } from "../src/features/matrix";
import { listFeatures } from "../src/features/registry";
import { isPublished } from "../src/publish";

const plans = (q: Parameters<typeof planTests>[0]) => planTests(q).map((p) => ({ featureId: p.feature.id, params: p.params, name: p.name }));

describe("matrix coverage tiers: pairwise on every push, full nightly", () => {
  it("`matrix.*` selects every matrix module", () => {
    expect(resolveFeatures(["matrix.*"]).map((f) => f.id)).toEqual(listFeatures().filter((f) => f.id.startsWith("matrix.")).map((f) => f.id));
    expect(resolveFeatures(["matrix.*"]).length).toBe(15);
    expect(() => resolveFeatures(["nope.*"])).toThrow(/unknown feature/);
  });
  it("matrixCoverage pairwise thins the matrix modules only and always keeps the hosted examples", () => {
    const full = plans({});
    const pw = plans({ matrixCoverage: "pairwise" });
    const isM = (p: { featureId: string }) => p.featureId.startsWith("matrix.");
    expect(pw.filter((p) => !isM(p))).toEqual(full.filter((p) => !isM(p)));
    expect(pw.filter(isM).length).toBeLessThan(full.filter(isM).length);
    const names = new Set(pw.map((p) => p.name));
    for (const p of full.filter((p) => isM(p) && isPublished(p))) expect(names.has(p.name), p.name).toBe(true);
    // names are the same ones the full query gives (stable indices)
    for (const p of pw.filter(isM)) expect(full.some((q) => q.name === p.name && q.featureId === p.featureId)).toBe(true);
  });
  it("every (writer, sheet) of the full set stays in the pairwise set", () => {
    const key = (p: { featureId: string; params: Record<string, unknown> }) => `${p.featureId}|${p.params.writer}|${p.params.sheet}`;
    const pw = new Set(plans({ matrixCoverage: "pairwise" }).map(key));
    for (const p of plans({}).filter((p) => p.featureId.startsWith("matrix."))) expect(pw.has(key(p)), key(p)).toBe(true);
  });
  it("the render harness rejects a bad --matrix-coverage / --matrix-axes", async () => {
    expect(await renderMain(["--matrix-coverage", "some"])).toBe(2);
    expect(await renderMain(["--matrix-axes", "some"])).toBe(2);
  });
  it("workflows: pairwise on push, a scheduled + dispatchable nightly full run that deploys nothing", () => {
    const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toMatch(/pnpm render .*--matrix-coverage pairwise/);
    const nightly = fs.readFileSync(".github/workflows/nightly-matrix.yml", "utf8");
    expect(nightly).toMatch(/schedule:/);
    expect(nightly).toMatch(/workflow_dispatch:/);
    expect(nightly).toMatch(/--feature 'matrix\.\*' --matrix-coverage full --matrix-axes all/);
    expect(nightly).toMatch(/render:merge parts\/\* --matrix-axes all/);
    expect(nightly).not.toMatch(/deploy-pages|upload-pages-artifact|--goldens/);
  });
});

// LAST in this file: widening re-plans the registered matrix modules for the rest of the process
describe("nightly: --matrix-axes all", () => {
  it("runs every trigger / value class of every family: more tests than the per-push full set", () => {
    const before = plans({ features: ["matrix.*"] });
    expect(before.some((p) => p.featureId === "matrix.material.clearcoat" && p.params.trigger === "onTick")).toBe(false);
    widenMatrixAxes();
    const after = plans({ features: ["matrix.*"] });
    expect(after.length).toBeGreaterThan(before.length);
    expect(after.some((p) => p.featureId === "matrix.material.clearcoat" && p.params.writer === "ia.set" && p.params.trigger === "onTick")).toBe(true);
    expect(after.some((p) => p.featureId === "matrix.material.clearcoat" && p.params.writer === "ia.set" && p.params.value === "invalid")).toBe(true);
    expect(listFeatures().filter((f) => f.id.startsWith("matrix.")).length).toBe(15);
    widenMatrixAxes(); // idempotent
    expect(plans({ features: ["matrix.*"] }).length).toBe(after.length);
  });
});
