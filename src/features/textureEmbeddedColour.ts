/**
 * Texture_EmbeddedColour (texture.embeddedColour): colour-space and orientation data embedded in an image file MUST / SHOULD be ignored.
 *   l.2447   "Any color space information (such as ICC profiles, rendering intents, and/or gamma values) found in images MUST be ignored"
 *   l.2478-2480 PNG: cHRM, gAMA, iCCP, sBIT, sRGB ... chunks SHOULD be ignored by clients
 *   l.2534   JPEG: an embedded ICC profile MUST be ignored
 *   l.2535   JPEG: Exif data SHOULD be ignored (its orientation tag included: the stored texel (0, 0) stays the texture's top-left corner)
 * Issue KhronosGroup/glTF-Sample-Assets#179 (a viewer that applies the file's colour data or orientation).
 *
 * Every cell is one plate, the design of Texture_Image / Texture_ColorSpace, whose image file CARRIES the extra data:
 *   png-iccp     iCCP chunk with a profile whose red and green colorants are exchanged (src/raster/colourData.ts)       } art "atlas": factor orange (1, 0.3, 0.05) x a CYAN
 *   png-chrm     cHRM chunk with the red / green chromaticities exchanged + gAMA 45455 (sRGB's gamma)                    } check tile = GREEN. Honouring the data swaps red and
 *   jpeg-icc     APP2 ICC_PROFILE with the same exchanged-colorant profile                                              } green: cyan -> magenta, the plate turns RED.
 *   png-gama     gAMA 100000 (the data is "linear"); art "self" of Texture_ColorSpace (T = (55, 255, 0), F = (0.95, 0.3, 1)): honouring the gamma
 *                brightens the texel as if sRGB had not been decoded: green -> olive (not green; a monotone curve cannot make it red).
 *   jpeg-exifN   Exif orientation N (2, 3, 4, 6, 7, 8) on the 4-tile atlas: the check tile is stored top-left; a viewer that honours the tag moves it away and the
 *                window shows a red X tile (orientation 5, the transpose, leaves the top-left tile in place and cannot be observed).
 * Mutants are the assets a conforming viewer would need to show what a data-honouring viewer shows: the image re-encoded WITH the conversion applied and WITHOUT the
 * chunk / segment. Marker: reveal, five flat sample points. A browser image decoder that honours the data is the finding (see expected-failures.json); the harness does not
 * emulate anything: the PNG / JPEG bytes are fed to each engine as they are.
 * The sRGB chunk is not a cell of its own: a decoder gives it priority over gAMA / cHRM, and honouring it (sRGB is the working space) changes no texel.
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { dataUri } from "../builder/bytes";
import { evalStack, linearToSrgb8, type ResolveImage, type SimLayer } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { applyOrientation, iccSwapRedGreen, jpegExifOrientationSegment, jpegIccSegment, jpegInsert, mapTexels, pngChunks, SWAPPED_CHRM, swapRedGreen } from "../raster/colourData";
import { encodeJpeg } from "../raster/jpeg";
import { encodePng, encodePngKind } from "../raster/png";
import { FLAT_POINTS, FULL_UV, LINEAR_CLAMP, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { imageAtlas, IMAGE_FACTOR } from "./textureImage";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

type V4 = [number, number, number, number];
interface Carrier {
  format: "png" | "jpeg";
  art: "atlas" | "self";
  /** the file's extra data */
  data: string;
  orientation?: number;
}
export const CARRIERS: Record<string, Carrier> = {
  "png-iccp": { format: "png", art: "atlas", data: "iCCP" },
  "png-chrm": { format: "png", art: "atlas", data: "cHRM" },
  "png-gama": { format: "png", art: "self", data: "gAMA" },
  "jpeg-icc": { format: "jpeg", art: "atlas", data: "ICC" },
  ...Object.fromEntries([2, 3, 4, 6, 7, 8].map((o) => [`jpeg-exif${o}`, { format: "jpeg", art: "atlas", data: "Exif", orientation: o } as Carrier]))
};
const NAMES = Object.keys(CARRIERS);

