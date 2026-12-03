import { read } from "ktx-parse";
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { fromB64, fromDataUri } from "../src/builder/bytes";
import { alphaImage, BASISU_SAMPLES, BASISU_SIZE, checkImage } from "../src/features/khr/basisuImages";
import { blobKey, BASISU_VARIANTS } from "../src/features/khr/basisuVariants";
import { BASISU_BLOBS } from "../src/features/khr/blobs/basisuBlobs";
import { colours, EXT, holePoints, type ViewerId } from "../src/features/khr/basisu";
import { materialNamed, meshNamed, readFloats, type GltfJson } from "../src/features/khr/uvCommon";
import { classifyColour } from "../src/raster/markers";
import { decodePng } from "../src/raster/png";
import { encodeAll } from "../scripts/ktx2Blobs";
import { decodeKtx2 } from "./basisuDecode";

const f = getFeature("ext.basisu")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const render = (p: Params, format: "glTF-Embedded" | "glTF-Binary" | "glTF" = "glTF-Embedded") => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc } = buildCellAsset(plan);
  return doc.finish(format, "t");
};
const asset = (p: Params) => JSON.parse(dec.decode(render(p).get("t.gltf")!)) as GltfJson;

const hole = holePoints();
const pointsOf = (p: Params) => (p.slot === "alpha" ? [...BASISU_SAMPLES, ...hole] : BASISU_SAMPLES);

/** An independent viewer: reads the glTF JSON, picks the image per KHR_texture_basisu, DECODES it (KTX2 via the Basis transcoder, PNG via decodePng) and colours the points. */
async function readAsset(json: GltfJson, p: Params): Promise<string[]> {
  const mat = materialNamed(json, "basisu")!;
  const info = mat.pbrMetallicRoughness?.baseColorTexture ?? mat.emissiveTexture;
  const tex = json.textures[info.index];
  const ext = json.extensionsUsed?.includes(EXT) ? tex.extensions?.[EXT] : undefined;
  const src = ext?.source ?? tex.source;
  const prim = meshNamed(json, "marker.basisu")!.primitives[0];
  const uv = readFloats(json, prim.attributes.TEXCOORD_0); // BL BR TR TL
  const alphaMask = mat.alphaMode === "MASK";
  if (src === undefined) return pointsOf(p).map(() => "other");
  const img = json.images[src];
  const bytes = fromDataUri(img.uri);
  let rgba: { width: number; get(x: number, y: number): number[] };
  if (img.uri.startsWith("data:image/ktx2")) {
    const d = await decodeKtx2(bytes);
    rgba = { width: d.width, get: (x, y) => Array.from(d.rgba.subarray((y * d.width + x) * 4, (y * d.width + x) * 4 + 4)) };
  } else {
    const png = decodePng(bytes);
    rgba = { width: png.width, get: (x, y) => png.get(x, y) };
  }
  return pointsOf(p).map((pt) => {
    // position inside the quad from the corner UVs (BL BR TR TL): s from the left, t from the top
    const u = uv[0] + (uv[2] - uv[0]) * pt.s;
    const vv = uv[7] + (uv[1] - uv[7]) * pt.t;
    const x = Math.min(rgba.width - 1, Math.floor(u * rgba.width));
    const y = Math.min(rgba.width - 1, Math.floor(vv * rgba.width));
    const px = rgba.get(x, y);
    if (alphaMask && px[3] < 128) return "green"; // the green plate behind
    return classifyColour(px);
  });
}

