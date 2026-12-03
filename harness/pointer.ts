/**
 * Pointer proof of concept (three.js only): `pnpm tsx harness/pointer.ts [--feature ext.nodeSelectability,ext.nodeHoverability] [--out DIR]`.
 * For every cell of the KHR_node_selectability / KHR_node_hoverability modules it moves and clicks the real Playwright mouse over the centre of the
 * check plate and over the backplate, lets the harness page pick (three.js Raycaster, honouring the node flags, see site/preview.ts `pickAt`) and
 * compares with the CPU reference (src/oracle/picking.ts). HARNESS-PROVIDED REFERENCE BEHAVIOUR: neither three.js, Babylon.js nor the Sample Renderer
 * implements the extensions, and the extensions define no visual response, so this checks our asset geometry + hierarchy against an independent
 * evaluation of the spec rule, not a viewer's conformance. It is not part of `pnpm render` and not counted in the coverage matrix.
 */
import fs from "node:fs";
import path from "node:path";
import { generateSuite, queryFromParams } from "../src/core";
import { expectedPick } from "../src/oracle/picking";
import { fitCamera, imageSize, projectPoint } from "./camera";
import { launch, openRenderer } from "./browser";
import { startPageServer } from "./server";
import type { InputEvent } from "../src/features/types";

const FLAGS: Record<string, { ext: string; prop: string }> = {
  "ext.nodeSelectability": { ext: "KHR_node_selectability", prop: "selectable" },
  "ext.nodeHoverability": { ext: "KHR_node_hoverability", prop: "hoverable" }
};

export async function main(argv: string[]): Promise<number> {
  const fi = argv.indexOf("--feature");
  const features = fi >= 0 ? argv[fi + 1].split(",") : Object.keys(FLAGS);
  const oi = argv.indexOf("--out");
  const out = oi >= 0 ? path.resolve(argv[oi + 1]) : undefined;
  const suite = generateSuite(queryFromParams((k) => (k === "feature" ? [features.join(",")] : k === "format" ? ["embedded"] : [])));
  const server = await startPageServer();
  const browser = await launch();
  const lines: string[] = [];
  let bad = 0, n = 0;
  try {
    const page = await openRenderer(browser, server.url, "three");
    for (const t of suite.tests) {
      const flag = FLAGS[t.featureId];
      const file = t.files["glTF-Embedded"];
      if (!flag || !file) continue;
      const json = JSON.parse(new TextDecoder().decode(suite.files.get(file)!));
      const cam = fitCamera(t.bounds);
      const size = imageSize(cam, 400);
      // centre of the check plate (inside every plate) and a point on the backplate outside the plates (cell is 1 x 1, plates at most 0.86)
      const spots: [number, number][] = [[0, 0], [-0.46, 0.46]];
      const input: InputEvent[] = spots.flatMap(([wx, wy]) => {
        const [x, y] = projectPoint(cam, size, wx, wy);
        return [{ kind: "move" as const, x, y }, { kind: "click" as const, x, y }];
      });
      const r = await page.render({ gltf: JSON.stringify(json), width: size.width, height: size.height, camera: cam, input });
      // a click step also moves the pointer first, so match records by type and position instead of by index
      const at = (type: "move" | "click", wx: number, wy: number) => {
        const [x, y] = projectPoint(cam, size, wx, wy);
        return (r.picks ?? []).find((p) => p.type === type && Math.abs(p.x - x) <= 1 && Math.abs(p.y - y) <= 1);
      };
      spots.forEach(([wx, wy], i) => {
        const want = expectedPick(json, wx, wy, flag.ext, flag.prop);
        const rec = at(flag.prop === "selectable" ? "click" : "move", wx, wy);
        const got = flag.prop === "selectable" ? rec?.selected : rec?.hovered;
        n++;
        if (!rec || (got ?? null) !== want) { bad++; lines.push(`MISMATCH ${t.name} spot ${i}: expected ${want}, page picked ${rec ? got ?? null : "(no event)"}`); }
      });
      process.stdout.write(`\r${t.name}   `);
    }
    await page.close();
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`\n${n} picks compared, ${bad} mismatch(es)`);
  for (const l of lines.slice(0, 30)) console.log(l);
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ compared: n, mismatches: lines }, null, 2)); }
  return bad ? 1 : 0;
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
