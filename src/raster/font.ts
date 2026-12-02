import { RGBAImage, type RGBA } from "./image";

/**
 * 5x7 bitmap font, ASCII 32..126. Each glyph is 5 columns; bit 0 of a column byte is the
 * top row, bit 6 the bottom row.
 */
const GLYPHS = [
  "0000000000", "00005f0000", "0007000700", "147f147f14", "242a7f2a12", "2313086462", "3649552250", "0005030000",
  "001c224100", "0041221c00", "14083e0814", "08083e0808", "0050300000", "0808080808", "0060600000", "2010080402",
  "3e5149453e", "00427f4000", "4261514946", "2141454b31", "1814127f10", "2745454539", "3c4a494930", "0171090503",
  "3649494936", "064949291e", "0036360000", "0056360000", "0814224100", "1414141414", "0041221408", "0201510906",
  "324979413e", "7e1111117e", "7f49494936", "3e41414122", "7f4141221c", "7f49494941", "7f09090901", "3e4149497a",
  "7f0808087f", "00417f4100", "2040413f01", "7f08142241", "7f40404040", "7f020c027f", "7f0408107f", "3e4141413e",
  "7f09090906", "3e4151215e", "7f09192946", "4649494931", "01017f0101", "3f4040403f", "1f2040201f", "3f4038403f",
  "6314081463", "0708700807", "6151494543", "007f414100", "0204081020", "0041417f00", "0402010204", "4040404040",
  "0001020400", "2054545478", "7f48444438", "3844444420", "384444487f", "3854545418", "087e090102", "081454543c",
  "7f08040478", "00447d4000", "2040443d00", "7f10284400", "00417f4000", "7c04180478", "7c08040478", "3844444438",
  "7c14141408", "081414187c", "7c08040408", "4854545420", "043f444020", "3c4040207c", "1c2040201c", "3c4030403c",
  "4428102844", "0c5050503c", "4464544c44", "0008364100", "00007f0000", "0041360800", "1008081008",
].map((h) => Array.from({ length: 5 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16)));

export const FONT_FIRST = 32;
export const FONT_LAST = 126;
export const GLYPH_W = 5;
export const GLYPH_H = 7;

/** Column bytes of a glyph (unknown characters render as '?'). */
export function glyph(ch: string): number[] {
  const c = ch.charCodeAt(0);
  return GLYPHS[(c >= FONT_FIRST && c <= FONT_LAST ? c : 63) - FONT_FIRST];
}

/** Width in font units (pixels at scale 1) of a line of text, with 1 unit of spacing. */
export function textWidth(text: string): number {
  return text.length === 0 ? 0 : text.length * (GLYPH_W + 1) - 1;
}

export function drawText(img: RGBAImage, text: string, x: number, y: number, scale: number, color: RGBA): void {
  for (let i = 0; i < text.length; i++) {
    const cols = glyph(text[i]);
    const gx = x + i * (GLYPH_W + 1) * scale;
    for (let cx = 0; cx < GLYPH_W; cx++)
      for (let cy = 0; cy < GLYPH_H; cy++)
        if ((cols[cx] >> cy) & 1) img.fillRect(gx + cx * scale, y + cy * scale, scale, scale, color);
  }
}

export const LABEL_BG: RGBA = [235, 235, 235, 255];
export const LABEL_FG: RGBA = [20, 20, 20, 255];

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

export interface Label {
  /** Power-of-two sized texture (padding uses the background colour). */
  image: RGBAImage;
  /** Size of the used top-left region; the quad should map UV (0..w/image.width, 0..h/image.height). */
  width: number;
  height: number;
}

/** Dark text on a light background, one entry of `lines` per row. */
export function renderLabel(lines: string[], opts: { scale?: number; pad?: number } = {}): Label {
  const scale = opts.scale ?? 2;
  const pad = opts.pad ?? 6;
  const lineH = (GLYPH_H + 2) * scale;
  const textW = Math.max(0, ...lines.map(textWidth)) * scale;
  const w = Math.ceil((textW + pad * 2) / 4) * 4;
  const h = lines.length * lineH + pad * 2 - 2 * scale;
  const img = new RGBAImage(nextPow2(w), nextPow2(h), LABEL_BG);
  lines.forEach((l, i) => drawText(img, l, pad, pad + i * lineH, scale, LABEL_FG));
  return { image: img, width: w, height: h };
}
