/**
 * Source images of the KHR_texture_basisu tests (browser-safe; scripts/gen-ktx2.ts encodes them into the committed KTX2 blobs and the
 * module draws the PNG fallback and the CPU oracle from the same pixels).
 *
 *   check image : 128x128 green check on white with a 20 texel green frame, plus a 16x16 green block at the TOP-LEFT inside the frame.
 *                 The block makes the image vertically asymmetric: a viewer that flips a KTX2 image (KTX2 is top-left origin like glTF
 *                 images, but GL loaders upload it bottom-up) samples white at the block's sample point.
 *   alpha image : the same ink as a hard-edged mask: green RGB with alpha 255 where the check image is inked (frame, stroke, block); alpha 0 elsewhere,
 *                 with green RGB within 4 texels of the ink (colour padding) and RED RGB further away. A viewer that honours the decoded alpha (alphaMode MASK) shows green over the grey
 *                 backplate; one that drops the alpha channel (ETC1S AAA slice / UASTC RGBA) shows red.
 *   fallback    : 128x128 red X with a red frame (the PNG of the optional form: a viewer that ignores the extension shows it).
 */
import { RGBAImage } from "../../raster/image";
import { checkMark, crossMark, GREEN, RED } from "../../raster/markers";
import type { SamplePoint } from "../../oracle/types";
import { TILE_SAMPLES } from "./uvCommon";

export const BASISU_SIZE = 128;
export const BLOCK = { x: 26, y: 26, size: 16 };

export function checkImage(): RGBAImage {
  const img = checkMark(BASISU_SIZE, { frame: 20 });
  img.fillRect(BLOCK.x, BLOCK.y, BLOCK.size, BLOCK.size, GREEN);
  return img;
}
/** Hole texels within this Chebyshev distance of an ink texel carry the ink colour (alpha 0), as exporters pad colour under transparent texels: block codecs would otherwise bleed the red into the edge texels. */
export const BLEED = 4;
export function alphaImage(): RGBAImage {
  const src = checkImage();
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < BASISU_SIZE && y < BASISU_SIZE && src.get(x, y)[0] < 128;
  const near = (x: number, y: number) => {
    for (let dy = -BLEED; dy <= BLEED; dy++) for (let dx = -BLEED; dx <= BLEED; dx++) if (ink(x + dx, y + dy)) return true;
    return false;
  };
  const out = new RGBAImage(BASISU_SIZE, BASISU_SIZE);
  for (let y = 0; y < BASISU_SIZE; y++)
    for (let x = 0; x < BASISU_SIZE; x++) out.set(x, y, ink(x, y) ? [GREEN[0], GREEN[1], GREEN[2], 255] : near(x, y) ? [GREEN[0], GREEN[1], GREEN[2], 0] : [RED[0], RED[1], RED[2], 0]);
  return out;
}
export const fallbackImage = (): RGBAImage => crossMark(BASISU_SIZE, { frame: 20 });

/**
 * Sample points (fractions of the image): four frame band midpoints, the check stroke, and SEVEN points inside the top-left block. The block carries
 * most of the weight on purpose: a vertically flipped image loses all seven (white instead of green), which drops the marker below 50% green
 * (the harness' weak-catch bound) while the correct image stays at 100%.
 */
export const BASISU_SAMPLES: SamplePoint[] = [
  ...TILE_SAMPLES,
  ...[[8, 8], [4, 4], [12, 4], [4, 12], [12, 12], [8, 4], [8, 12]].map(([dx, dy]) => ({ s: (BLOCK.x + dx) / BASISU_SIZE, t: (BLOCK.y + dy) / BASISU_SIZE }))
];