describe("KHR_texture_basisu (ext.basisu)", () => {
  it("has the expected permutation set", () => {
    // baseColor 2 forms x 3 enc x 2 mips x 2 samplers = 24, emissive 2 x 3 = 6, alpha 2 x 2 = 4
    expect(valid).toHaveLength(34);
  });
  it("asset structure: required form has no core source; optional form has the PNG fallback; image/ktx2 in every container", () => {
    for (const p of valid) {
      const j = asset(p);
      expect(j.extensionsUsed).toContain(EXT);
      const m0 = materialNamed(j, "basisu")!;
      const tex = j.textures[(m0.pbrMetallicRoughness?.baseColorTexture ?? m0.emissiveTexture).index];
      const ktx = j.images[tex.extensions[EXT].source];
      expect(ktx.uri).toMatch(/^data:image\/ktx2;base64,/);
      if (p.form === "required") {
        expect(j.extensionsRequired).toEqual([EXT]);
        expect(tex.source).toBeUndefined();
        expect(j.images.filter((i: GltfJson) => String(i.name).startsWith("basisu"))).toHaveLength(1);
      } else {
        expect(j.extensionsRequired).toBeUndefined();
        expect(j.images[tex.source].uri).toMatch(/^data:image\/png/);
        expect(tex.source).not.toBe(tex.extensions[EXT].source);
      }
    }
    const p = valid[0];
    const glb = render(p, "glTF-Binary").get("t.glb")!;
    const jl = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const gj = JSON.parse(dec.decode(glb.subarray(20, 20 + jl)));
    expect(gj.images.find((i: GltfJson) => i.mimeType === "image/ktx2").bufferView).toBeDefined();
    const folder = render(p, "glTF");
    expect([...folder.keys()].some((k) => k.endsWith(".ktx2"))).toBe(true);
  });
  it("blobs are valid KHR_texture_basisu KTX2 containers (README l.142-196)", () => {
    for (const v of BASISU_VARIANTS) {
      const bytes = fromB64(BASISU_BLOBS[blobKey(v)]);
      const c = read(bytes);
      const k = blobKey(v);
      expect(c.vkFormat, k).toBe(0); // VK_FORMAT_UNDEFINED
      expect(c.pixelWidth % 4).toBe(0);
      expect(c.pixelHeight % 4).toBe(0);
      expect([c.pixelDepth, c.layerCount, c.faceCount]).toEqual([0, 0, 1]); // 2D
      expect(c.levels.length, k).toBe(v.mips ? 8 : 1);
      expect(c.supercompressionScheme, k).toBe(v.encoding === "etc1s" ? 1 : v.encoding === "uastc" ? 2 : 0);
      const dfd = c.dataFormatDescriptor[0];
      expect(dfd.colorModel, k).toBe(v.encoding === "etc1s" ? 163 : 166); // KHR_DF_MODEL_ETC1S / UASTC
      expect(dfd.colorPrimaries).toBe(1); // BT709
      expect(dfd.transferFunction).toBe(2); // sRGB
      // channel layout: UASTC RGB / RGBA = one sample; ETC1S RGB = one, RGBA = two (RGB + AAA)
      expect(dfd.samples.length, k).toBe(v.encoding === "etc1s" && v.kind === "alpha" ? 2 : 1);
      const sw = c.keyValue.KTXswizzle, or = c.keyValue.KTXorientation;
      if (sw !== undefined) expect(String(sw).replace(/\0/g, "")).toBe("rgba");
      if (or !== undefined) expect(String(or).replace(/\0/g, "")).toBe("rd");
    }
  });
  it("blobs transcode (three.js basis_transcoder) to the expected image", async () => {
    for (const v of BASISU_VARIANTS) {
      const d = await decodeKtx2(fromB64(BASISU_BLOBS[blobKey(v)]));
      const k = blobKey(v);
      expect([d.width, d.height, d.levels, d.hasAlpha]).toEqual([BASISU_SIZE, BASISU_SIZE, v.mips ? 8 : 1, v.kind === "alpha"]);
      const p = { slot: v.kind === "alpha" ? "alpha" : "baseColor" };
      const pts = pointsOf(p as Params);
      pts.forEach((pt, i) => {
        const x = Math.floor(pt.s * BASISU_SIZE), y = Math.floor(pt.t * BASISU_SIZE);
        const o = (y * BASISU_SIZE + x) * 4;
        const isHole = i >= BASISU_SAMPLES.length;
        if (v.kind === "alpha") {
          expect(d.rgba[o + 3] < 128, `${k} point ${i} alpha ${d.rgba[o + 3]}`).toBe(isHole);
          if (!isHole) expect(classifyColour([d.rgba[o], d.rgba[o + 1], d.rgba[o + 2]]), `${k} ${i}`).toBe("green");
        } else expect(classifyColour([d.rgba[o], d.rgba[o + 1], d.rgba[o + 2]]), `${k} ${i}`).toBe("green");
      });
      // the white parts stay white-ish (the check is not smeared): the texel left of the block centre row, between block and frame
      if (v.kind === "check") {
        const src = checkImage();
        let bad = 0;
        for (let i = 0; i < src.data.length; i += 4) if (classifyColour([src.data[i], src.data[i + 1], src.data[i + 2]]) !== classifyColour([d.rgba[i], d.rgba[i + 1], d.rgba[i + 2]])) bad++;
        expect(bad, `${k} misclassified texels`).toBeLessThan(160); // of 16384: anti-aliased edge texels only
      }
      void alphaImage;
    }
  });
  it("the committed blobs are what the pinned encoder produces (deterministic)", async () => {
    const fresh = await encodeAll();
    for (const k of Object.keys(fresh)) expect(Buffer.from(fresh[k]).equals(Buffer.from(fromB64(BASISU_BLOBS[k]))), k).toBe(true);
    expect(Object.keys(fresh).sort()).toEqual(Object.keys(BASISU_BLOBS).sort());
  });
  it("real asset, read by an independent decoding viewer, is green; the simulator agrees; the fallback form shows red without the extension", async () => {
    for (const p of valid) {
      const read = await readAsset(asset(p), p);
      expect(read, JSON.stringify(p)).toEqual(pointsOf(p).map(() => "green"));
      expect(colours(p, "correct")).toEqual(pointsOf(p).map(() => "green"));
      const ign = colours(p, "ignores-extension");
      if (p.form === "fallback") expect(ign.filter((c) => c === "red").length).toBeGreaterThanOrEqual(2);
      else expect(ign.every((c) => c !== "green")).toBe(true);
    }
  });
  it("every mutant: rewritten asset read by the decoding viewer == simulator; effective ones are not green (red where declared)", async () => {
    for (const m of f.mutants!) {
      let bites = 0, red = 0;
      for (const p of valid) {
        const viewer = m.mutate(p);
        const effective = viewer !== p;
        expect(m.appliesTo!(p)).toBe(effective);
        const clone = asset(p);
        m.rewrite!(clone, p);
        const read = await readAsset(clone, p);
        if (!effective) {
          expect(read, `${m.id} declared a no-op on ${JSON.stringify(p)}`).toEqual(pointsOf(p).map(() => "green"));
          continue;
        }
        expect(read, `${m.id} ${JSON.stringify(p)}`).toEqual(colours(p, m.id as ViewerId));
        expect(read.some((c) => c !== "green")).toBe(true);
        bites++;
        if (read.includes("red")) red++;
      }
      expect(bites, m.id).toBeGreaterThan(0);
      if (m.id !== "flips-v") expect(red, `${m.id} never red`).toBeGreaterThan(0);
    }
  });
});
