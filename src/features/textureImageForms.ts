/**
 * Image forms the other image modules step around (spec audit G43, G45). Specification.adoc line numbers of the local copy.
 *
 * texture.imageOpaque  (Texture_ImageOpaque, G43)
 *   l.2466  a PNG with neither an alpha channel nor a `tRNS` chunk is fully opaque (alpha 1.0).
 *   l.2516  a JPEG is always fully opaque.
 *   l.2514  a JPEG with one component (Y) gives R = G = B = Y.
 *   l.2520  JPEG start-of-frame markers SOF0, SOF1 and SOF2 are allowed: a PROGRESSIVE JPEG (SOF2) must decode.
 *   Every cell is a BLEND plate (alpha factor 1) of the image over a red X plate: the image has no alpha, so the plate must be opaque and show its green; a decoder that hands out alpha 0 for
 *   an image without alpha shows the red X. Colour cases (RGB PNG, baseline JPEG, progressive JPEG): factor orange (1, 0.3, 0.05) x a cyan texel = green. Grey cases (one-component JPEG,
 *   baseline and progressive): factor (0.1, 1, 0.1) x a white grey texel = green; grey read into the red channel only gives a dark red-brown ("not green"). The JPEGs are written by the
 *   in-repo encoder (`encodeJpeg` with `grey` / `progressive`, checked against an independent decoder when developed and by the render harness).
 *
 * texture.imageMime  (Texture_ImageMime, G45)
 *   l.2438  "Client implementations MAY need to manually determine image media types ... the following table SHOULD be used": without a usable `mimeType` the media type is derived from the first
 *   bytes (PNG 89 50 4E 47 0D 0A 1A 0A, JPEG FF D8 FF). A SHOULD rule. The glTF `mimeType` is omitted by every image written as a `uri`; the cells make the other hints useless:
 *     data-octet-png / data-octet-jpeg  the data URI header says application/octet-stream,
 *     data-no-type-png                  the data URI header names no type (`data:;base64,...`),
 *     file-no-ext-png                   the image file has no extension (glTF folder layout),
 *     file-jpg-on-png / file-png-on-jpeg  the file extension names the OTHER format (glTF folder layout).
 *   The `file-*` cases are files only in the glTF folder layout (a viewer that opens the .gltf with its sidecar files); the GLB and embedded renditions of them carry the same bytes as a
 *   bufferView / data URI. The plate is the orange x cyan check tile of texture.image: red when the image is not decoded.
 */
import { addMaterialQuad, type MatImage, type MatSpec } from "../cell/materialQuad";
import { dataUri } from "../builder/bytes";
import { linearToSrgb8, simulateStack, srgbToLinear, type Interp } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { encodePng, encodePngKind } from "../raster/png";
import { classifyColour, WHITE } from "../raster/markers";
import { FLAT_POINTS, FULL_UV, LINEAR_CLAMP, addStackMarker, plateArt } from "./materialCommon";
import { IMAGE_FACTOR, imageAtlas, resolveImageAtlas } from "./textureImage";
import { dropSlot } from "./rewrite";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

type V3 = [number, number, number];

/* ================================================================ G43 */
interface Form {
  /** The logical texel of the (flat) image. */
  texel: RGBA;
  factor: V3;
  grey: boolean;
  jpeg: boolean;
  jpegOpts?: { grey?: boolean; progressive?: boolean };
}
const CYAN: RGBA = [0, 255, 255, 255];
const ORANGE: V3 = [IMAGE_FACTOR[0], IMAGE_FACTOR[1], IMAGE_FACTOR[2]];
const GREENISH: V3 = [0.1, 1, 0.1];
export const FORMS: Record<string, Form> = {
  "png-rgb": { texel: CYAN, factor: ORANGE, grey: false, jpeg: false },
  "jpeg-baseline": { texel: CYAN, factor: ORANGE, grey: false, jpeg: true },
  "jpeg-progressive": { texel: CYAN, factor: ORANGE, grey: false, jpeg: true, jpegOpts: { progressive: true } },
  "jpeg-grey": { texel: [255, 255, 255, 255], factor: GREENISH, grey: true, jpeg: true, jpegOpts: { grey: true } },
  "jpeg-grey-progressive": { texel: [255, 255, 255, 255], factor: GREENISH, grey: true, jpeg: true, jpegOpts: { grey: true, progressive: true } }
};
const FORM_NAMES = Object.keys(FORMS);
const flat = (t: RGBA): RGBAImage => new RGBAImage(16, 16, t);
const matImage = (name: string, f: Form): MatImage =>
  f.jpeg
    ? { name: `opaque_${name}`, image: flat(f.texel), format: "jpeg", ...(f.jpegOpts ? { jpeg: f.jpegOpts } : {}) }
    : { name: `opaque_${name}`, image: flat(f.texel), bytes: encodePngKind(flat(f.texel), { colorType: 2, bitDepth: 8 }) };

