import { describe, expect, it } from "vitest";
import { generateOne, generateSuite, manifestFor, planTests, QueryError, queryFromParams } from "../src";

const dec = new TextDecoder();

describe("generateSuite", () => {
  it("is byte-deterministic (generate twice -> identical bytes)", () => {
    const a = generateSuite({ features: ["sampler.wrap"] }).files;
    const b = generateSuite({ features: ["sampler.wrap"] }).files;
    expect([...a.keys()]).toEqual([...b.keys()]);
    for (const [k, v] of a) expect(Buffer.from(v).equals(Buffer.from(b.get(k)!)), k).toBe(true);
  });

  it("emits the documented tree", () => {
    const { files } = generateSuite({ features: ["sampler.wrap"] });
    const keys = [...files.keys()];
    for (const f of ["glTF/Texture_Sampler_03.gltf", "glTF/Texture_Sampler_03.bin", "glTF-Binary/Texture_Sampler_03.glb", "glTF-Embedded/Texture_Sampler_03.gltf"])
      expect(keys).toContain(`Positive/Texture_Sampler/Texture_Sampler_03/${f}`);
    expect(keys.filter((k) => k.endsWith("wrap_atlas.png")).length).toBeGreaterThan(10);
    expect(keys).toContain("Positive/Texture_Sampler/Texture_Sampler_Sheet/glTF-Binary/Texture_Sampler_Sheet.glb");
    expect(keys).toContain("Positive/Texture_Sampler/README.md");
    expect(keys).toContain("manifest.json");
    expect(keys).toContain("test-index.json");
    const meta = JSON.parse(dec.decode(files.get("Positive/Texture_Sampler/Texture_Sampler_03/metadata.json")!));
    expect(meta).toMatchObject({ version: 2, tags: ["testing", "core"], name: "Texture_Sampler_03" });
    expect(meta.legal[0]).toMatchObject({ license: "CC0-1.0", artist: "gltf-cts contributors", year: "2026" });
    expect(meta.screenshot).toBeTruthy();
  });

  it("manifest.json and test-index.json have the documented shape", () => {
    const { files, tests } = generateSuite({ features: ["sampler.wrap"] });
    const m = JSON.parse(dec.decode(files.get("manifest.json")!));
    expect(m.generator).toBe("gltf-cts 0.1.0");
    expect(m.specVersion).toBe("2.0");
    expect(m.tests).toHaveLength(11);
    const t = m.tests[0];
    expect(t).toMatchObject({ group: "Texture_Sampler", featureId: "sampler.wrap", oracle: "uvSelect" });
    expect(t.markers[0]).toMatchObject({ expected: "green" });
    expect(t.markers[0].box.min).toHaveLength(3);
    expect(t.mutants.length).toBeGreaterThan(0);
    for (const mu of t.mutants) expect(mu.viewer).not.toEqual(t.params);
    expect(Object.keys(t.files).sort()).toEqual(["glTF", "glTF-Binary", "glTF-Embedded"]);
    const idx = JSON.parse(dec.decode(files.get("test-index.json")!));
    expect(idx[0]).toMatchObject({ name: "Texture_Sampler_01", tags: ["testing", "core"] });
    expect(idx[0].variants["glTF-Binary"]).toBe("Positive/Texture_Sampler/Texture_Sampler_01/glTF-Binary/Texture_Sampler_01.glb");
    expect(tests).toHaveLength(11);
    expect(manifestFor({ features: ["sampler.wrap"] })).toEqual(tests);
  });

  it("the sheet has one node per cell, named by params, and deduplicates textures and samplers", () => {
    const { files } = generateSuite({ features: ["sampler.wrap"], formats: ["glTF-Embedded"] });
    const sheet = JSON.parse(dec.decode(files.get("Positive/Texture_Sampler/Texture_Sampler_Sheet/glTF-Embedded/Texture_Sampler_Sheet.gltf")!));
    const names = sheet.nodes.map((n: { name: string }) => n.name);
    expect(names).toContain("wrapS=CLAMP_TO_EDGE,wrapT=MIRRORED_REPEAT,samplerPresent=true");
    const cellNodes = sheet.nodes.filter((n: { name: string }) => n.name.startsWith("wrapS="));
    expect(cellNodes).toHaveLength(10);
    // 1 atlas + 10 labels + 1 title; atlas shared by all markers
    const atlasUsers = sheet.images.filter((i: { name: string }) => i.name === "wrap_atlas");
    expect(atlasUsers).toHaveLength(1);
    // 9 distinct samplers for 9 wrap combos + label sampler; absent-sampler cell shares the atlas texture entry
    expect(sheet.samplers.length).toBeLessThanOrEqual(10);
    const atlasIdx = sheet.images.findIndex((i: { name: string }) => i.name === "wrap_atlas");
    expect(sheet.textures.filter((t: { source: number }) => t.source === atlasIdx).length).toBeLessThanOrEqual(10);
  });

  it("--format and --layout restrict the output", () => {
    const { files } = generateSuite({ features: ["sampler.wrap"], formats: ["glTF-Binary"], layouts: ["cells"], where: { wrapS: ["REPEAT"], wrapT: ["REPEAT"] } });
    const keys = [...files.keys()].filter((k) => k.includes("/glTF"));
    expect(keys.every((k) => k.endsWith(".glb"))).toBe(true);
    expect(keys).toHaveLength(2);
    expect([...files.keys()].some((k) => k.includes("Sheet"))).toBe(false);
  });

  it("pairwise coverage emits a subset of the same named tests", () => {
    const pw = planTests({ features: ["sampler.wrap"], coverage: "pairwise" });
    const full = planTests({});
    for (const p of pw) expect(full.map((x) => x.name)).toContain(p.name);
  });

  it("no timestamps or machine-specific data in generated text files", () => {
    const { files } = generateSuite({ features: ["sampler.wrap"] });
    for (const [k, v] of files)
      if (/\.(json|gltf|md)$/.test(k)) expect(dec.decode(v), k).not.toMatch(/\b20\d\d-\d\d-\d\dT|\/home\/|Users\//);
  });
});

describe("generateOne", () => {
  it("returns a single permutation", () => {
    const r = generateOne("sampler.wrap", { wrapS: "REPEAT", wrapT: "CLAMP_TO_EDGE", samplerPresent: true }, "glTF-Binary");
    expect(r.name).toBe("Texture_Sampler_03");
    expect(r.path).toBe("Positive/Texture_Sampler/Texture_Sampler_03/glTF-Binary/Texture_Sampler_03.glb");
    expect(Buffer.from(r.bytes.subarray(0, 4)).toString()).toBe("glTF");
    expect(Buffer.from(r.bytes).equals(Buffer.from(generateSuite({ features: ["sampler.wrap"] }).files.get(r.path)!))).toBe(true);
  });
  it("reports the constraint reason for invalid combos and errors for unknown axis/value", () => {
    try {
      generateOne("sampler.wrap", { wrapS: "CLAMP_TO_EDGE", wrapT: "REPEAT", samplerPresent: false });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(QueryError);
      expect((e as QueryError).detail).toMatchObject({ reason: expect.stringContaining("REPEAT") });
    }
    expect(() => generateOne("sampler.wrap", { wrapS: "REPEAT", wrapT: "NOPE", samplerPresent: true })).toThrow(/unknown value/);
    expect(() => generateOne("sampler.wrap", { wrapS: "REPEAT", wrapT: "REPEAT", samplerPresent: true, bogus: 1 })).toThrow(/unknown axis/);
    expect(() => generateOne("sampler.wrap", { wrapS: "REPEAT" })).toThrow(/missing parameter/);
    expect(() => generateOne("nope", {})).toThrow(/unknown feature/);
  });
  it("queryFromParams parses URL-style parameters", () => {
    const sp = new URLSearchParams("feature=sampler.wrap&where=wrapS=REPEAT,CLAMP_TO_EDGE;wrapT=REPEAT&coverage=pairwise");
    const q = queryFromParams((k) => sp.getAll(k));
    expect(q).toMatchObject({ features: ["sampler.wrap"], coverage: "pairwise", where: { wrapS: ["REPEAT", "CLAMP_TO_EDGE"], wrapT: ["REPEAT"] } });
    expect(() => queryFromParams((k) => (k === "coverage" ? ["bogus"] : []))).toThrow(QueryError);
  });
});
