/** Per-renderer list of failing interactivity cells from a render report: `tsx scripts/cell-report.ts <report dir> [renderer]`. */
import fs from "node:fs";
import path from "node:path";
import { manifestFor } from "../src/core";

const dir = process.argv[2];
const rep = JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
const tests = new Map(manifestFor({ features: fs.readFileSync("/tmp/rf_features", "utf8").trim().split(","), layouts: ["cells"] }).map((t) => [t.name, t]));
for (const r of rep.results as any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (r.mutant || r.status === "pass" || r.status === "xfail") continue;
  const t = tests.get(r.test);
  const bad = (r.markers ?? []).filter((m: any) => m.fGreen < 0.8 || m.fRed > 0.02); // eslint-disable-line @typescript-eslint/no-explicit-any
  const names = bad.map((m: any) => (t?.markers.find((x) => x.id === m.id)?.sim as { cell: string } | undefined)?.cell ?? m.id); // eslint-disable-line @typescript-eslint/no-explicit-any
  console.log(`${r.renderer} ${r.test} ${r.status}: ${r.note ?? ""}\n   ${names.join(" | ")}`);
}
