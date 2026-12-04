/**
 * KHR_texture_basisu (ext.basisu). Spec: gltf/extensions/2.0/Khronos/KHR_texture_basisu/README.md
 *   l.28-34   KTX v2 images with Basis Universal supercompression as texture sources; engines transcode at runtime. images referenced by the
 *             extension's `source` may use mimeType image/ktx2 (l.32, GLB: l.71, l.91-101)
 *   l.38-69   texture.extensions.KHR_texture_basisu.source = image index; with a core fallback `texture.source` (a PNG) a viewer that does not
 *             implement the extension loads the fallback ("will load image.ktx2 in clients that support this extension, otherwise image.png")
 *   l.104-134 "Using Without a Fallback": KHR_texture_basisu in extensionsUsed AND extensionsRequired, `texture.source` omitted
 *   l.142-170 two Basis formats: ETC1S + BasisLZ (supercompressionScheme 1) and UASTC (scheme 0 none, or 2 Zstandard)
 *   l.146-153 RGB / RGBA textures (sRGB transfer function for colour data, alpha never sRGB); ETC1S RGBA = two DFD channels (RGB + AAA), UASTC RGBA one
 *   l.186-189 colour data: BT709 primaries + sRGB transfer function in the DFD
 *   l.193-194 a texture whose sampler uses mipmap minification, or has no sampler, SHOULD have a full mip pyramid; otherwise the engine
 *             decompresses and generates the mipmaps
 *   l.195     width / height multiples of 4 (here 128, powers of two)
 *   l.184-185 KTXswizzle rgba, KTXorientation rd (top-left origin, like glTF images: a KTX2 image must NOT be flipped)
 *   l.200     2D KTX images
 *
 * Design (uvSelect family; flat ambient): one quad showing the whole 128x128 image, sampled at twelve points: four frame band midpoints, the
 * check stroke and seven points in a 16x16 block in the TOP-LEFT corner (the block makes the image vertically asymmetric, so a vertical flip is detected).
 *   - Optional form (`form=fallback`): texture.source is a PNG red X, the KTX2 image holds the green check. A viewer that ignores the
 *     extension shows the red X.
 *   - Required form (`form=required`): no texture.source, KHR_texture_basisu in extensionsRequired. All three renderers implement the
 *     extension, so this is NOT a mustRefuse test (a viewer that decodes the image shows the check; one that cannot shows the untextured
 *     material, i.e. not green). The "refusal" path of an unsupported required extension is already covered by ext.required.
 *   - Alpha slot: a RGBA KTX2 (ETC1S RGB+AAA / UASTC RGBA) under alphaMode MASK on top of a green plate. The ink texels are green opaque (alpha 255), the
 *     rest has alpha 0 (green RGB padding near the ink, RED far from it): a viewer that honours the alpha channel shows the green plate through the holes, one that drops it shows red.
 * Encoding axis: UASTC+Zstd (scheme 2), UASTC raw (scheme 0), ETC1S/BasisLZ (scheme 1). Blobs: scripts/gen-ktx2.ts (ktx2-encoder 0.6.0, Basis
 * Universal 2.50 wasm), committed in blobs/basisuBlobs.ts. Mip axis: full pyramid (8 levels) or a single level; sampler axis: none (default
 * sampler, l.193) or LINEAR / LINEAR_MIPMAP_LINEAR clamp.
 * Mutants (JSON rewrites): ignores the extension (fallback shown / required: untextured), flips the KTX2 image vertically, ignores the alpha channel.
 */
import { fromB64 } from "../../builder/bytes";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { classifyColour } from "../../raster/markers";
import { GREEN_FACTOR } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { alphaImage, BASISU_SAMPLES, BASISU_SIZE, checkImage, fallbackImage } from "./basisuImages";
import { blobKey, ENCODINGS, type BasisuEncoding } from "./basisuVariants";
import { BASISU_BLOBS } from "./blobs/basisuBlobs";
import { addUvQuad, atQuad, materialNamed, meshNamed, NEAREST_CLAMP, readFloats, writeFloats, type GltfJson, type V2 } from "./uvCommon";

export const EXT = "KHR_texture_basisu";

/** Hole texels of the alpha image (alpha 0 with a clean radius), spread over the image: the points that show RED when the alpha is dropped. */
export function holePoints(): { s: number; t: number }[] {
  const a = alphaImage();
  const clean = (x: number, y: number) => {
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) if (a.get(x + dx, y + dy)[3] !== 0) return false;
    return true;
  };
  const found: [number, number][] = [];
  for (let y = 24; y < BASISU_SIZE - 20; y += 8) for (let x = 24; x < BASISU_SIZE - 20; x += 8) if (clean(x, y)) found.push([x, y]);
  if (found.length < 4) throw new Error("basisu alpha image: not enough hole points");
  const pick = [0, Math.floor(found.length / 3), Math.floor((2 * found.length) / 3), found.length - 1].map((i) => found[i]);
  return pick.map(([x, y]) => ({ s: (x + 0.5) / BASISU_SIZE, t: (y + 0.5) / BASISU_SIZE }));
}
const samplesOf = (p: Params) => (p.slot === "alpha" ? [...BASISU_SAMPLES, ...holePoints()] : BASISU_SAMPLES);

