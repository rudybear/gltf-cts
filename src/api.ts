/**
 * Browser-safe producers of the JSON documents served at /api/* by `gltf-cts serve`
 * and written to dist-site/api/*.json by `pnpm site:build`. One implementation, two hosts.
 */
import { pretty } from "./builder/bytes";
import { describeFeature, manifestFor, type Query } from "./core";
import { manifestJson, testIndexJson } from "./emit";
import { buildCoverage } from "./coverage";
import { listFeatures } from "./features/registry";

/** `/api/features` body: features, axes, value domains, counts. */
export const featuresJson = (): Uint8Array => pretty({ features: listFeatures().map(describeFeature) });
/** `/api/tests` body: manifest entries for the query. */
export const testsJson = (q: Query = {}): Uint8Array => pretty({ tests: manifestFor(q) });
/** `/api/manifest.json` body. */
export const apiManifestJson = (q: Query = {}): Uint8Array => manifestJson(manifestFor(q));
/** `/api/test-index.json` body. */
export const apiTestIndexJson = (q: Query = {}): Uint8Array => testIndexJson(manifestFor(q));

/**
 * `/api/coverage.json` body: the glTF 2.0 core spec-coverage matrix (see src/coverage), minified: with the property x writer grid (`pairs`) it is the largest json of the
 * site, and the Pages budget (1 GB) is nearly used up.
 */
export const coverageJson = (): Uint8Array => new TextEncoder().encode(JSON.stringify(buildCoverage()));

/** Output-tree path (`Positive/<Group>/<Name>/...`) -> public URL path (`assets/<Group>/<Name>/...`, no leading slash). */
export function assetPath(rel: string): string {
  if (!rel.startsWith("Positive/")) throw new Error(`not an asset path: ${rel}`);
  return `assets/${rel.slice("Positive/".length)}`;
}
