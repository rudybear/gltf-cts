/**
 * Playwright smoke test of the site viewers' KHR_interactivity controls (run: `pnpm tsx scripts/site-interactivity-smoke.ts [baseUrl] [outDir] [a|b]`,
 * baseUrl = a served `pnpm site:build` output or the dev server, default http://localhost:8123/).
 *  A. a manifest asset (Interactivity_Feature_01) in every viewer: controls exist, load stopped (red X), Play -> green, Stop freezes time,
 *     Restart -> red again, then green; model-viewer's controls are disabled with a reason.
 *  B. a synthetic asset (uploaded on generate.html) with event/onSelect and event/onHoverIn / onHoverOut on real nodes: a real mouse
 *     click / hover over each canvas must reach the graph (selection moves a quad, hover scales the other).
 * Known gap: Babylon.js 9.38.1 picks the meshes (its scene pointer path receives the click / hover and the loader's mesh-pick / pointer-over
 * blocks get the events) but the graph's onSelect / onHoverIn / onHoverOut handlers did not activate for this asset (reported as "gap").
 * SMOKE_DPR=2 runs with a device pixel ratio of 2.
 * Screenshots go to outDir (default ./interactivity-smoke); the exit code is non-zero when an expectation fails.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { CHROMIUM_ARGS } from "../harness/browser";

const base = process.argv[2] ?? "http://localhost:8123/";
const out = path.resolve(process.argv[3] ?? "interactivity-smoke");
/** Optional 3rd argument: "a" or "b" runs only that part (B works against the dev server, which serves no assets). */
const only = process.argv[4];
fs.mkdirSync(out, { recursive: true });
let failures = 0;
/** `known`: a documented engine gap (reported as "gap", not a failure; a pass is still reported as ok). */
const check = (ok: boolean, what: string, known = false): void => { console.log(`${ok ? "ok  " : known ? "gap " : "FAIL"} ${what}`); if (!ok && !known) failures++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pixel statistics of a viewer's canvas: green / red cell marks, A (red quad) centroid, B (blue quad) size. */
async function stats(page: Page, viewer: string): Promise<{ red: number; green: number; blue: number; redCy: number }> {
  return page.evaluate((id) => {
    const src = document.querySelector<HTMLCanvasElement>(`.vcell[data-viewer="${id}"] canvas`)!;
    const c = document.createElement("canvas");
    c.width = src.width; c.height = src.height;
    const g = c.getContext("2d")!;
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let red = 0, green = 0, blue = 0, sy = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 170 && gg < 90 && b < 90) { red++; sy += Math.floor(p / c.width); }
      else if (gg > 140 && r < 110 && b < 110) green++;
      else if (b > 170 && r < 90 && gg < 90) blue++;
    }
    return { red, green, blue, redCy: red ? sy / red / c.height : -1 };
  }, viewer);
}
const status = (page: Page, v: string) => page.locator(`.vcell[data-viewer="${v}"] .vinterstatus`).textContent();
const btn = (page: Page, v: string, cls: string) => page.locator(`.vcell[data-viewer="${v}"] .${cls}`);
const shot = (page: Page, v: string, name: string) => page.locator(`.vcell[data-viewer="${v}"] .vstage`).screenshot({ path: path.join(out, `${v}-${name}.png`) });
async function loaded(page: Page, viewers: string[]): Promise<void> {
  for (const v of viewers) await page.waitForSelector(`.vcell[data-viewer="${v}"][data-state="ok"], .vcell[data-viewer="${v}"][data-state="error"]`, { timeout: 90_000 });
}
const timeOf = async (page: Page, v: string): Promise<number> => Number(/t=([\d.]+)s/.exec((await status(page, v)) ?? "")?.[1] ?? NaN);

