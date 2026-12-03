import { describe, expect, it } from "vitest";
import { getFeature, manifestFor, validPermutations } from "../src";
import { glbToEmbeddedJson } from "../src/builder/glb";
import { cellOf, embeddedJson, pairReport, redSeen, verdict } from "./gaps-helpers";

describe("pair modules (lit / default / colour space / morph / magFilter / extensions required)", () => {
  for (const id of ["lit.shading", "material.default", "texture.colorSpace", "mesh.morphLit", "sampler.magFilter", "ext.required"]) {
    it(`${id}: correct reading green in the CPU model, every mutant shows red somewhere`, () => {
      const { bites } = pairReport(id);
      for (const [m, n] of bites) expect(n, `${id} ${m}`).toBeGreaterThan(0);
    });
  }
  it("lit modules carry the lit hint, the others do not", () => {
    for (const id of ["lit.shading", "material.default", "mesh.morphLit", "material.pbr"])
      for (const e of manifestFor({ features: [id], layouts: ["cells"] })) expect(e.lighting, id).toBe("lit");
    for (const id of ["texture.colorSpace", "sampler.magFilter"])
      for (const e of manifestFor({ features: [id], layouts: ["cells"] })) expect(e.lighting, id).toBeUndefined();
    // the occlusion texture dims INDIRECT light only (Specification.adoc l.2885-2889): a uniform white environment is the only light
    for (const e of manifestFor({ features: ["material.occlusion"], layouts: ["cells"] })) expect(e.lighting, "material.occlusion").toBe("furnace");
  });
  it("every pair marker resolves its reference in the same cell", () => {
    for (const id of ["lit.shading", "material.default", "texture.colorSpace", "mesh.morphLit", "material.pbr", "material.occlusion"])
      for (const e of manifestFor({ features: [id], layouts: ["cells"] }))
        for (const m of e.markers.filter((x) => x.pairWith)) expect(e.markers.some((o) => o.id === m.pairWith && o.cell === m.cell), `${e.name} ${m.id}`).toBe(true);
  });
});

describe("geometric modules: evaluator proves correct => all green, each effective mutant => not green", () => {
  for (const id of ["mesh.morphAttributes", "accessor.matrix", "accessor.sparse", "ext.unknown"]) {
    it(id, () => {
      const f = getFeature(id)!;
      const bitten = new Map<string, number>();
      for (const p of validPermutations(f).valid) {
        const { json, markers } = embeddedJson(f, p);
        expect(verdict(json, markers), JSON.stringify(p)).toEqual([]);
        for (const m of f.mutants!) {
          const viewer = m.mutate(p);
          if (Object.keys(viewer).every((k) => viewer[k] === p[k]) || (m.appliesTo && !m.appliesTo(p))) continue;
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          expect(verdict(clone, markers).length, `${m.id} on ${JSON.stringify(p)}`).toBeGreaterThan(0);
          bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        }
      }
      for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites`).toBeGreaterThan(0);
    });
  }
  it("morph target snorm deltas: signed-as-unsigned shows the red X", () => {
    const f = getFeature("mesh.morphAttributes")!;
    const p = { attribute: "COLOR_0_VEC3", delta: "snorm8" };
    const { json } = embeddedJson(f, p);
    const m = f.mutants!.find((x) => x.id === "signed-deltas-read-as-unsigned")!;
    m.rewrite!(json, p);
    expect(redSeen(json)).toBe(true);
  });
});

describe("Container_GLB", () => {
  const f = getFeature("container.glb")!;
  it("is rendered from the GLB; every permutation reads green and each GLB mutant breaks the plate", () => {
    for (const e of manifestFor({ features: [f.id], layouts: ["cells"] })) expect(e.container).toBe("glb");
    for (const p of validPermutations(f).valid) {
      const { doc, markers } = cellOf(f, p);
      const glb = doc.finish("glTF-Binary", "t").get("t.glb")!;
      expect(verdict(glbToEmbeddedJson(glb), markers), JSON.stringify(p)).toEqual([]);
      for (const m of f.mutants!) expect(verdict(glbToEmbeddedJson(m.rewriteGlb!(glb.slice(), p)), markers).length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
    }
  });
  it("binTail makes byteLength shorter than the BIN chunk, extended padding moves the BIN chunk", () => {
    const j = (p: object) => {
      const { doc } = cellOf(f, p as never);
      const glb = doc.finish("glTF-Binary", "t").get("t.glb")!;
      return { glb, json: glbToEmbeddedJson(glb) };
    };
    const a = j({ jsonPad: "spaces", binTail: 0 });
    const b = j({ jsonPad: "spaces+8", binTail: 3 });
    expect(b.glb.length).toBeGreaterThan(a.glb.length + 8);
    expect(b.json.buffers[0].byteLength % 4).not.toBe(0);
  });
});
