import { buildCellAsset, planTests } from "./src/core";
import "./src/features";
import { runHeadless } from "./tests/interactivity-helpers";
import { fitCamera, imageSize } from "./src/oracle/frontview";
const feat = process.argv[2] ?? "matrix.material.core";
const plans = planTests({ features: [feat] }).filter((p) => String(p.params.writer).startsWith("ia."));
for (const plan of plans) {
  const { doc, bounds } = buildCellAsset(plan);
  const json = structuredClone(doc.json);
  const spec = plan.feature.interactivity!(plan.params, { bounds })!;
  const cells = json.extras.gltfCts.cells;
  const res = runHeadless(json, spec.duration, 60, spec.input?.length ? { events: spec.input, bounds, pixelWidth: plan.feature.pixelWidth ?? 400 } : undefined, doc.bin());
  const bad: string[] = [];
  for (const c of cells) {
    const pass = (res.vars.get(`TestResult_HasPassed_${c.probe}`) as boolean[] | undefined)?.[0];
    const w = res.writes.get(c.pointer);
    const same = (a: any, b: any): boolean => Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x: number, i: number) => Math.abs(x - b[i]) < 1e-5) : Math.abs(Number(a) - Number(b)) < 1e-5;
    if (w === undefined || !same(w, c.V)) bad.push(`${c.probe}: FINAL write=${JSON.stringify(w)} V=${JSON.stringify(c.V)}`);
    if (pass !== true) bad.push(`${c.probe}: passed=${pass} write=${JSON.stringify(w)} rows=${[0,1,2,3,4,5].map(k=>(res.vars.get(`TestResult_Row_${c.probe}#${k}`) as any)?.[0]).join(",")}`);
  }
  console.log(plan.name, plan.params.writer, plan.params.trigger, plan.params.value, `dur=${spec.duration}`, bad.length ? "BAD" : "ok");
  for (const b of bad) console.log("   ", b);
}