const WIN = { u: [1 / 128, 63 / 128] as [number, number], v: [1 / 128, 63 / 128] as [number, number] };
const SELF_T: RGBA = [55, 255, 0, 255];
const SELF_F: [number, number, number, number] = [0.95, 0.3, 1, 1];
const selfTile = (): RGBAImage => glyphTile("check", 64, SELF_T, [180, 255, 60, 255]);
const artOf = (c: Carrier): RGBAImage => (c.art === "self" ? selfTile() : imageAtlas());
const factorOf = (c: Carrier): V4 => (c.art === "self" ? SELF_F : IMAGE_FACTOR);

/** The file bytes: the art with the extra data. */
export function fileOf(name: string): Uint8Array {
  const c = CARRIERS[name];
  const art = artOf(c);
  if (c.format === "png") {
    const chunks = c.data === "iCCP" ? [pngChunks.iCCP(iccSwapRedGreen())]
      : c.data === "cHRM" ? [pngChunks.cHRM(SWAPPED_CHRM), pngChunks.gAMA(0.45455)]
      : [pngChunks.gAMA(1)];
    return encodePngKind(art, { colorType: 2, bitDepth: 8, chunks });
  }
  const segs = c.data === "ICC" ? [jpegIccSegment(iccSwapRedGreen())] : [jpegExifOrientationSegment(c.orientation!)];
  return jpegInsert(encodeJpeg(art), segs);
}

/** The image a viewer that HONOURS the file's extra data shows (the art converted); the correct viewer shows the art itself. */
export function honouredArt(name: string): RGBAImage {
  const c = CARRIERS[name];
  const art = artOf(c);
  if (c.data === "gAMA") return mapTexels(art, (_x, _y, t) => [linearToSrgb8(t[0] / 255), linearToSrgb8(t[1] / 255), linearToSrgb8(t[2] / 255), t[3]]);
  if (c.data === "Exif") return applyOrientation(art, c.orientation!);
  return swapRedGreen(art);
}

type ViewerId = "correct" | "honours-iccp" | "honours-chrm" | "honours-gama" | "honours-jpeg-icc" | "honours-exif";
const dataOf = (id: ViewerId): string | undefined => ({ "honours-iccp": "iCCP", "honours-chrm": "cHRM", "honours-gama": "gAMA", "honours-jpeg-icc": "ICC", "honours-exif": "Exif" } as Record<string, string>)[id];
const honours = (p: Params, id: ViewerId): boolean => dataOf(id) === CARRIERS[String(p.carrier)].data;

const layerOf = (c: Carrier): SimLayer => ({ id: "plate", uv0: c.art === "self" ? FULL_UV : WIN, mat: { factor: factorOf(c), tex: { image: "art", texCoord: 0 } } });
function colours(name: string, id: ViewerId): Colour[] {
  const c = CARRIERS[name];
  const resolve: ResolveImage = () => (dataOf(id) === c.data ? honouredArt(name) : artOf(c));
  return FLAT_POINTS.map((p) => classifyColour(evalStack({ layers: [layerOf(c)] }, p.s, p.t, resolve)) as Colour);
}

