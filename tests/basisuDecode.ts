/** Test helper: transcode a KTX2 / Basis Universal blob to RGBA8 with the three.js bundled basis_transcoder (wasm), Node only. */
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const dir = new URL("../node_modules/three/examples/jsm/libs/basis/", import.meta.url);
let modPromise: Promise<any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
function transcoder(): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  modPromise ??= (async () => {
    const src = fs.readFileSync(new URL("basis_transcoder.js", dir), "utf8");
    const ctx: any = { console, WebAssembly, TextDecoder, TextEncoder, setTimeout, clearTimeout, require: createRequire(import.meta.url), process: undefined, window: undefined, self: undefined, document: undefined, performance }; // eslint-disable-line @typescript-eslint/no-explicit-any
    vm.createContext(ctx);
    vm.runInContext(src + "\n;this.BASIS = BASIS;", ctx);
    const wasmBinary = fs.readFileSync(new URL("basis_transcoder.wasm", dir));
    const m = await ctx.BASIS({ wasmBinary });
    m.initializeBasis();
    return m;
  })();
  return modPromise;
}

export interface Decoded { width: number; height: number; levels: number; hasAlpha: boolean; rgba: Uint8Array }
/** Level-0 RGBA32 (transcoder_texture_format 13) of a KTX2 file. */
export async function decodeKtx2(bytes: Uint8Array): Promise<Decoded> {
  const m = await transcoder();
  const f = new m.KTX2File(bytes);
  try {
    if (!f.isValid()) throw new Error("invalid KTX2 for the Basis transcoder");
    const width = f.getWidth(), height = f.getHeight(), levels = f.getLevels(), hasAlpha = f.getHasAlpha();
    if (!f.startTranscoding()) throw new Error("startTranscoding failed");
    const RGBA32 = 13;
    const dst = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!f.transcodeImage(dst, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error("transcodeImage failed");
    return { width, height, levels, hasAlpha, rgba: dst };
  } finally {
    f.close();
    f.delete();
  }
}
