import type { RenderResult } from "./types";

const b64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Read a WebGL canvas back (call right after drawing, in the same task). */
export function capture(src: HTMLCanvasElement, info: string): RenderResult {
  const c2 = document.createElement("canvas");
  c2.width = src.width;
  c2.height = src.height;
  const ctx = c2.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const px = ctx.getImageData(0, 0, c2.width, c2.height);
  return { png: c2.toDataURL("image/png"), rgba: b64(new Uint8Array(px.data.buffer)), info };
}
