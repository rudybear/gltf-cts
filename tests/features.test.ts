import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, listFeatures, planTests, registerFeature, validPermutations, textureSampler } from "../src";

describe("feature registry & Texture_Sampler asset", () => {
  it("registers sampler.wrap and rejects duplicates", () => {
    expect(getFeature("sampler.wrap")).toBe(textureSampler);
    expect(listFeatures().map((f) => f.id)).toContain("sampler.wrap");
    expect(() => registerFeature(textureSampler)).toThrow(/duplicate/);
  });

  it("the built glTF carries exactly the marker UVs and sampler the oracle simulates", () => {
    for (const plan of planTests({ features: ["sampler.wrap"] })) {
      const { doc, markers } = buildCellAsset(plan);
      const j = doc.json;
      const m = markers[0];
      const mesh = j.meshes.find((x: { name: string }) => x.name === "marker.wrap");
      const acc = j.accessors[mesh.primitives[0].attributes.TEXCOORD_0];
      const bv = j.bufferViews[acc.bufferView];
      const f = new Float32Array(doc.bin().buffer.slice(bv.byteOffset, bv.byteOffset + bv.byteLength));
      // vertex order BL, BR, TR, TL: BL = (u0, v1), TR = (u1, v0)
      expect([f[0], f[1], f[4], f[5]]).toEqual([m.uvSelect!.u[0], m.uvSelect!.v[1], m.uvSelect!.u[1], m.uvSelect!.v[0]]);
      const matIdx = mesh.primitives[0].material;
      const tex = j.textures[j.materials[matIdx].pbrMetallicRoughness.baseColorTexture.index];
      if (plan.params.samplerPresent) {
        const s = j.samplers[tex.sampler];
        expect(s).toMatchObject({ magFilter: 9728, minFilter: 9728 });
        const gl = { REPEAT: 10497, CLAMP_TO_EDGE: 33071, MIRRORED_REPEAT: 33648 } as const;
        expect(s.wrapS).toBe(gl[plan.params.wrapS as keyof typeof gl]);
        expect(s.wrapT).toBe(gl[plan.params.wrapT as keyof typeof gl]);
      } else {
        expect(tex.sampler).toBeUndefined();
        expect((j.samplers ?? []).some((x: { magFilter?: number }) => x.magFilter === 9728)).toBe(false); // only the label sampler exists
      }
      // marker z-layer sits above the backplate
      expect(m.box.min[2]).toBeGreaterThan(0);
    }
  });

  it("the full set has stable names Texture_Sampler_01..10", () => {
    expect(planTests({ features: ["sampler.wrap"] }).map((p) => p.name)).toEqual(Array.from({ length: 10 }, (_, i) => `Texture_Sampler_${String(i + 1).padStart(2, "0")}`));
    expect(validPermutations(textureSampler).valid).toHaveLength(10);
  });

  it("names stay stable under --where filters", () => {
    const sub = planTests({ features: ["sampler.wrap"], where: { wrapS: ["MIRRORED_REPEAT"] } });
    const full = planTests({ features: ["sampler.wrap"] });
    for (const p of sub) expect(full.find((x) => x.name === p.name)!.params).toEqual(p.params);
    expect(sub).toHaveLength(3);
  });
});
