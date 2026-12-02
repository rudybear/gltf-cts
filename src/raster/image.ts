export type RGBA = [number, number, number, number];

/** Tiny RGBA8 image; row 0 is the top row (same as glTF v = 0). */
export class RGBAImage {
  readonly data: Uint8Array;
  constructor(readonly width: number, readonly height: number, fill: RGBA = [0, 0, 0, 0]) {
    this.data = new Uint8Array(width * height * 4);
    this.fillRect(0, 0, width, height, fill);
  }
  get(x: number, y: number): RGBA {
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  set(x: number, y: number, c: RGBA): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
    this.data[i + 3] = c[3];
  }
  /** Source-over blend of `c` with coverage `a` (0..1) onto an opaque-or-not pixel. */
  blend(x: number, y: number, c: RGBA, a: number): void {
    if (a <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    const k = Math.min(1, a) * (c[3] / 255);
    for (let j = 0; j < 3; j++) this.data[i + j] = Math.round(this.data[i + j] * (1 - k) + c[j] * k);
    this.data[i + 3] = Math.round(this.data[i + 3] * (1 - k) + 255 * k);
  }
  fillRect(x0: number, y0: number, w: number, h: number, c: RGBA): void {
    for (let y = Math.max(0, y0); y < Math.min(this.height, y0 + h); y++)
      for (let x = Math.max(0, x0); x < Math.min(this.width, x0 + w); x++) this.set(x, y, c);
  }
  /** Anti-aliased thick line segment (round caps), coordinates in pixels. */
  line(x0: number, y0: number, x1: number, y1: number, width: number, c: RGBA): void {
    const hw = width / 2;
    const minX = Math.floor(Math.min(x0, x1) - hw - 1);
    const maxX = Math.ceil(Math.max(x0, x1) + hw + 1);
    const minY = Math.floor(Math.min(y0, y1) - hw - 1);
    const maxY = Math.ceil(Math.max(y0, y1) + hw + 1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1;
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5 - x0;
        const py = y + 0.5 - y0;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const d = Math.hypot(px - t * dx, py - t * dy);
        this.blend(x, y, c, hw + 0.5 - d);
      }
  }
  /** Copy `src` into this image at (dx, dy). */
  blit(src: RGBAImage, dx: number, dy: number): void {
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) this.set(dx + x, dy + y, src.get(x, y));
  }
}
