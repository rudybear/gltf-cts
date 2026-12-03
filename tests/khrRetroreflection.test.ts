import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, manifestFor, planTests, validPermutations, type Params } from "../src";
import type { GltfJson } from "../src/features/khr/uvCommon";
import { EXT, isBright } from "../src/features/khr/retroreflection";

const f = getFeature("ext.retroreflection")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc } = buildCellAsset(plan);
  return JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
};

/** An independent reader: weight w per swatch half per README l.76-88 (R channel of the 2x1 mask, nearest), bright iff w >= 0.5. */
function readHalves(json: GltfJson): [boolean, boolean] {
  const m = json.materials.find((x: any) => x.name === "retro");
  const ext = json.extensionsUsed?.includes(EXT) ? m.extensions?.[EXT] : undefined;
  if (!ext) return [false, false];
  // README l.126: retro is applied to the BRDFs the other extensions replaced: no dielectric specular (specularFactor 0) leaves nothing to retro-reflect
  if (m.extensions?.KHR_materials_specular?.specularFactor === 0 && m.pbrMetallicRoughness.metallicFactor === 0) return [false, false];
  const factor = ext.retroreflectionFactor ?? 0;
  if (!ext.retroreflectionTexture) return [isBright(factor), isBright(factor)];
  const img = json.images[json.textures[ext.retroreflectionTexture.index].source];
  return [isBright(factor * maskR(img.uri, 0)), isBright(factor * maskR(img.uri, 1))];
}
import { decodePng } from "../src/raster/png";
function maskR(uri: string, x: number): number {
  const img = decodePng(Uint8Array.from(Buffer.from(uri.split(",")[1], "base64")));
  return img.get(x, 0)[0] / 255;
}

describe("KHR_materials_retroreflection (ext.retroreflection)", () => {
  it("18 cells, headlight (-Z directional light), extension listed", () => {
    expect(valid).toHaveLength(18);
    const j = asset(valid[0]);
    expect(j.extensionsUsed).toEqual(expect.arrayContaining([EXT, "KHR_lights_punctual"]));
    expect(j.extensions.KHR_lights_punctual.lights[0].type).toBe("directional");
    expect(manifestFor({ features: [f.id], layouts: ["cells"] }).every((e) => e.lighting === "asset")).toBe(true);
  });
  it("the correct reading pairs every test marker with the right reference", () => {
    for (const p of valid) {
      const j = asset(p);
      const [l, r] = readHalves(j);
      const e = manifestFor({ features: [f.id], layouts: ["cells"], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
      for (const m of e.markers.filter((x) => x.pairWith)) {
        const refBright = m.pairWith === "refBright";
        const half = m.id === "testLeft" ? l : r;
        expect(half, `${JSON.stringify(p)} ${m.id}`).toBe(refBright);
      }
    }
  });
  it("every mutant: rewritten asset read per spec == simulator; effective ones break a pair", () => {
    for (const m of f.mutants!) {
      let bites = 0;
      for (const p of valid) {
        if (m.appliesTo && !m.appliesTo(p)) {
          // declared no-op: the rewritten asset still pairs correctly
          const c = asset(p);
          m.rewrite!(c, p);
          expect(readHalves(c), `${m.id} no-op ${JSON.stringify(p)}`).toEqual(readHalves(asset(p)));
          continue;
        }
        const c = asset(p);
        m.rewrite!(c, p);
        expect(readHalves(c), `${m.id} ${JSON.stringify(p)}`).not.toEqual(readHalves(asset(p)));
        bites++;
      }
      expect(bites, m.id).toBeGreaterThan(0);
    }
  });
});
