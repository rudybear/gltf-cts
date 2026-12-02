import { RGBAImage, type RGBA } from "./image";

export const GREEN: RGBA = [0, 150, 60, 255];
export const RED: RGBA = [205, 30, 30, 255];
export const WHITE: RGBA = [255, 255, 255, 255];

export type ColourClass = "green" | "red" | "other";

/** Classify a pixel as the "pass" green, the "fail" red, or anything else (white, grey, ...). */
export function classifyColour(c: RGBA | number[]): ColourClass {
  const [r, g, b] = c;
  if (g > r + 60 && g > b + 40) return "green";
  if (r > g + 80 && r > b + 80) return "red";
  return "other";
}

export interface MarkerArtOptions {
  /** Width in texels of a solid coloured border band; 0 for none. */
  frame?: number;
}

function base(size: number, color: RGBA, frame: number): RGBAImage {
  const img = new RGBAImage(size, size, WHITE);
  if (frame > 0) {
    img.fillRect(0, 0, size, frame, color);
    img.fillRect(0, size - frame, size, frame, color);
    img.fillRect(0, 0, frame, size, color);
    img.fillRect(size - frame, 0, frame, size, color);
  }
  return img;
}

/** Green check mark on white. Strokes are expressed in a 128-unit design grid. */
export function checkMark(size: number, opts: MarkerArtOptions = {}): RGBAImage {
  const k = size / 128;
  const img = base(size, GREEN, (opts.frame ?? 0));
  const w = 12 * k;
  img.line(34 * k, 66 * k, 55 * k, 88 * k, w, GREEN);
  img.line(55 * k, 88 * k, 96 * k, 38 * k, w, GREEN);
  return img;
}
/** A texel (fraction of the tile, y from top) lying on the check stroke. */
export const CHECK_STROKE_POINT = { s: 75.5 / 128, t: 63 / 128 };

/** Red X on white. */
export function crossMark(size: number, opts: MarkerArtOptions = {}): RGBAImage {
  const k = size / 128;
  const img = base(size, RED, (opts.frame ?? 0));
  const w = 12 * k;
  img.line(32 * k, 32 * k, 96 * k, 96 * k, w, RED);
  img.line(96 * k, 32 * k, 32 * k, 96 * k, w, RED);
  return img;
}

/** Compose equally-sized tiles (rows[y][x]) into one atlas image. */
export function composeAtlas(rows: RGBAImage[][]): RGBAImage {
  const th = rows[0][0].height;
  const tw = rows[0][0].width;
  const atlas = new RGBAImage(tw * rows[0].length, th * rows.length, WHITE);
  rows.forEach((row, y) => row.forEach((tile, x) => atlas.blit(tile, x * tw, y * th)));
  return atlas;
}
