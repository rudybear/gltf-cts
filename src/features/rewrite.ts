/** Helpers for mutant `rewrite`s that edit the generated glTF JSON the way a broken viewer reads it (browser-safe). */
import { dataUri, fromDataUri } from "../builder/bytes";
import { decodePng, encodePng } from "../raster/png";
import type { RGBA } from "../raster/image";
import type { GltfJson } from "./types";

/** Texture slots of a material, as JSON paths. */
export type Slot = "baseColor" | "emissive" | "normal" | "occlusion" | "metallicRoughness";
export const slotInfo = (m: any, slot: Slot): any => // eslint-disable-line @typescript-eslint/no-explicit-any
  slot === "baseColor" ? m.pbrMetallicRoughness?.baseColorTexture
  : slot === "metallicRoughness" ? m.pbrMetallicRoughness?.metallicRoughnessTexture
  : slot === "emissive" ? m.emissiveTexture
  : slot === "normal" ? m.normalTexture
  : m.occlusionTexture;

/** Delete a texture slot from every material (optionally only those named in `names`). */
export function dropSlot(j: GltfJson, slot: Slot, names?: string[]): void {
  for (const m of j.materials ?? []) {
    if (names && !names.includes(m.name)) continue;
    if (slot === "baseColor") delete m.pbrMetallicRoughness?.baseColorTexture;
    else if (slot === "metallicRoughness") delete m.pbrMetallicRoughness?.metallicRoughnessTexture;
    else delete m[slot === "emissive" ? "emissiveTexture" : slot === "normal" ? "normalTexture" : "occlusionTexture"];
  }
}

/**
 * Re-encode the images used by `slot` of the materials (all, or those named in `names`) with every texel mapped through `fn`.
 * The image is replaced in place, so materials sharing it are changed too: callers use it only for slot-specific images.
 */
export function mapSlotImages(j: GltfJson, slot: Slot, fn: (t: RGBA) => RGBA, names?: string[]): void {
  const done = new Set<number>();
  for (const m of j.materials ?? []) {
    if (names && !names.includes(m.name)) continue;
    const info = slotInfo(m, slot);
    if (!info) continue;
    const src = j.textures[info.index].source as number;
    if (done.has(src)) continue;
    done.add(src);
    const img = j.images[src];
    const pic = decodePng(fromDataUri(img.uri));
    for (let y = 0; y < pic.height; y++) for (let x = 0; x < pic.width; x++) pic.set(x, y, fn(pic.get(x, y)));
    img.uri = dataUri(encodePng(pic), "image/png");
  }
}
