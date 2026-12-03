/** ext.basisuLinear: KTX2 normal textures with a LINEAR DFD under the lit.normalGate metal-highlight gate. */
import { read } from "ktx-parse";
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { fromB64, fromDataUri } from "../src/builder/bytes";
import { BASISU_LINEAR_BLOBS } from "../src/features/khr/blobs/basisuLinearBlobs";
import { designOf, shadeAsset, TEXEL } from "../src/features/lit/normalGate";
import { FLAT } from "../src/features/khr/basisuLinear";
import { mapSlotImages } from "../src/features/rewrite";
import { decodePng } from "../src/raster/png";
import { encodeLinear } from "../scripts/ktx2Blobs";
import { decodeKtx2 } from "./basisuDecode";

const f = getFeature("ext.basisuLinear")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const build = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers };
};
const norm = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const nOf = (t: number[]) => norm([(2 * t[0]) / 255 - 1, (2 * t[1]) / 255 - 1, (2 * t[2]) / 255 - 1]);
const deg = (a: number[], b: number[]) => (Math.acos(Math.max(-1, Math.min(1, a.reduce((s, x, i) => s + x * b[i], 0)))) * 180) / Math.PI;

describe("ext.basisuLinear", () => {
  it("has the 2 x 2 permutations; the KTX2 is referenced by KHR_texture_basisu with the PNG fallback holding the same texels", () => {
    expect(valid).toHaveLength(4);
    for (const p of valid) {
      const { json } = build(p);
      expect(json.extensionsUsed).toContain("KHR_texture_basisu");
      const tex = json.textures[json.materials.find((m: any) => m.normalTexture).normalTexture.index]; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(json.images[tex.extensions.KHR_texture_basisu.source].uri).toMatch(/^data:image\/ktx2/);
      const png = decodePng(fromDataUri(json.images[tex.source].uri));
      expect(Array.from(png.get(0, 0)).slice(0, 3)).toEqual(FLAT); // the decoy
    }
  });
  it("blobs are KTX2 containers with a LINEAR transfer function and transcode to the normal within a few degrees", async () => {
    for (const enc of ["uastc", "etc1s"]) {
      const bytes = fromB64(BASISU_LINEAR_BLOBS[`${enc}.normal`]);
      const c = read(bytes);
      expect(c.vkFormat).toBe(0);
      expect(c.dataFormatDescriptor[0].transferFunction, enc).toBe(1); // KHR_DF_TRANSFER_LINEAR
      expect(c.dataFormatDescriptor[0].colorModel, enc).toBe(enc === "etc1s" ? 163 : 166);
      const d = await decodeKtx2(bytes);
      const err = deg(nOf(Array.from(d.rgba.slice(0, 3))), nOf(TEXEL));
      expect(err, `${enc} decoded (${Array.from(d.rgba.slice(0, 3))}) vs ${TEXEL}`).toBeLessThan(enc === "uastc" ? 1.5 : 6);
    }
  });
  it("the committed blobs are what the pinned encoder produces", async () => {
    const fresh = await encodeLinear();
    expect(Object.keys(fresh).sort()).toEqual(Object.keys(BASISU_LINEAR_BLOBS).sort());
    for (const k of Object.keys(fresh)) expect(Buffer.from(fresh[k]).equals(Buffer.from(fromB64(BASISU_LINEAR_BLOBS[k]))), k).toBe(true);
  });
  it("an independent decoding viewer (the KTX2 transcoded by the Basis transcoder) shows green at every sample; ignoring the extension and the sRGB transcode are red", async () => {
    for (const p of valid) {
      const { json } = build(p);
      const d = designOf({ case: p.case, topology: "triangles" });
      const shade = (j: any) => shadeAsset(j, { lighting: d.lighting, box: d.box }); // eslint-disable-line @typescript-eslint/no-explicit-any
      // the correct viewer: decode the KTX2 and use its texels as the normal texture
      const tex = json.textures[json.materials.find((m: any) => m.normalTexture).normalTexture.index]; // eslint-disable-line @typescript-eslint/no-explicit-any
      const ktx = await decodeKtx2(fromDataUri(json.images[tex.extensions.KHR_texture_basisu.source].uri));
      const decoded = structuredClone(json);
      mapSlotImages(decoded, "normal", () => [ktx.rgba[0], ktx.rgba[1], ktx.rgba[2], 255]);
      expect(shade(decoded), JSON.stringify(p)).toEqual(["green", "green", "green", "green", "green"]);
      for (const id of ["ignores-extension", "srgb-transcode"]) {
        const clone = structuredClone(json);
        f.mutants!.find((x) => x.id === id)!.rewrite!(clone, p);
        expect(shade(clone).filter((c) => c === "red").length, `${id} ${JSON.stringify(p)}`).toBeGreaterThan(0);
      }
    }
  });
});
