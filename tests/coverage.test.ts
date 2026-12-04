import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCatalogue, catalogueText, CATALOGUE_PATH, DEFAULT_SCHEMA_DIR } from "../scripts/gen-spec-catalogue";
import { AREAS, STATUSES, buildCoverage, catalogue, coverageMarkdown, coverageProblems, listFeatures, type CoverageItem } from "../src";
import { BEHAVIOURS } from "../src/coverage/behaviours";
import type { FeatureModule } from "../src";

const byId = (id: string): CoverageItem => buildCoverage().items.find((i) => i.id === id)!;

describe("spec catalogue", () => {
  it("is not stale: src/coverage/spec-2.0.json matches the vendored glTF 2.0 schemas", () => {
    const commit = fs.readFileSync(path.join(DEFAULT_SCHEMA_DIR, "COMMIT"), "utf8").trim();
    expect(fs.readFileSync(CATALOGUE_PATH, "utf8"), "run `pnpm spec:catalogue`").toBe(catalogueText(DEFAULT_SCHEMA_DIR, commit));
  });
  it("has unique ids, known areas and the expected enum / property items", () => {
    const ids = catalogue().map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of catalogue().filter((x) => x.extension === "core")) expect(AREAS, i.id).toContain(i.area);
    for (const id of ["accessor.normalized", "sampler.wrapS=33648", "mesh.primitive.mode=TRIANGLE_FAN", "accessor.componentType=5121", "material.alphaMode=MASK", "animation.channel.target.path=weights", "animation.sampler.interpolation=CUBICSPLINE", "camera.perspective.yfov", "node.matrix", "animation.sampler.interpolation"])
      expect(ids, id).toContain(id);
    expect(buildCatalogue(DEFAULT_SCHEMA_DIR).items.length).toBeGreaterThan(150);
    expect(BEHAVIOURS.length).toBeGreaterThan(20);
  });
});

describe("coverage declarations", () => {
  it("every module declares covers, and all ids and where-clauses are valid", () => {
    for (const f of listFeatures()) expect(f.covers?.length, f.id).toBeGreaterThan(0);
    expect(coverageProblems()).toEqual([]);
  });
  it("fails on unknown ids, unknown axes and values", () => {
    const fake = (over: Partial<FeatureModule>) => ({ ...listFeatures()[0], ...over }) as FeatureModule;
    expect(coverageProblems([fake({ covers: ["no.such.item"] })]).join()).toMatch(/unknown id "no.such.item"/);
    expect(coverageProblems([fake({ covers: ["sampler.wrapS"], coverWhere: { "sampler.wrapS": { nope: ["x"] } } })]).join()).toMatch(/unknown axis "nope"/);
    expect(coverageProblems([fake({ covers: ["sampler.wrapS"], coverWhere: { "sampler.wrapS": { wrapS: ["WOBBLE"] } } })]).join()).toMatch(/unknown value wrapS=WOBBLE/);
    expect(coverageProblems([fake({ covers: ["sampler.wrapS"], coverWhere: { "sampler.wrapT": "implicit" } })]).join()).toMatch(/not in covers/);
  });
});

describe("coverage matrix", () => {
  const r = buildCoverage();
  it("status counts add up and the percentages are consistent", () => {
    expect(STATUSES.reduce((n, s) => n + r.summary.byStatus[s], 0)).toBe(r.items.length);
    expect(r.summary.testable).toBe(r.items.length - r.summary.byStatus.na);
    expect(r.summary.coveredPct).toBeCloseTo((100 * r.summary.byStatus.covered) / r.summary.testable, 0);
    for (const i of r.items) expect(STATUSES, i.id).toContain(i.status);
  });
  it("is honest: strong status needs a self-verifying oracle and a red mutant; goldenOnly / comparePair are weak", () => {
    for (const i of r.items.filter((x) => x.status === "covered" && x.covers.length))
      expect(i.covers.some((c) => c.status === "covered" && c.mutants.red > 0), i.id).toBe(true);
    expect(byId("mesh.primitive.mode=POINTS").status).toBe("covered"); // mesh.primitiveModeGate (dense field over a red plate); mesh.primitiveMode stays golden-only
    expect(byId("mesh.primitive.mode=TRIANGLE_FAN").status).toBe("covered");
    expect(byId("material.normalTextureInfo.scale").status).toBe("covered"); // lit.normalScale (asset-light plates); material.pbr is the comparePair
    expect(byId("sampler.wrapS=33648").status).toBe("covered");
    expect(byId("sampler.wrapS=33648").covers[0].tests.length).toBeGreaterThan(0);
  });
  it("partial = some values missing; n/a = bookkeeping; not covered = gaps", () => {
    expect(byId("accessor.componentType=5120").status).toBe("covered"); // morph target deltas (snorm8)
    // NORMAL / TANGENT morph were lit comparePairs (weak); the self-verifying lit plates of mesh.morphInitLit / morphPartial / morphNormals (issue #301) cover them
    for (const id of ["mesh.primitive.targets", "mesh.primitive.targets=NORMAL", "mesh.primitive.targets=TANGENT", "behaviour.morph-color-clamp-after-sum", "behaviour.morph-normals-flat-when-absent", "behaviour.morph-tangents-ignored-without-normals"])
      expect(byId(id).status, id).toBe("covered");
    expect(byId("accessor.type=MAT3").status).toBe("na"); // no consumer: only an application-specific attribute can carry it (accessor.matrix is a load test)
    expect(byId("animation.sampler.interpolation=CUBICSPLINE").status).toBe("covered");
    expect(byId("camera.perspective.yfov").status).toBe("covered"); // camera tests: render through the asset's camera
    expect(byId("asset.generator").status).toBe("na");
    expect(byId("behaviour.default-material").status).toBe("covered"); // material.litGates (metal is green, a matte default clips); material.default is the comparePair
    expect(byId("glTF.extensionsRequired").status).toBe("covered"); // mustRefuse + render-verified mutant
    expect(byId("behaviour.glb-container").status).toBe("covered");
    expect(byId("bufferView.target").status).toBe("na");
  });
  it("counts render-verifiable vs evaluator-only mutants", () => {
    expect(byId("sampler.wrapS=33648").mutants.renderVerified).toBeGreaterThan(0);
    expect(byId("node.matrix").mutants.total).toBeGreaterThan(0);
    expect(byId("behaviour.negative-determinant-winding").mutants.evaluatorOnly).toBeGreaterThan(0); // ignores-negative-determinant has no rewrite
    expect(byId("material.alphaCutoff").mutants.renderVerified).toBeGreaterThan(0); // material.alphaEdge: JSON rewrites
  });
  it("markdown renders every area", () => {
    const md = coverageMarkdown(r);
    for (const a of AREAS) expect(md).toContain(`## ${a}`);
    expect(md).toContain("## Ratified KHR extensions: Lights");
  });
});
