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
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css" };

export interface PageServer {
  url: string;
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
  const viewerLibs = path.join(path.dirname(createRequire(import.meta.url).resolve("@khronosgroup/gltf-viewer")), "libs");
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const file = u.startsWith("/libs/") ? path.join(viewerLibs, u.slice(6)) : path.join(dir, u);
    if (!file.startsWith(dir) && !file.startsWith(viewerLibs) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => { fs.rmSync(dir, { recursive: true, force: true }); r(); }))
  };
}