type OpaqueViewer = "correct" | "alpha-zero" | "grey-as-red-only" | "image-not-loaded" | "progressive-unsupported";
/** The texel a viewer reads from the image (null: the image is not loaded and the texture reads 1.0). */
function viewerTexel(f: Form, v: OpaqueViewer): RGBA | null {
  if (v === "alpha-zero") return [f.texel[0], f.texel[1], f.texel[2], 0];
  if (v === "grey-as-red-only") return f.grey ? [f.texel[0], 0, 0, 255] : f.texel;
  if (v === "image-not-loaded") return null;
  if (v === "progressive-unsupported") return f.jpegOpts?.progressive ? null : f.texel;
  return f.texel;
}
const BACK_CROSS: V3 = [205, 30, 30];
/** Class of the BLEND plate over the red X plate. */
export function opaqueColour(f: Form, v: OpaqueViewer): Colour {
  const t = viewerTexel(f, v) ?? WHITE;
  const a = t[3] / 255;
  if (a < 0.05) return classifyColour(BACK_CROSS) as Colour;
  const lin = [0, 1, 2].map((i) => f.factor[i] * srgbToLinear(t[i]));
  const front = lin.map((x) => linearToSrgb8(x));
  return (a > 0.85 ? classifyColour(front) : "other") as Colour;
}
const opaqueApplies = (v: OpaqueViewer, only?: (f: Form) => boolean) => (p: Params): boolean => {
  const f = FORMS[String(p.form)];
  return (!only || only(f)) && opaqueColour(f, v) !== "green";
};
function rewriteImage(v: OpaqueViewer) {
  return (j: GltfJson, p: Params): void => {
    const f = FORMS[String(p.form)];
    const t = viewerTexel(f, v);
    if (t === null) { dropSlot(j, "baseColor", ["front"]); return; }
    const mat = j.materials.find((m: GltfJson) => m.name === "front");
    const src = j.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source as number;
    j.images[src].uri = dataUri(encodePng(flat(t)), "image/png");
    delete j.images[src].bufferView;
    delete j.images[src].mimeType;
  };
}
const opaqueSpec: { id: Exclude<OpaqueViewer, "correct">; description: string; covers: string[]; only?: (f: Form) => boolean }[] = [
  { id: "alpha-zero", description: "an image without an alpha channel decodes with alpha 0 (zero-initialised RGBA): the BLEND plate vanishes", covers: ["behaviour.image-without-alpha-opaque"] },
  { id: "grey-as-red-only", description: "a one-component JPEG fills only the red channel (G = B = 0) instead of R = G = B", covers: ["behaviour.jpeg-grey-expansion"], only: (f) => f.grey },
  { id: "image-not-loaded", description: "the image does not decode: the texture reads 1.0 and the factor alone shows", covers: ["behaviour.image-without-alpha-opaque", "image.mimeType=image/jpeg"] },
  { id: "progressive-unsupported", description: "progressive (SOF2) JPEGs are not decoded", covers: ["behaviour.jpeg-progressive"], only: (f) => !!f.jpegOpts?.progressive }
];
const opaqueMutants: Mutant[] = opaqueSpec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (opaqueApplies(s.id, s.only)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: opaqueApplies(s.id, s.only),
  rewrite: rewriteImage(s.id)
}));
const formsWhere = (pred: (f: Form) => boolean): { form: string[] } => ({ form: FORM_NAMES.filter((n) => pred(FORMS[n])) });

export const textureImageOpaque: FeatureModule = registerFeature({
  id: "texture.imageOpaque",
  group: "Texture_ImageOpaque",
  summary: "Images without alpha are opaque in BLEND (RGB PNG, baseline / progressive JPEG), a one-component JPEG gives R = G = B, progressive JPEG (SOF2) decodes: a BLEND plate must stay green over a red X.",
  axes: [{ name: "form", values: FORM_NAMES }],
  oracle: "reveal",
  covers: ["behaviour.image-without-alpha-opaque", "behaviour.jpeg-grey-expansion", "behaviour.jpeg-progressive", "image.mimeType=image/png", "image.mimeType=image/jpeg", "material.alphaMode=BLEND"],
  coverWhere: {
    "behaviour.image-without-alpha-opaque": { form: FORM_NAMES },
    "behaviour.jpeg-grey-expansion": formsWhere((f) => f.grey),
    "behaviour.jpeg-progressive": formsWhere((f) => !!f.jpegOpts?.progressive),
    "image.mimeType=image/png": formsWhere((f) => !f.jpeg),
    "image.mimeType=image/jpeg": formsWhere((f) => f.jpeg),
    "material.alphaMode=BLEND": { form: FORM_NAMES }
  },
  coverNotes: { "behaviour.jpeg-grey-expansion": "a grey texel read into the red channel only is 'not green' (dark), not red" },
  mutants: opaqueMutants,
  build(p, cell) {
    const f = FORMS[String(p.form)];
    const center: [number, number] = [0, 0.05];
    const size: [number, number] = [0.6, 0.5];
    addMaterialQuad(cell, { name: "back", center, size, layer: 1, uv0: FULL_UV, material: { name: "back", baseTex: { img: { name: "plate_cross", image: plateArt("cross") }, sampler: LINEAR_CLAMP } } });
    const front: MatSpec = { name: "front", alphaMode: "BLEND", baseColorFactor: [...f.factor, 1], baseTex: { img: matImage(String(p.form), f), sampler: LINEAR_CLAMP } };
    addMaterialQuad(cell, { name: "front", center, size, layer: 2, uv0: FULL_UV, material: front });
    cell.addMarker({ id: "plate", oracle: "reveal", box: cell.boxOf(center, size, 2), expected: "green", samplePoints: FLAT_POINTS, sim: { form: p.form } });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const c = opaqueColour(FORMS[String(viewer.form)], (viewer.viewer as OpaqueViewer | undefined) ?? "correct");
    return markers.map(() => FLAT_POINTS.map(() => c));
  }
});

