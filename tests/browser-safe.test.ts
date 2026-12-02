import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../src");
const CORE_DIRS = ["coverage", "builder", "raster", "cell", "oracle", "features", "permute", "emit"];
const CORE_FILES = ["core.ts", "index.ts", "api.ts"];
// Node-only by design: cli.ts, server/*, node/*, validate.ts
const FORBIDDEN = /^(node:.*|fs|path|crypto|http|https|os|child_process|stream|zlib|url|util|buffer|net|worker_threads)(\/.*)?$/;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
}

describe("core is browser-safe", () => {
  const coreFiles = [...CORE_DIRS.flatMap((d) => files(path.join(SRC, d))), ...CORE_FILES.map((f) => path.join(SRC, f))];

  it("scans a sensible number of files", () => expect(coreFiles.length).toBeGreaterThan(20));

  it("no core file imports node:* / fs / path / crypto / http / ...", () => {
    const bad: string[] = [];
    for (const f of coreFiles) {
      const text = fs.readFileSync(f, "utf8");
      const specs = [...text.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/g), ...text.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g), ...text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g), ...text.matchAll(/^import\s+["']([^"']+)["']/gm)].map((m) => m[1]);
      for (const s of specs) if (FORBIDDEN.test(s)) bad.push(`${path.relative(SRC, f)} imports ${s}`);
      if (/\bBuffer\b/.test(text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ""))) bad.push(`${path.relative(SRC, f)} uses Buffer`);
      if (/\bprocess\./.test(text)) bad.push(`${path.relative(SRC, f)} uses process`);
    }
    expect(bad).toEqual([]);
  });

  it("core files only import from other core files or bare browser-safe packages", () => {
    for (const f of coreFiles) {
      const text = fs.readFileSync(f, "utf8");
      for (const m of text.matchAll(/from\s+["'](\.[^"']*)["']/g)) {
        const target = path.resolve(path.dirname(f), m[1]);
        const rel = path.relative(SRC, target);
        expect(rel.startsWith("server") || rel.startsWith("node") || rel.startsWith("cli") || rel.startsWith("validate"), `${path.relative(SRC, f)} -> ${m[1]}`).toBe(false);
      }
    }
  });

  it("src/index.ts exports the generator API", async () => {
    const api = await import("../src/index");
    for (const k of ["generateSuite", "generateOne", "planTests", "pairwise", "encodePng", "Doc", "textureSampler", "simulateUvSelect"]) expect(api, k).toHaveProperty(k);
  });
});
