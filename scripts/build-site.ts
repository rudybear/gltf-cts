/** `pnpm site:build [outDir]` -> static GitHub Pages site (Node-only build driver). */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { apiManifestJson, apiTestIndexJson, assetPath, coverageJson, featuresJson, generateSuite } from "../src";
import { writeTree } from "../src/node/disk";
import { siteConfig } from "../site/vite.config";

export async function buildSite(outDir: string): Promise<{ assets: number }> {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  // Same relative paths as the server's /assets/... mirror; READMEs are not served there either.
  const { files } = generateSuite();
  const assets = new Map<string, Uint8Array>();
  for (const [rel, bytes] of files)
    if (/^Positive\/[^/]+\/[^/]+\/(glTF|glTF-Binary|glTF-Embedded)\//.test(rel) || /^Positive\/[^/]+\/[^/]+\/metadata\.json$/.test(rel)) assets.set(assetPath(rel), bytes);
  writeTree(outDir, assets);
  writeTree(outDir, new Map<string, Uint8Array>([
    ["api/features.json", featuresJson()],
    ["api/manifest.json", apiManifestJson()],
    ["api/test-index.json", apiTestIndexJson()],
    ["api/coverage.json", coverageJson()],
    [".nojekyll", new Uint8Array(0)]
  ]));
  await build({ ...(siteConfig(outDir) as object), configFile: false });
  return { assets: assets.size };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = path.resolve(process.argv[2] ?? "dist-site");
  const { assets } = await buildSite(out);
  console.log(`site built: ${assets} asset files + api/*.json + pages -> ${out}`);
}
