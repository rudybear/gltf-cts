/** `pnpm site:build [outDir]` -> static GitHub Pages site (Node-only build driver). */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { assetPath, coverageJson, featuresJson, generateSuite } from "../src";
import { manifestJson, testIndexJson } from "../src/emit";
import { publishedSuite } from "../src/publish";
import { writeTree } from "../src/node/disk";
import { siteConfig } from "../site/vite.config";

export async function buildSite(outDir: string): Promise<{ assets: number }> {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  // Same relative paths as the server's /assets/... mirror; READMEs are not served there either.
  // Publishing tiers (FeatureModule.publish): modules with `publish: "examples"` host only their examples; the rest is generated on demand and rendered by CI only.
  const { files, tests } = publishedSuite(generateSuite());
  const assets = new Map<string, Uint8Array>();
  // GitHub Pages sites are limited to 1 GB: the glTF-Embedded copy (base64 of the same buffers, ~425 MB) is only hosted for tests
  // without a GLB (JSON-container tests); every format stays available from the on-demand generator (generate.html)
  const hasGlb = new Set<string>();
  for (const rel of files.keys()) { const m = /^(Positive\/[^/]+\/[^/]+)\/glTF-Binary\//.exec(rel); if (m) hasGlb.add(m[1]); }
  const dropEmbedded = (rel: string): boolean => { const m = /^(Positive\/[^/]+\/[^/]+)\/glTF-Embedded\//.exec(rel); return !!m && hasGlb.has(m[1]); };
  for (const [rel, bytes] of files)
    if ((/^Positive\/[^/]+\/[^/]+\/(glTF|glTF-Binary|glTF-Embedded)\//.test(rel) && !dropEmbedded(rel)) || /^Positive\/[^/]+\/[^/]+\/metadata\.json$/.test(rel)) assets.set(assetPath(rel), bytes);
  writeTree(outDir, assets);
  writeTree(outDir, new Map<string, Uint8Array>([
    ["api/features.json", featuresJson()],
    ["api/manifest.json", siteManifest(manifestJson(tests))],
    ["api/test-index.json", testIndexJson(tests)],
    ["api/coverage.json", coverageJson()],
    [".nojekyll", new Uint8Array(0)]
  ]));
  await build({ ...(siteConfig(outDir) as object), configFile: false });
  return { assets: assets.size };
}

/** The hosted manifest lists only the files the site serves (no glTF-Embedded entry where a GLB exists). */
export function siteManifest(bytes: Uint8Array): Uint8Array {
  const doc = JSON.parse(new TextDecoder().decode(bytes));
  const tests: { files?: Record<string, unknown> }[] = Array.isArray(doc) ? doc : doc.tests ?? [];
  for (const t of tests) if (t.files?.["glTF-Binary"] && t.files["glTF-Embedded"]) delete t.files["glTF-Embedded"];
  return new TextEncoder().encode(JSON.stringify(doc));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = path.resolve(process.argv[2] ?? "dist-site");
  const { assets } = await buildSite(out);
  console.log(`site built: ${assets} asset files + api/*.json + pages -> ${out}`);
}
