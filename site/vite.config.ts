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

/**
 * KHR_texture_basisu decoders, served in dev and emitted next to the pages: three.js KTX2Loader's Basis transcoder under `basis/`
 * (site/preview.ts) and Babylon.js's ktx2decoder wasm / MSC transcoder under `ktx2/` (site/viewers/babylonStage.ts).
 */
function ktx2Decoders(): Plugin {
  const req = createRequire(import.meta.url);
  const dirs: Record<string, string> = {
    "basis/": path.join(path.dirname(req.resolve("three")), "../examples/jsm/libs/basis"),
    "ktx2/": path.join(path.dirname(req.resolve("@babylonjs/ktx2decoder/package.json")), "wasm")
  };
  const wanted = (f: string) => /\.(js|wasm)$/.test(f);
  return {
    name: "gltf-cts:ktx2-decoders",
    configureServer(server) {
      server.middlewares.use((req2, res, next) => {
        const m = /\/(basis|ktx2)\/([^/?]+)/.exec(req2.url ?? "");
        const file = m && path.join(dirs[`${m[1]}/`], m[2]);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(fs.readFileSync(file));
      });
    },
    generateBundle() {
      for (const [prefix, dir] of Object.entries(dirs)) for (const f of fs.readdirSync(dir).filter(wanted)) this.emitFile({ type: "asset", fileName: prefix + f, source: fs.readFileSync(path.join(dir, f)) });
    }
  };
}

/**
 * KHR_draco_mesh_compression / EXT_meshopt_compression decoders, served in dev and emitted next to the pages: three.js DRACOLoader's decoder under `draco/`
 * (site/preview.ts) and the Draco + meshopt decoders that ship in @babylonjs/core/assets under `babylon-draco/`, `babylon-meshopt/` (site/viewers/babylonStage.ts).
 */
function compressionDecoders(): Plugin {
  const req = createRequire(import.meta.url);
  const assets = path.join(path.dirname(req.resolve("@babylonjs/core/package.json")), "assets");
  const dirs: Record<string, string> = {
    "draco/": path.join(path.dirname(req.resolve("three")), "../examples/jsm/libs/draco/gltf"),
    "babylon-draco/": path.join(assets, "Draco"),
    "babylon-meshopt/": path.join(assets, "meshopt")
  };
  const wanted = (f: string) => /\.(js|wasm)$/.test(f) && !/encoder/.test(f); // the Draco encoders are not needed
  return {
    name: "gltf-cts:compression-decoders",
    configureServer(server) {
      server.middlewares.use((req2, res, next) => {
        const m = /\/(draco|babylon-draco|babylon-meshopt)\/([^/?]+)/.exec(req2.url ?? "");
        const file = m && path.join(dirs[`${m[1]}/`], m[2]);
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(fs.readFileSync(file));
      });
    },
    generateBundle() {
      for (const [prefix, dir] of Object.entries(dirs)) for (const f of fs.readdirSync(dir).filter(wanted)) this.emitFile({ type: "asset", fileName: prefix + f, source: fs.readFileSync(path.join(dir, f)) });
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
    plugins: [khronosLibs(), ktx2Decoders(), compressionDecoders()],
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
