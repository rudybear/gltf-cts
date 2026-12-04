/** Size reduction for the GitHub Pages site (1 GB limit): downscale PNGs and ship only the real renders. */
import { PNG } from "pngjs";
import type { Result } from "./report";

export const SITE_MAX_WIDTH = 256;

/**
 * Integer box-filter downscale to at most `maxWidth` px wide (factor = ceil(width / maxWidth); edge blocks average what
 * exists). Alpha-weighted so transparent pixels do not bleed colour; integer math only, so the output is deterministic.
 */
export function downscalePng(bytes: Uint8Array, maxWidth = SITE_MAX_WIDTH): Uint8Array {
  const src = PNG.sync.read(Buffer.from(bytes));
  const k = Math.ceil(src.width / maxWidth);
  if (k <= 1) return bytes;
  const w = Math.ceil(src.width / k), h = Math.ceil(src.height / k);
  const dst = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y * k; yy < Math.min(src.height, y * k + k); yy++)
        for (let xx = x * k; xx < Math.min(src.width, x * k + k); xx++) {
          const i = (yy * src.width + xx) * 4, al = src.data[i + 3];
          r += src.data[i] * al; g += src.data[i + 1] * al; b += src.data[i + 2] * al; a += al; n++;
        }
      const o = (y * w + x) * 4;
      if (a) { dst.data[o] = Math.round(r / a); dst.data[o + 1] = Math.round(g / a); dst.data[o + 2] = Math.round(b / a); }
      dst.data[o + 3] = Math.round(a / n);
    }
  return PNG.sync.write(dst, { colorType: 6, deflateLevel: 9 });
}

/** `images/<r>/<Test>.png` -> its animated-strip sibling. */
export const stripOf = (image: string): string => image.replace(/\.png$/, ".strip.png");

/**
 * Site mode: keep only real renders' images. A mutant render's `image` (not shipped) is repointed to its golden failure
 * screenshot (`<goldensRel>/<golden>`) when it has one, else dropped, so no report link dangles. `goldensRel` is the goldens
 * root relative to the report directory.
 */
export function siteResults(results: Result[], goldensRel?: string): { results: Result[]; images: string[] } {
  const images: string[] = [];
  const out = results.map((r) => {
    if (!r.mutant) {
      if (r.image) images.push(r.image, stripOf(r.image));
      return r;
    }
    const { image: _i, ...rest } = r;
    return r.golden && goldensRel !== undefined ? { ...rest, image: `${goldensRel}/${r.golden}` } : rest;
  });
  return { results: out, images };
}
