/** `pnpm site:build [outDir]` -> static GitHub Pages site (Node-only build driver). */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { assetPath, coverageJson, featuresJson, generateSuite } from "../src";
import { manifestJson, testIndexJson, type ManifestEntry } from "../src/emit";
import type { Format } from "../src/builder/doc";
import { getFeature } from "../src/features/registry";
import "../src/features/index";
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
  // GitHub Pages sites are limited to 1 GB: host ONE container per test. Where a GLB exists the glTF-Embedded copy (base64 of the same buffers) and the separate-file
  // glTF/ folder are dropped; the exception is a test whose subject is the separate-file form (see `keepsSeparateForm`). Every format stays available from the
  // on-demand generator (generate.html). A test without a GLB keeps what it has.
  const drop = new Set<string>(); // `<test dir>/<format>/` prefixes the site does not host
  for (const t of tests) for (const f of droppedFormats(t)) { const main = t.files[f]; if (main) drop.add(main.slice(0, main.lastIndexOf("/") + 1)); }
  for (const [rel, bytes] of files)
    if ((/^Positive\/[^/]+\/[^/]+\/(glTF|glTF-Binary|glTF-Embedded)\//.test(rel) && !drop.has(rel.slice(0, rel.lastIndexOf("/") + 1))) || /^Positive\/[^/]+\/[^/]+\/metadata\.json$/.test(rel)) assets.set(assetPath(rel), bytes);
  writeTree(outDir, assets);
  writeTree(outDir, new Map<string, Uint8Array>([
    ["api/features.json", featuresJson()],
    ["api/manifest.json", siteManifest(manifestJson(tests))],
    ["api/test-index.json", testIndexJson(siteTests(tests))],
    ["api/coverage.json", coverageJson()],
    [".nojekyll", new Uint8Array(0)]
  ]));
  await build({ ...(siteConfig(outDir) as object), configFile: false });
  return { assets: assets.size };
}

type Entry = Pick<ManifestEntry, "featureId" | "layout" | "params" | "external" | "files">;

/** Does the test exercise how a separate-file glTF resolves its external files (uri forms, external images / buffers)? */
function keepsSeparateForm(t: Entry): boolean {
  if (t.external === "glTF") return true; // the render harness loads these from the glTF/ folder
  const f = getFeature(t.featureId);
  if (!f?.covers?.includes(SEPARATE_FORM)) return false;
  const w = f.coverWhere?.[SEPARATE_FORM];
  if (w === undefined || w === "implicit" || t.layout === "sheet") return true; // a sheet holds every permutation of the module
  return (Array.isArray(w) ? w : [w]).some((one) => Object.entries(one).every(([axis, values]) => values.includes(String(t.params[axis]))));
}
const SEPARATE_FORM = "behaviour.external-uri";

/** The formats of a test the site does not host (the one-container rule above). */
export function droppedFormats(t: Entry): Format[] {
  if (!t.files["glTF-Binary"]) return [];
  return keepsSeparateForm(t) ? ["glTF-Embedded"] : ["glTF-Embedded", "glTF"];
}

/** The tests as the site hosts them: `files` lists only the hosted formats (api/manifest.json, api/test-index.json). */
export function siteTests(tests: ManifestEntry[]): ManifestEntry[] {
  return tests.map((t) => { const files = { ...t.files }; for (const f of droppedFormats(t)) delete files[f]; return { ...t, files }; });
}

/** The hosted manifest lists only the files the site serves. */
export function siteManifest(bytes: Uint8Array): Uint8Array {
  const doc = JSON.parse(new TextDecoder().decode(bytes));
  const tests: Entry[] = Array.isArray(doc) ? doc : doc.tests ?? [];
  for (const t of tests) for (const f of droppedFormats(t)) delete t.files[f];
  return new TextEncoder().encode(JSON.stringify(doc));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = path.resolve(process.argv[2] ?? "dist-site");
  const { assets } = await buildSite(out);
  console.log(`site built: ${assets} asset files + api/*.json + pages -> ${out}`);
}
