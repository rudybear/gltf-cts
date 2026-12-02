/** Node-only: write / read / verify an output tree on disk. */
import fs from "node:fs";
import path from "node:path";

export function writeTree(dir: string, files: Map<string, Uint8Array>): void {
  for (const [rel, bytes] of files) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
  }
}

export function walk(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base));
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

export function readTree(dir: string): Map<string, Uint8Array> {
  return new Map(walk(dir).map((rel) => [rel, new Uint8Array(fs.readFileSync(path.join(dir, rel)))]));
}

export interface TreeDiff {
  stale: string[];
  missing: string[];
  extra: string[];
}

export function diffTree(expected: Map<string, Uint8Array>, actual: Map<string, Uint8Array>): TreeDiff {
  const diff: TreeDiff = { stale: [], missing: [], extra: [] };
  for (const [rel, bytes] of expected) {
    const a = actual.get(rel);
    if (!a) diff.missing.push(rel);
    else if (a.length !== bytes.length || Buffer.compare(a, bytes) !== 0) diff.stale.push(rel);
  }
  for (const rel of actual.keys()) if (!expected.has(rel)) diff.extra.push(rel);
  return diff;
}
export const diffCount = (d: TreeDiff): number => d.stale.length + d.missing.length + d.extra.length;

/** Rendered screenshots already in an output tree (relative paths `Positive/<Group>/<Name>/screenshot/*.png`). */
export const isScreenshot = (rel: string): boolean => /^Positive\/[^/]+\/[^/]+\/screenshot\/[^/]+\.png$/.test(rel);
export const detectScreenshots = (dir: string): Set<string> => new Set(walk(dir).filter(isScreenshot));
