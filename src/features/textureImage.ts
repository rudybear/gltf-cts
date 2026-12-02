/**
 * Texture_Image (texture.image): image format PNG / JPEG x image source uri / bufferView / data URI.
 *
 * The material is baseColorFactor (1, 0.3, 0.05) (ORANGE, red-class) x a 128x128 atlas of four 64-texel
 * tiles; the marker shows the TOP-LEFT tile only:
 *   check tile   cyan texels (0,255,255), lighter-cyan check glyph: orange x cyan = green, so the check
 *                is green only if the image was fetched AND decoded;
 *   cross tiles  white texels, black cross: orange x white = orange-red with a black X.
 * So every failure reads red: image not loaded (white/none texture: just the orange factor), vertically
 * flipped or mis-oriented decode (lands on a cross tile), BGR decode (cyan -> yellow x orange = red).
 * JPEG is lossy, so the art is flat colour regions (tiles are 8-aligned); samples sit in flat regions.
 * The "uri" source is an external file and only exists in the glTF/ folder layout (the Doc forces it only
 * there; glTF-Binary falls back to a bufferView and glTF-Embedded to a data URI, as those containers are
 * self-contained). Both formats are written by the repo's deterministic PNG / baseline JPEG encoders.
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { simulateStack, type Interp } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage } from "../raster/image";
import { FLAT_POINTS, LINEAR_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

const TILE = 64;
export const IMAGE_FACTOR: [number, number, number, number] = [1, 0.3, 0.05, 1];

export function imageAtlas(): RGBAImage {
  const cross = glyphTile("cross", TILE, [255, 255, 255, 255], [0, 0, 0, 255]);
  const check = glyphTile("check", TILE, [0, 255, 255, 255], [0, 200, 200, 255]);
  const img = new RGBAImage(TILE * 2, TILE * 2, [255, 255, 255, 255]);
  img.blit(check, 0, 0);
  img.blit(cross, TILE, 0);
  img.blit(cross, 0, TILE);
  img.blit(cross, TILE, TILE);
  return img;
}
export const resolveImageAtlas = (): RGBAImage => imageAtlas();
const WIN = { u: [1 / 128, 63 / 128] as [number, number], v: [1 / 128, 63 / 128] as [number, number] };

const interpOf = (viewer: Params): Interp => ({
  skip: viewer.decoded === false ? { tex: true } : {},
  flipV: viewer.orientation === "flipped",
  swapRB: viewer.channels === "BGR"
});

const mutants: Mutant[] = [
  { id: "image-not-loaded", covers: ["texture.source", "image.uri", "image.bufferView", "image.mimeType", "image.mimeType=image/png", "image.mimeType=image/jpeg", "behaviour.data-uri", "behaviour.external-uri"], description: "the image fails to load/decode: no texture, factor only", mutate: (p) => ({ ...p, decoded: false }) },
  { id: "decoded-upside-down", covers: ["texture.source", "behaviour.texture-origin-top-left"], description: "the decoded image is flipped vertically", mutate: (p) => ({ ...p, orientation: "flipped" }) },
  { id: "bgr-decode", covers: ["texture.source", "image.mimeType", "image.mimeType=image/png", "image.mimeType=image/jpeg"], description: "decoder returns BGR instead of RGB", mutate: (p) => ({ ...p, channels: "BGR" }) },
  {
    id: "jpeg-not-supported", covers: ["image.mimeType", "image.mimeType=image/jpeg"],
    description: "JPEG images are not decoded (PNG only)",
    mutate: (p) => (p.format === "JPEG" ? { ...p, decoded: false } : p)
  }
];

export const textureImage: FeatureModule = registerFeature({
  id: "texture.image",
  group: "Texture_Image",
  summary: "Image format PNG/JPEG x source uri/bufferView/data URI: an orange factor times the decoded image turns green only if the image loaded.",
  axes: [
    { name: "format", values: ["PNG", "JPEG"] },
    { name: "source", values: ["uri", "bufferView", "dataUri"] }
  ],
  oracle: "uvSelect",
  covers: [
    "texture.source",
    "image.uri",
    "image.bufferView",
    "image.mimeType",
    "image.mimeType=image/png",
    "image.mimeType=image/jpeg",
    "behaviour.data-uri",
    "behaviour.external-uri",
    "behaviour.texture-origin-top-left"
  ],
  coverWhere: {
    "image.uri": { source: ["uri"] },
    "image.bufferView": { source: ["bufferView"] },
    "image.mimeType=image/png": { format: ["PNG"] },
    "image.mimeType=image/jpeg": { format: ["JPEG"] },
    "behaviour.data-uri": { source: ["dataUri"] },
    "behaviour.external-uri": { source: ["uri"] }
  },
  coverNotes: {
    "image.uri": "external image files exist only in the glTF/ folder layout; the GLB and embedded variants (what the renderers load) use a bufferView / data URI instead",
    "behaviour.external-uri": "external image files exist only in the glTF/ folder layout, which the render harness does not load",
    "behaviour.data-uri": "a data URI image is only emitted in the glTF-Embedded layout (not in GLB)"
  },
  mutants,
  build(p, cell) {
    const jpeg = p.format === "JPEG";
    const source = p.source === "uri" ? "uri" : p.source === "bufferView" ? "bufferView" : "dataUri";
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    addMaterialQuad(cell, {
      name: "image", center, size, layer: 1, uv0: WIN,
      material: {
        name: "image",
        baseColorFactor: IMAGE_FACTOR,
        baseTex: { img: { name: jpeg ? "atlas_jpeg" : "atlas_png", image: imageAtlas(), format: jpeg ? "jpeg" : "png", source }, sampler: LINEAR_CLAMP }
      }
    });
    addStackMarker(cell, "image", center, size, 1, {
      layers: [{ id: "image", uv0: WIN, mat: { factor: IMAGE_FACTOR, tex: { image: "atlas", texCoord: 0 } } }]
    }, FLAT_POINTS);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = interpOf(viewer);
    return markers.map((m) => simulateStack(m, resolveImageAtlas, interp));
  }
});