export type ViewerId = "correct" | "ktx2-mimetype-rejected" | "ignores-extension" | "flips-v" | "ignores-alpha";

/** What a viewer sees at the marker's sample points. */
export function colours(p: Params, viewer: ViewerId): Colour[] {
  const alpha = p.slot === "alpha";
  const ktx = alpha ? alphaImage() : checkImage();
  const fb = fallbackImage();
  const grey: Colour = "other"; // untextured material / backplate: neither green nor red
  return samplesOf(p).map((pt) => {
    if (viewer === "ignores-extension" || viewer === "ktx2-mimetype-rejected") {
      // fallback form: the PNG X (opaque, drawn in the slot); required form: no source at all
      if (p.form === "required") return grey;
      return classifyColour(fb.get(Math.min(127, Math.floor(pt.s * BASISU_SIZE)), Math.min(127, Math.floor(pt.t * BASISU_SIZE)))) as Colour;
    }
    const t = viewer === "flips-v" ? 1 - pt.t : pt.t;
    const px = ktx.get(Math.min(127, Math.floor(pt.s * BASISU_SIZE)), Math.min(127, Math.floor(t * BASISU_SIZE)));
    if (alpha && viewer !== "ignores-alpha" && px[3] < 128) return "green"; // the green plate behind the masked quad
    return classifyColour(px) as Colour;
  });
}

function bakeRewrite(id: ViewerId) {
  return (json: GltfJson, p: Params): void => {
    const mat = materialNamed(json, "basisu")!;
    const info = mat.pbrMetallicRoughness?.baseColorTexture ?? mat.emissiveTexture;
    if (id === "ktx2-mimetype-rejected" && p.form !== "fallback") return; // required form: no fallback to fall back to
    if (id === "ignores-extension" || id === "ktx2-mimetype-rejected") {
      delete json.textures[info.index].extensions;
      json.extensionsUsed = (json.extensionsUsed ?? []).filter((e: string) => e !== EXT);
      if (!json.extensionsUsed.length) delete json.extensionsUsed;
      delete json.extensionsRequired;
    } else if (id === "flips-v") {
      const prim = meshNamed(json, "marker.basisu")!.primitives[0];
      const uv = readFloats(json, prim.attributes.TEXCOORD_0);
      writeFloats(json, prim.attributes.TEXCOORD_0, uv.map((v, i) => (i % 2 ? 1 - v : v)));
    } else if (id === "ignores-alpha") {
      delete mat.alphaMode;
      delete mat.alphaCutoff;
    }
  };
}

const effective = (id: ViewerId) => (p: Params): boolean => {
  if (id === "ignores-alpha" && p.slot !== "alpha") return false;
  // vertical flip is invisible in the alpha design (ink and holes both show green)
  if (id === "flips-v" && p.slot === "alpha") return false;
  if (id === "ktx2-mimetype-rejected" && p.form !== "fallback") return false;
  return colours(p, id).some((c) => c !== "green");
};

const mutantSpec: { id: ViewerId; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_texture_basisu: the core texture.source (PNG red X) is used; without a fallback the texture has no image (untextured material)", covers: ["KHR_texture_basisu/source", "KHR_texture_basisu/behaviour.extension-source-preferred", "KHR_texture_basisu/behaviour.no-fallback-requires-required"] },
  { id: "ktx2-mimetype-rejected", description: "A viewer that implements the extension but validates image.mimeType against the core enum (image/jpeg, image/png) rejects the image/ktx2 source: the texture falls back to the core texture.source (the PNG red X)", covers: ["KHR_texture_basisu/behaviour.ktx2-mimetype-allowed"] },
  { id: "flips-v", description: "The KTX2 image is uploaded vertically flipped (a GL loader that forgets that KTX2 / glTF images are top-left origin, KTXorientation rd)", covers: ["KHR_texture_basisu/behaviour.swizzle-orientation-constraints"] },
  { id: "ignores-alpha", description: "The decoded alpha channel (ETC1S AAA slice / UASTC RGBA) is dropped: the texture is treated as opaque", covers: ["KHR_texture_basisu/behaviour.ktx-header-etc1s-uastc"] }
];
const mutants: Mutant[] = mutantSpec.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: effective(s.id),
  rewrite: bakeRewrite(s.id)
}));

