import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { neutralHdr } from "./viewers/staging";

/**
 * Static files some viewers fetch at runtime, served in dev and emitted into the bundle:
 *  - the Khronos Sample Renderer's wasm/worker files under `viewers/khronos/libs/` (see site/viewers/khronos.ts);
 *  - `viewers/neutral.hdr`, the flat white environment for model-viewer (which picks its loader by file extension).
 */
function khronosLibs(): Plugin {
  const dir = path.join(path.dirname(createRequire(import.meta.url).resolve("@khronosgroup/gltf-viewer/package.json")), "dist/libs");
  const prefix = "viewers/khronos/libs/";
  return {
    name: "gltf-cts:khronos-libs",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (/\/viewers\/neutral\.hdr(\?|$)/.test(req.url ?? "")) return void res.end(neutralHdr());
        const m = /\/viewers\/khronos\/libs\/([^/?]+)/.exec(req.url ?? "");
        const file = m && path.join(dir, m[1]);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(fs.readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "viewers/neutral.hdr", source: neutralHdr() });
      // physx is for KHR_physics_rigid_bodies, which this suite never loads: skip its 5 MB wasm.
      for (const f of fs.readdirSync(dir).filter((x) => !x.startsWith("physx"))) this.emitFile({ type: "asset", fileName: prefix + f, source: fs.readFileSync(path.join(dir, f)) });
    }
  };
}

/** Multi-page static bundle; `base: "./"` keeps every URL relative so the site works under /gltf-cts/. */
export function siteConfig(outDir: string) {
  const root = path.dirname(fileURLToPath(import.meta.url));
  return defineConfig({
    root,
    base: "./",
    logLevel: "warn",
    plugins: [khronosLibs()],
    build: {
      outDir,
      emptyOutDir: false,
      assetsDir: "bundle",
      chunkSizeWarningLimit: 1500,
      rollupOptions: { input: { index: path.join(root, "index.html"), generate: path.join(root, "generate.html") } }
    }
  });
}
export default siteConfig(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist-site"));
