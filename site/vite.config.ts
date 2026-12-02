import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Multi-page static bundle; `base: "./"` keeps every URL relative so the site works under /gltf-cts/. */
export function siteConfig(outDir: string) {
  const root = path.dirname(fileURLToPath(import.meta.url));
  return defineConfig({
    root,
    base: "./",
    logLevel: "warn",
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