export const basisuModule: FeatureModule = registerFeature({
  id: "ext.basisu",
  group: "KHR_texture_basisu",
  summary: "KHR_texture_basisu: KTX2 / Basis Universal (ETC1S, UASTC) texture sources, with a PNG fallback (a viewer ignoring the extension shows a red X) or required without one.",
  axes: [
    { name: "form", values: ["fallback", "required"] },
    { name: "encoding", values: ENCODINGS },
    { name: "mips", values: ["full", "none"] },
    { name: "slot", values: ["baseColor", "emissive", "alpha"] },
    { name: "sampler", values: ["none", "linearMip", "nearest"] }
  ],
  valid(p) {
    if (p.slot === "alpha") {
      if (p.encoding === "uastcRaw") return "alpha textures are encoded as UASTC+Zstd or ETC1S only";
      if (p.mips !== "full" || p.sampler !== "nearest") return "alpha textures: one mip chain, nearest sampler (hard mask edges)";
      return true;
    }
    if (p.sampler === "nearest") return "nearest sampler only for the alpha mask";
    if (p.slot === "emissive" && (p.mips !== "full" || p.sampler !== "none")) return "emissive: default sampler, full mip chain";
    return true;
  },
  oracle: "uvSelect",
  extensionsUsed: [EXT],
  covers: [
    "KHR_texture_basisu/source", "KHR_texture_basisu/behaviour.extension-source-preferred", "KHR_texture_basisu/behaviour.no-fallback-requires-required", "KHR_texture_basisu/behaviour.ktx-header-etc1s-uastc",
    "KHR_texture_basisu/behaviour.mip-pyramid-when-minified", "KHR_texture_basisu/behaviour.swizzle-orientation-constraints", "KHR_texture_basisu/behaviour.ktx2-mimetype-allowed"
  ],
  coverWhere: {
    "KHR_texture_basisu/behaviour.extension-source-preferred": { form: ["fallback"] },
    "KHR_texture_basisu/behaviour.no-fallback-requires-required": { form: ["required"] },
    "KHR_texture_basisu/behaviour.mip-pyramid-when-minified": { mips: ["full"], sampler: ["linearMip"] },
    "KHR_texture_basisu/behaviour.swizzle-orientation-constraints": { slot: ["baseColor", "emissive"] },
    "KHR_texture_basisu/behaviour.ktx2-mimetype-allowed": { form: ["fallback"] }
  },
  coverNotes: {
    "KHR_texture_basisu/behaviour.no-fallback-requires-required": "all three renderers implement the extension, so the required form is judged by the decoded content (green check), not by refusal; without support the quad is untextured (not green)",
    "KHR_texture_basisu/behaviour.mip-pyramid-when-minified": "the quad is magnified on screen, so only level 0 is sampled: only a decoder that fails on the mip chain is caught",
    "KHR_texture_basisu/behaviour.ktx2-mimetype-allowed": "every asset references the KTX2 as image/ktx2 (README l.32, l.71); mutant ktx2-mimetype-rejected models a strict core reader that only accepts image/jpeg and image/png for `image.mimeType` and drops the KTX2 source: the PNG fallback X shows"
  },
  mutants,
  build(p, cell) {
    const scene = cell.scene;
    const doc = scene.doc;
    const alpha = p.slot === "alpha";
    const required = p.form === "required";
    let source: number | undefined;
    if (!required) source = scene.image("basisu_fallback", fallbackImage());
    const bytes = fromB64(BASISU_BLOBS[blobKey({ encoding: p.encoding as BasisuEncoding, mips: p.mips === "full", kind: alpha ? "alpha" : "check" })]);
    const imageName = `basisu_${p.encoding}_${p.mips === "full" ? "mips" : "nomips"}_${alpha ? "alpha" : "check"}`;
    const known = doc.images.findIndex((i) => i.name === imageName); // sheets share one document between cells
    const ktx = known >= 0 ? known : doc.addImage(imageName, bytes, "image/ktx2");
    const sampler =
      p.sampler === "linearMip" ? scene.sampler({ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 })
      : p.sampler === "nearest" ? scene.sampler(NEAREST_CLAMP)
      : undefined;
    const tex = doc.push("textures", { ...(sampler !== undefined ? { sampler } : {}), ...(source !== undefined ? { source } : {}), extensions: { [EXT]: { source: ktx } } });
    const info = { index: tex };
    const mat: Record<string, unknown> =
      p.slot === "emissive"
        ? { name: "basisu", pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 }, emissiveFactor: [1, 1, 1], emissiveTexture: info }
        : { name: "basisu", pbrMetallicRoughness: { baseColorTexture: info, metallicFactor: 0, roughnessFactor: 1 }, ...(alpha ? { alphaMode: "MASK", alphaCutoff: 0.5 } : {}) };
    const material = doc.push("materials", mat);
    const size: V2 = [0.84, 0.84];
    const uvs: V2[] = [[0, 1], [1, 1], [1, 0], [0, 0]];
    let layer = 1;
    if (alpha) {
      // the green plate that shows through the masked holes
      const back = doc.push("materials", { name: "basisu.plate", pbrMetallicRoughness: { baseColorFactor: GREEN_FACTOR, metallicFactor: 0, roughnessFactor: 1 } });
      addUvQuad(cell, { name: "marker.basisu.plate", center: [0, 0], size, layer: 1, material: back });
      layer = 2;
    }
    addUvQuad(cell, { name: "marker.basisu", center: [0, 0], size, layer, material, uvs: [uvs] });
    cell.addMarker({ id: "basisu", oracle: "uvSelect", box: cell.boxOf([0, 0], size, layer), expected: "green", samplePoints: samplesOf(p) });
  },
  finalize(p, doc) {
    if (p.form === "required") doc.json.extensionsRequired = [EXT];
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
    return markers.map(() => colours(viewer, id));
  }
});
