import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * The Khronos Sample Renderer's wasm/worker files, which it fetches at runtime from `<libPath>/` (see
 * site/viewers/khronos.ts): served in dev and emitted into the bundle under `viewers/khronos/libs/`.
 */
function khronosLibs(): Plugin {
  const dir = path.join(path.dirname(createRequire(import.meta.url).resolve("@khronosgroup/gltf-viewer/package.json")), "dist/libs");
  const prefix = "viewers/khronos/libs/";
  return {
    name: "gltf-cts:khronos-libs",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/viewers\/khronos\/libs\/([^/?]+)/.exec(req.url ?? "");
        const file = m && path.join(dir, m[1]);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(fs.readFileSync(file));
      });
    },
    generateBundle() {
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
      rollupOptions: { input: { index: path.join(root, "index.html"), generate: path.join(root, "generate.html"), coverage: path.join(root, "coverage.html") } }
    }
  });
}
export default siteConfig(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist-site"));
