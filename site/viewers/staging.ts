/**
 * Staging shared by every viewer (the "same presentation" contract):
 *  - orthographic front camera looking down -Z, fitted to the scene's XY bounds with MARGIN;
 *  - flat BACKGROUND, no tone mapping, sRGB output, uniform white ambient light (albedo shows about right);
 *  - no auto-rotate, no shadows, no interaction.
 */
export const BACKGROUND = "#808080";
export const BACKGROUND_RGB = [0x80 / 255, 0x80 / 255, 0x80 / 255] as const;
export const MARGIN = 1.05;

/** Half extents of the orthographic frustum so a (sx x sy) box fits the viewport with MARGIN. */
export function orthoHalfExtents(sx: number, sy: number, aspect: number): { hw: number; hh: number } {
  const hh = (Math.max(sy, sx / aspect) / 2) * MARGIN || 1;
  return { hw: hh * aspect, hh };
}

export function stageSize(container: HTMLElement): { w: number; h: number } {
  return { w: container.clientWidth || 360, h: container.clientHeight || container.clientWidth || 360 };
}

/**
 * A 32x16 uniform white (1,1,1) Radiance RGBE image: a flat "furnace" environment for engines that insist on an
 * HDR environment map. Scanlines are run-length encoded (the form every RGBE reader supports at this width):
 * marker 2,2,hi,lo then, per channel, one run of 32 identical bytes.
 */
export function neutralHdr(): Uint8Array {
  const W = 32, H = 16;
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`);
  const line = [2, 2, W >> 8, W & 255];
  for (const v of [128, 128, 128, 129]) line.push(128 + W, v); // 0.5 * 2^1 = 1.0
  const out = new Uint8Array(head.length + line.length * H);
  out.set(head);
  for (let y = 0; y < H; y++) out.set(line, head.length + y * line.length);
  return out;
}

export function blobUrl(bytes: Uint8Array, type: string): string {
  return URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));
}

/** A tiny flat PNG of one grey level (an LDR "environment" or an auxiliary LUT image). */
export function flatPngUrl(level = 128): Promise<string> {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 2;
  const g = c.getContext("2d")!;
  g.fillStyle = `rgb(${level},${level},${level})`;
  g.fillRect(0, 0, 4, 2);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(URL.createObjectURL(b)) : fail(new Error("png encode failed"))), "image/png"));
}