/** A two-quad asset: A (red, node 0, onSelect -> moves up), B (blue, node 1, onHoverIn -> scale 1.5, onHoverOut -> scale 1). */
function selectHoverAsset(): Uint8Array {
  const quad = new Float32Array([-0.4, -0.4, 0, 0.4, -0.4, 0, 0.4, 0.4, 0, -0.4, 0.4, 0]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const buf = Buffer.concat([Buffer.from(quad.buffer), Buffer.from(idx.buffer), Buffer.alloc(0)]);
  const nodes = [{ mesh: 0, translation: [-0.6, 0, 0], extensions: { KHR_node_selectability: { selectable: true }, KHR_node_hoverability: { hoverable: true } } },
    { mesh: 1, translation: [0.6, 0, 0], extensions: { KHR_node_selectability: { selectable: true }, KHR_node_hoverability: { hoverable: true } } }];
  // extension events declare their output sockets (types: 0 float3, 1 ref, 2 int); engines match the declaration against the extension's schema
  const hover = { hoveredNode: { type: 1 }, controllerIndex: { type: 2 } };
  const decl = [
    { op: "event/onSelect", extension: "KHR_node_selectability", outputValueSockets: { selectedNode: { type: 1 }, controllerIndex: { type: 2 }, selectionPoint: { type: 0 }, selectionRayOrigin: { type: 0 } } },
    { op: "event/onHoverIn", extension: "KHR_node_hoverability", outputValueSockets: hover },
    { op: "event/onHoverOut", extension: "KHR_node_hoverability", outputValueSockets: hover },
    { op: "pointer/set" }
  ];
  const set = (ptr: string, type: number, v: number[]) => ({ declaration: 3, configuration: { pointer: { value: [ptr] }, type: { value: [type] } }, values: { value: { type, value: v } } });
  const graph = {
    types: [{ signature: "float3" }, { signature: "ref" }, { signature: "int" }],
    declarations: decl,
    nodes: [
      { declaration: 0, configuration: { nodeIndex: { value: [0] } }, flows: { out: { node: 3, socket: "in" } } },
      { declaration: 1, configuration: { nodeIndex: { value: [1] } }, flows: { out: { node: 4, socket: "in" } } },
      { declaration: 2, configuration: { nodeIndex: { value: [1] } }, flows: { out: { node: 5, socket: "in" } } },
      set("/nodes/0/translation", 0, [-0.6, 0.5, 0]),
      set("/nodes/1/scale", 0, [1.5, 1.5, 1.5]),
      set("/nodes/1/scale", 0, [1, 1, 1])
    ]
  };
  const gltf = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_interactivity", "KHR_node_selectability", "KHR_node_hoverability"],
    extensionsRequired: ["KHR_interactivity"],
    extensions: { KHR_interactivity: { graph: 0, graphs: [graph] } },
    scene: 0, scenes: [{ nodes: [0, 1] }], nodes,
    meshes: [0, 1].map((m) => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: m }] })),
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 } }, { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-0.4, -0.4, 0], max: [0.4, 0.4, 0] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
    buffers: [{ byteLength: buf.length, uri: `data:application/octet-stream;base64,${buf.toString("base64")}` }]
  };
  return new TextEncoder().encode(JSON.stringify(gltf));
}

const browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
try {
  // ---- A: a manifest asset in every viewer
  if (only !== "b") {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: Number(process.env.SMOKE_DPR ?? 1) });
    page.on("pageerror", (e) => console.log("pageerror:", e.message));
    await page.goto(`${base}index.html?viewers=three,babylon,khronos,modelviewer&autoplay=0`);
    await page.locator('button[data-test="Interactivity_Feature_01"]').click();
    await loaded(page, ["three", "babylon", "khronos", "modelviewer"]);
    await page.locator("#preview-viewers").evaluate((el) => el.scrollIntoView());
    for (const v of ["three", "babylon", "khronos"]) {
      check(await btn(page, v, "vi-play").isVisible() && await btn(page, v, "vi-stop").isVisible() && await btn(page, v, "vi-restart").isVisible(), `${v}: Play / Stop / Restart visible`);
      check(/^stopped t=0\.0s/.test((await status(page, v)) ?? ""), `${v}: loads stopped at t=0 (autoplay=0): ${await status(page, v)}`);
      const before = await stats(page, v);
      await shot(page, v, "1-before");
      await btn(page, v, "vi-play").click();
      await sleep(4000);
      const running = await stats(page, v);
      await shot(page, v, "2-running");
      check(/^running/.test((await status(page, v)) ?? ""), `${v}: Play -> ${await status(page, v)}`);
      console.log(`     ${v} cell marks: before red=${before.red} green=${before.green}; after Play red=${running.red} green=${running.green}`);
      check(running.green > before.green, `${v}: green cells appear after Play (the graph ran)`);
      await btn(page, v, "vi-stop").click();
      const t1 = await timeOf(page, v);
      await sleep(1200);
      check((await timeOf(page, v)) === t1 && /^stopped/.test((await status(page, v)) ?? ""), `${v}: Stop freezes (t=${t1}s)`);
      const stopped = await stats(page, v);
      await shot(page, v, "3-stopped");
      await btn(page, v, "vi-play").click();
      await sleep(600);
      check((await timeOf(page, v)) > t1, `${v}: Play resumes (t ${t1} -> ${await timeOf(page, v)})`);
      const prev = await timeOf(page, v);
      await btn(page, v, "vi-restart").click();
      // Restart reloads the asset: wait until the graph clock starts over
      await page.waitForFunction(([id, prev]) => {
        const m = /t=([\d.]+)s/.exec(document.querySelector(`.vcell[data-viewer="${id}"] .vinterstatus`)?.textContent ?? "");
        return m !== null && Number(m[1]) < (prev as number) - 0.5;
      }, [v, prev] as const, { timeout: 60_000 });
      const restarted = await timeOf(page, v);
      check(restarted < 3 && /^running/.test((await status(page, v)) ?? ""), `${v}: Restart -> running from t=${restarted}s`);
      await sleep(4000);
      const again = await stats(page, v);
      await shot(page, v, "4-after-restart");
      check(again.green >= running.green * 0.9 && again.green > before.green, `${v}: green again after Restart (red=${again.red} green=${again.green}; stopped snapshot green=${stopped.green})`);
    }
    const mv = page.locator('.vcell[data-viewer="modelviewer"]');
    check(await mv.locator(".vi-play").isDisabled() && /does not implement KHR_interactivity/.test((await mv.locator(".vi-play").getAttribute("title")) ?? ""), "model-viewer: controls disabled with the reason as tooltip");
    await page.close();
  }
  // ---- B: click / hover passthrough on a synthetic asset
  if (only !== "a") {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: Number(process.env.SMOKE_DPR ?? 1) });
    page.on("pageerror", (e) => console.log("pageerror:", e.message));
    const file = path.join(out, "select-hover.gltf");
    fs.writeFileSync(file, selectHoverAsset());
    await page.goto(`${base}generate.html?viewers=three,babylon,khronos`);
    await page.locator("#upload").setInputFiles(file);
    await loaded(page, ["three", "babylon", "khronos"]);
    for (const v of ["three", "babylon", "khronos"]) {
      await page.waitForSelector(`.vcell[data-viewer="${v}"][data-interactivity="running"]`, { timeout: 60_000 });
      const stage = page.locator(`.vcell[data-viewer="${v}"] .vstage`);
      await stage.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const box = (await stage.boundingBox())!;
      const at = (fx: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * 0.5 });
      await sleep(800);
      const s0 = await stats(page, v);
      await shot(page, v, "sel-0");
      // hover over B (right quad): onHoverIn scales it
      await page.mouse.move(at(0.5).x, at(0.5).y);
      await page.mouse.move(at(0.786).x, at(0.786).y, { steps: 4 });
      await sleep(1000);
      const s1 = await stats(page, v);
      await shot(page, v, "sel-1-hover");
      check(s1.blue > s0.blue * 1.5, `${v}: hover over the blue quad reaches onHoverIn (blue px ${s0.blue} -> ${s1.blue})`, v === "babylon");
      await page.mouse.move(box.x - 20, box.y - 20, { steps: 4 });
      await sleep(1000);
      const s2 = await stats(page, v);
      console.log(`     ${v}: blue px after the pointer left: ${s2.blue}`);
      check(s2.blue < s1.blue * 0.8, `${v}: pointer leaving reaches onHoverOut (blue px ${s1.blue} -> ${s2.blue})`, v === "babylon");
      // a drag across A must not select; a plain click does
      await page.mouse.move(at(0.214).x, at(0.214).y);
      await page.mouse.down();
      await page.mouse.move(at(0.214).x + 40, at(0.214).y + 10, { steps: 4 });
      await page.mouse.up();
      await sleep(600);
      const s3 = await stats(page, v);
      check(Math.abs(s3.redCy - s0.redCy) < 0.01, `${v}: a drag over the red quad does not select`);
      await page.mouse.click(at(0.214).x, at(0.214).y);
      await sleep(1000);
      const s4 = await stats(page, v);
      await shot(page, v, "sel-2-click");
      check(s4.redCy < s3.redCy - 0.05, `${v}: click on the red quad reaches onSelect (red centroid y ${s3.redCy.toFixed(3)} -> ${s4.redCy.toFixed(3)})`, v === "babylon");
    }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `${failures} expectation(s) failed` : "all expectations met");
process.exit(failures ? 1 : 0);
