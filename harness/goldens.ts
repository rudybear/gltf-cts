import fs from "node:fs";
import path from "node:path";
import { groupReadme, type ManifestEntry } from "../src/emit";
import { getFeature } from "../src/features/registry";
import type { Result } from "./report";

/** Reference-render preference: the Khronos Sample Renderer first, then Babylon.js, then three.js. */
export const GOLDEN_PRIORITY = ["sample", "babylon", "three"] as const;
export const RENDERER_LABEL: Record<string, string> = { sample: "Khronos Sample Renderer", babylon: "Babylon.js", three: "three.js" };

export interface GoldenChoice {
  /** Final golden files keyed `<Group>/<Name>/screenshot/<file>.png`. */
  files: Map<string, Uint8Array>;
  /** test name -> renderer the golden came from. */
  sources: Map<string, string>;
  /** Tests with no reference screenshot, and why. */
  missing: { test: string; reason: string }[];
  /** `results` with `golden` kept (and `goldenSource` set) only on the chosen renderer's results. */
  results: Result[];
}

/**
 * Pick one reference renderer per test: highest priority whose REAL render has status `pass` (or `info`: goldenOnly
 * tests carry no assertion) and produced a screenshot. xfail / fail / error renders show an engine gap (often a red X)
 * and are never used. Failure-mode shots and strips come from the same renderer. `candidates` is keyed `<renderer>/<golden path>`.
 */
export function chooseGoldens(results: Result[], candidates: ReadonlyMap<string, Uint8Array>): GoldenChoice {
  const files = new Map<string, Uint8Array>();
  const sources = new Map<string, string>();
  const missing: GoldenChoice["missing"] = [];
  const tests = [...new Set(results.filter((r) => !r.mutant).map((r) => r.test))];
  for (const test of tests) {
    const real = results.filter((r) => r.test === test && !r.mutant);
    const pick = GOLDEN_PRIORITY.map((rid) => real.find((r) => r.renderer === rid)).find((r) => r && (r.status === "pass" || r.status === "info") && r.golden && candidates.has(`${r.renderer}/${r.golden}`));
    if (!pick) {
      const refused = real.some((r) => r.status === "pass" && /^refused to load/.test(r.note ?? ""));
      missing.push({ test, reason: refused ? "mustRefuse: a correct viewer shows nothing" : `no renderer passes (${real.map((r) => `${r.renderer}:${r.status}`).join(", ")})` });
      continue;
    }
    sources.set(test, pick.renderer);
    const dir = pick.golden!.slice(0, pick.golden!.lastIndexOf("/") + 1);
    for (const [k, bytes] of candidates) if (k.startsWith(`${pick.renderer}/${dir}`)) files.set(k.slice(pick.renderer.length + 1), bytes);
  }
  const out = results.map((r) => {
    const src = sources.get(r.test);
    if (!r.golden) return r;
    if (src === r.renderer) return { ...r, goldenSource: src };
    const { golden: _g, ...rest } = r;
    return rest;
  });
  return { files, sources, missing, results: out };
}

/** Write screenshots into the generated tree layout (`<Group>/<Name>/screenshot/...`) and refresh group READMEs. */
export function writeGoldens(dir: string, files: Map<string, Uint8Array>, tests: ManifestEntry[], sources?: ReadonlyMap<string, string>): void {
  for (const [rel, bytes] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), bytes);
  }
  // READMEs with thumbnails, only where the tree holds the assets (a generated Output/Positive or the site's assets/).
  const shots = new Set([...files.keys()].map((r) => `Positive/${r}`));
  for (const group of new Set(tests.map((t) => t.group))) {
    const rows = tests.filter((t) => t.group === group);
    if (!fs.existsSync(path.join(dir, group, rows[0].name))) continue;
    const f = getFeature(rows[0].featureId)!;
    fs.writeFileSync(path.join(dir, group, "README.md"), groupReadme(group, f.summary, f.axes.map((a) => a.name), rows, shots, sources ? new Map([...sources].map(([t, r]) => [t, RENDERER_LABEL[r] ?? r])) : undefined));
  }
}
