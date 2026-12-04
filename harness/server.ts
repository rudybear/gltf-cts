/** Node-only: bundle the harness pages with vite and serve them (plus the Sample Renderer's wasm libs) over http. */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { build } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".gltf": "model/gltf+json", ".glb": "model/gltf-binary", ".bin": "application/octet-stream", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css" };

export interface PageServer {
  url: string;
  /**
   * Serve `files` (paths relative to the mounted directory, exactly as in the output tree; may contain sub-directories and literal `%` characters) under a fresh
   * `/res/<n>/` prefix. A request path is percent-decoded ONCE (like any static file server), then looked up in `files`: `a%20b.png` finds `a b.png`, and
   * `a%2520b.png` finds the file literally called `a%20b.png` (the decoy of a loader that does not decode). Returns the directory URL (trailing slash).
   */
  mount(files: Map<string, Uint8Array>): { url: string; release(): void };
  close(): Promise<void>;
}

export async function startPageServer(): Promise<PageServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-harness-"));
  await build({
    configFile: false,
    root: path.join(here, "page"),
    base: "./",
    logLevel: "warn",
    build: {
      outDir: dir,
      emptyOutDir: true,
      chunkSizeWarningLimit: 20000,
      rollupOptions: { input: { three: path.join(here, "page/three.html"), sample: path.join(here, "page/sample.html"), babylon: path.join(here, "page/babylon.html") } }
    }
  });
  // KHR_texture_basisu decoders: three.js KTX2Loader's Basis transcoder (/basis/) and Babylon.js's ktx2decoder wasm + MSC transcoder (/ktx2/)
  const basisDir = path.join(path.dirname(createRequire(import.meta.url).resolve("three")), "../examples/jsm/libs/basis");
  const ktx2Dir = path.join(path.dirname(createRequire(import.meta.url).resolve("@babylonjs/ktx2decoder/package.json")), "wasm");
  const viewerLibs = path.join(path.dirname(createRequire(import.meta.url).resolve("@khronosgroup/gltf-viewer")), "libs");
  // KHR_draco_mesh_compression / KHR_meshopt_compression decoders, served locally (no CDN): three.js DRACOLoader (/draco/), Babylon.js's own Draco + meshopt decoders (/babylon-draco/, /babylon-meshopt/)
  const req0 = createRequire(import.meta.url);
  const babylonAssets = path.join(path.dirname(req0.resolve("@babylonjs/core/package.json")), "assets");
  const compressionDirs: Record<string, string> = {
    "/draco/": path.join(path.dirname(req0.resolve("three")), "../examples/jsm/libs/draco/gltf"),
    "/babylon-draco/": path.join(babylonAssets, "Draco"),
    "/babylon-meshopt/": path.join(babylonAssets, "meshopt")
  };
  const mounts = new Map<number, Map<string, Uint8Array>>();
  let mountId = 0;
  const server = http.createServer((req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0];
    if (rawPath.startsWith("/res/")) {
      const [, , id, ...segs] = rawPath.split("/");
      let rel: string;
      try { rel = segs.map((x) => decodeURIComponent(x)).join("/"); } catch { res.writeHead(400).end(); return; }
      const bytes = mounts.get(Number(id))?.get(rel);
      if (!bytes) res.writeHead(404).end();
      else res.writeHead(200, { "content-type": MIME[path.extname(rel).toLowerCase()] ?? "application/octet-stream" }).end(bytes);
      return;
    }
    const u = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const comp = Object.entries(compressionDirs).find(([prefix]) => u.startsWith(prefix));
    if (comp) {
      const f = path.join(comp[1], u.slice(comp[0].length));
      if (!f.startsWith(comp[1]) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) res.writeHead(404).end();
      else res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream" }).end(fs.readFileSync(f));
      return;
    }
    const file = u.startsWith("/libs/") ? path.join(viewerLibs, u.slice(6)) : u.startsWith("/basis/") ? path.join(basisDir, u.slice(7)) : u.startsWith("/ktx2/") ? path.join(ktx2Dir, u.slice(6)) : path.join(dir, u);
    if (!file.startsWith(dir) && !file.startsWith(viewerLibs) && !file.startsWith(basisDir) && !file.startsWith(ktx2Dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    mount(files) {
      const id = ++mountId;
      mounts.set(id, files);
      return { url: `http://127.0.0.1:${port}/res/${id}/`, release: () => void mounts.delete(id) };
    },
    close: () => new Promise<void>((r) => server.close(() => { fs.rmSync(dir, { recursive: true, force: true }); r(); }))
  };
}
