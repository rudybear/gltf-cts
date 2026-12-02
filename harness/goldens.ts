import fs from "node:fs";
import path from "node:path";
import { groupReadme, type ManifestEntry } from "../src/emit";
import { getFeature } from "../src/features/registry";

/** Write screenshots into the generated tree layout (`<Group>/<Name>/screenshot/...`) and refresh group READMEs. */
export function writeGoldens(dir: string, files: Map<string, Uint8Array>, tests: ManifestEntry[]): void {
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
    fs.writeFileSync(path.join(dir, group, "README.md"), groupReadme(group, f.summary, f.axes.map((a) => a.name), rows, shots));
  }
}
