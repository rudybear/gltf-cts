import type { RGBAImage } from "../raster/image";
import { classifyColour } from "../raster/markers";
import type { Colour, MarkerMeta } from "./types";

export type WrapName = "REPEAT" | "CLAMP_TO_EDGE" | "MIRRORED_REPEAT";
export const WRAP_GL: Record<WrapName, number> = { REPEAT: 10497, CLAMP_TO_EDGE: 33071, MIRRORED_REPEAT: 33648 };

/** Apply a wrap mode to a texture coordinate; result is in [0, 1]. */
export function wrapCoord(c: number, mode: WrapName): number {
  switch (mode) {
    case "REPEAT":
      return c - Math.floor(c);
    case "CLAMP_TO_EDGE":
      return Math.min(1, Math.max(0, c));
    case "MIRRORED_REPEAT": {
      const m = c - 2 * Math.floor(c / 2); // [0, 2)
      return m > 1 ? 2 - m : m;
    }
  }
}

/** Nearest-texel sample with the given wrap semantics (no mipmaps, no filtering). */
export function sampleNearest(img: RGBAImage, u: number, v: number, wrapS: WrapName, wrapT: WrapName): number[] {
  const x = Math.min(img.width - 1, Math.floor(wrapCoord(u, wrapS) * img.width));
  const y = Math.min(img.height - 1, Math.floor(wrapCoord(v, wrapT) * img.height));
  return img.get(x, y);
}

/** Colour a viewer with the given wrap semantics shows at each sample point of a uvSelect marker. */
export function simulateUvSelect(marker: MarkerMeta, atlas: RGBAImage, wrapS: WrapName, wrapT: WrapName): Colour[] {
  const info = marker.uvSelect;
  if (!info) throw new Error(`marker ${marker.id} has no uvSelect info`);
  return (marker.samplePoints ?? []).map((p) => {
    const u = info.u[0] + (info.u[1] - info.u[0]) * p.s;
    const v = info.v[0] + (info.v[1] - info.v[0]) * p.t;
    return classifyColour(sampleNearest(atlas, u, v, wrapS, wrapT));
  });
}