/** A viewer that honours the data shows the converted image: re-encode it without the data (what a conforming viewer must be given to see the same). */
const rewrite = (id: ViewerId) => (json: GltfJson, p: Params): void => {
  const name = String(p.carrier);
  const c = CARRIERS[name];
  const mat = (json.materials ?? []).find((m: GltfJson) => m.name === "plate")!;
  const src = json.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source as number;
  const img = honouredArt(name);
  json.images[src].uri = dataUri(c.format === "png" ? encodePng(img) : encodeJpeg(img), c.format === "png" ? "image/png" : "image/jpeg");
  delete json.images[src].bufferView;
  void id;
};
const defs: { id: Exclude<ViewerId, "correct">; description: string; covers: string[] }[] = [
  { id: "honours-iccp", description: "the PNG's iCCP profile is applied: the image is converted to sRGB (red and green swapped by the fixture's profile)", covers: ["behaviour.png-embedded-colour-ignored"] },
  { id: "honours-chrm", description: "the PNG's cHRM chromaticities (with gAMA) are applied: the image is converted to sRGB (red and green swapped)", covers: ["behaviour.png-embedded-colour-ignored"] },
  { id: "honours-gama", description: "the PNG's gAMA 1.0 is applied: the stored values are taken as linear light and re-encoded for display (brighter)", covers: ["behaviour.png-embedded-colour-ignored"] },
  { id: "honours-jpeg-icc", description: "the JPEG's ICC profile is applied: the image is converted to sRGB (red and green swapped)", covers: ["behaviour.jpeg-icc-ignored"] },
  { id: "honours-exif", description: "the JPEG's Exif orientation is applied: the image is rotated / mirrored before it becomes the texture", covers: ["behaviour.jpeg-exif-ignored", "behaviour.texture-origin-top-left"] }
];
const mutants: Mutant[] = defs.map((d) => ({
  id: d.id,
  description: d.description,
  covers: d.covers,
  mutate: (p) => (honours(p, d.id) ? { ...p, viewer: d.id } : p),
  appliesTo: (p) => honours(p, d.id),
  rewrite: rewrite(d.id)
}));

export const textureEmbeddedColour: FeatureModule = registerFeature({
  id: "texture.embeddedColour",
  group: "Texture_EmbeddedColour",
  summary: "Colour-space data (PNG iCCP / gAMA / cHRM, JPEG ICC) and Exif orientation embedded in an image must be ignored: a viewer that honours them swaps red and green, brightens the texel, or rotates the check tile away.",
  axes: [{ name: "carrier", values: NAMES }],
  oracle: "reveal",
  covers: ["behaviour.png-embedded-colour-ignored", "behaviour.jpeg-icc-ignored", "behaviour.jpeg-exif-ignored", "behaviour.texture-origin-top-left", "image.mimeType=image/png", "image.mimeType=image/jpeg"],
  coverWhere: {
    "behaviour.png-embedded-colour-ignored": { carrier: ["png-iccp", "png-chrm", "png-gama"] },
    "behaviour.jpeg-icc-ignored": { carrier: ["jpeg-icc"] },
    "behaviour.jpeg-exif-ignored": { carrier: NAMES.filter((n) => n.startsWith("jpeg-exif")) },
    "behaviour.texture-origin-top-left": { carrier: NAMES.filter((n) => n.startsWith("jpeg-exif")) },
    "image.mimeType=image/png": "implicit",
    "image.mimeType=image/jpeg": "implicit"
  },
  coverNotes: { "behaviour.png-embedded-colour-ignored": "the gAMA cell fails not green (olive): a gamma curve cannot turn the plate red; the iCCP and cHRM cells turn red. An sRGB chunk is not observable (it changes no texel)." },
  mutants,
  build(p, cell) {
    const name = String(p.carrier);
    const c = CARRIERS[name];
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    const uv0 = c.art === "self" ? FULL_UV : WIN;
    addMaterialQuad(cell, {
      name: "plate", center, size, layer: 1, uv0,
      material: { name: "plate", baseColorFactor: factorOf(c), baseTex: { img: { name: `emb_${name}`, image: artOf(c), format: c.format, bytes: fileOf(name) }, sampler: c.art === "self" ? NEAREST_CLAMP : LINEAR_CLAMP } }
    });
    addStackMarker(cell, "plate", center, size, 1, { layers: [layerOf(c)] }, FLAT_POINTS);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
    return markers.map(() => colours(String(viewer.carrier), id));
  }
});