/* ================================================================ G45 */
interface Mime { jpeg: boolean; source: "dataUri" | "uri"; dataMime?: string; fileName?: string }
export const MIMES: Record<string, Mime> = {
  "data-octet-png": { jpeg: false, source: "dataUri", dataMime: "application/octet-stream" },
  "data-octet-jpeg": { jpeg: true, source: "dataUri", dataMime: "application/octet-stream" },
  "data-no-type-png": { jpeg: false, source: "dataUri", dataMime: "" },
  "file-no-ext-png": { jpeg: false, source: "uri", fileName: "atlas_png_noext" },
  "file-jpg-on-png": { jpeg: false, source: "uri", fileName: "atlas_png_as.jpg" },
  "file-png-on-jpeg": { jpeg: true, source: "uri", fileName: "atlas_jpeg_as.png" }
};
const MIME_NAMES = Object.keys(MIMES);
const WIN = { u: [1 / 128, 63 / 128] as [number, number], v: [1 / 128, 63 / 128] as [number, number] };
const mimeInterp = (viewer: Params): Interp => ({ skip: viewer.decoded === false ? { tex: true } : {} });
const mimeMutants: Mutant[] = [
  {
    id: "media-type-not-sniffed", covers: ["behaviour.image-media-type-sniffed", "image.mimeType"],
    description: "the viewer takes the media type from the data URI header / file extension only: an image it cannot type is not decoded (the texture is absent)",
    mutate: (p) => ({ ...p, decoded: false }),
    rewrite: (j) => dropSlot(j, "baseColor", ["image"])
  }
];
export const textureImageMime: FeatureModule = registerFeature({
  id: "texture.imageMime",
  group: "Texture_ImageMime",
  summary: "SHOULD: without a usable mimeType the image type is derived from the first bytes: data URIs typed application/octet-stream or untyped, files without an extension or with the other format's extension.",
  axes: [{ name: "form", values: MIME_NAMES }],
  oracle: "uvSelect",
  covers: ["behaviour.image-media-type-sniffed", "image.mimeType", "image.uri", "behaviour.data-uri", "behaviour.external-uri", "image.mimeType=image/png", "image.mimeType=image/jpeg"],
  coverWhere: {
    "image.uri": { form: MIME_NAMES.filter((n) => MIMES[n].source === "uri") },
    "behaviour.external-uri": { form: MIME_NAMES.filter((n) => MIMES[n].source === "uri") },
    "behaviour.data-uri": { form: MIME_NAMES.filter((n) => MIMES[n].source === "dataUri") },
    "image.mimeType=image/png": { form: MIME_NAMES.filter((n) => !MIMES[n].jpeg) },
    "image.mimeType=image/jpeg": { form: MIME_NAMES.filter((n) => MIMES[n].jpeg) }
  },
  coverNotes: {
    "behaviour.image-media-type-sniffed": "SHOULD (l.2438). The file-* cases exist as files only in the glTF folder layout; the GLB / embedded renditions (what the render harness loads) carry the same bytes as a bufferView / data URI, so they check plain decoding",
    "image.uri": "glTF folder layout only (see behaviour.image-media-type-sniffed)",
    "behaviour.external-uri": "glTF folder layout only (see behaviour.image-media-type-sniffed)"
  },
  mutants: mimeMutants,
  build(p, cell) {
    const m = MIMES[String(p.form)];
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    addMaterialQuad(cell, {
      name: "image", center, size, layer: 1, uv0: WIN,
      material: {
        name: "image", baseColorFactor: IMAGE_FACTOR,
        baseTex: { img: { name: m.jpeg ? "atlas_jpeg" : "atlas_png", image: imageAtlas(), format: m.jpeg ? "jpeg" : "png", source: m.source, ...(m.dataMime !== undefined ? { dataMime: m.dataMime } : {}), ...(m.fileName ? { fileName: m.fileName } : {}) }, sampler: LINEAR_CLAMP }
      }
    });
    addStackMarker(cell, "image", center, size, 1, { layers: [{ id: "image", uv0: WIN, mat: { factor: IMAGE_FACTOR, tex: { image: "atlas", texCoord: 0 } } }] }, FLAT_POINTS);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = mimeInterp(viewer);
    return markers.map((m) => simulateStack(m, resolveImageAtlas, interp));
  }
});
