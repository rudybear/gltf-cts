import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launch } from "../harness/browser";
import { coverageJson, matrixPicker } from "../src";
import { buildCoverage } from "../src/coverage";
import { siteConfig } from "../site/vite.config";

const haveChromium = fs.existsSync(chromium.executablePath());
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json" };

// generate.html in a real browser: a matrix URL restores the picker and generates the asset (the page without the prebuilt assets: it generates in the browser).
describe.skipIf(!haveChromium)("generate.html matrix picker (site test)", () => {
  let dir: string, server: http.Server, browser: Browser, base: string;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-site-ui-"));
    await build({ ...(siteConfig(dir) as object), configFile: false });
    // the coverage page reads api/coverage.json and (when the CI render ran) render/matrix-pairs.json: a fake engine failure for the first pair
    fs.mkdirSync(path.join(dir, "api"), { recursive: true });
    fs.writeFileSync(path.join(dir, "api/coverage.json"), coverageJson());
    const f0 = buildCoverage().pairs.families[0], r0 = f0.rows[0];
    fs.mkdirSync(path.join(dir, "render"), { recursive: true });
    fs.writeFileSync(path.join(dir, "render/matrix-pairs.json"), JSON.stringify({ renderers: ["three", "babylon"], pairs: { [`${f0.id}|${r0.probe}|static`]: { three: { pass: 1, fail: 0 }, babylon: { pass: 0, fail: 1 } } } }));
    server = http.createServer((req, res) => {
      const p = path.join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
      if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; res.end(); return; }
      res.setHeader("content-type", MIME[path.extname(p)] ?? "application/octet-stream");
      res.end(fs.readFileSync(p));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launch();
  }, 300_000);
  afterAll(async () => {
    await browser?.close();
    await new Promise((r) => server?.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const fam = matrixPicker().find((f) => f.id === "matrix.material.clearcoat")!;
  const probe = fam.probes[1].id;

  async function open(query: string) {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${base}/generate.html?${query}&viewers=three`);
    return { page, errors };
  }
  const glbMagic = (page: import("playwright").Page) =>
    page.evaluate(async () => {
      const a = document.querySelector<HTMLAnchorElement>('#result a[download$=".glb"]')!;
      const b = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
      return { magic: new TextDecoder().decode(b.subarray(0, 4)), size: b.length, file: a.download };
    });

  it("opens a shared matrix URL, restores the selection and generates the asset", async () => {
    const { page, errors } = await open(`feature=matrix.material.clearcoat&probe=${encodeURIComponent(probe)}&writer=anim.cubic&trigger=none&value=typical`);
    await page.waitForSelector("#result[data-name]", { timeout: 120_000 });
    expect(await page.locator("#feature").inputValue()).toBe("matrix.material.clearcoat");
    expect(await page.locator("#m-writer").inputValue()).toBe("anim.cubic");
    expect(await page.locator("#m-trigger").inputValue()).toBe("none");
    expect(await page.locator("#m-value").inputValue()).toBe("typical");
    expect(await page.locator('#m-probes input:checked').count()).toBe(1);
    expect(await page.locator(`#m-probes input[data-probe="${probe}"]`).isChecked()).toBe(true);
    const name = await page.locator("#result").getAttribute("data-name");
    expect(name).toMatch(/^Matrix_Material_Clearcoat_anim-cubic_/);
    const glb = await glbMagic(page);
    expect(glb.magic).toBe("glTF");
    expect(glb.size).toBeGreaterThan(1000);
    expect(glb.file).toBe(`${name}.glb`);
    expect(await page.locator("#error").isHidden()).toBe(true);
    // the URL keeps the whole selection
    const q = new URL(page.url()).searchParams;
    expect(Object.fromEntries(["feature", "probe", "writer", "trigger", "value"].map((k) => [k, q.get(k)]))).toEqual({ feature: "matrix.material.clearcoat", probe, writer: "anim.cubic", trigger: "none", value: "typical" });
    expect(errors).toEqual([]);
    await page.close();
  }, 180_000);

  it("changing the writer re-derives the valid trigger / value options and updates the URL; an invalid combination in the URL falls back", async () => {
    // onStart is not a trigger of anim.cubic: the page falls back to its first valid trigger instead of failing
    const { page } = await open(`feature=matrix.material.clearcoat&probe=${encodeURIComponent(probe)}&writer=anim.cubic&trigger=onStart&value=typical`);
    await page.waitForSelector("#result[data-name]", { timeout: 120_000 });
    expect(await page.locator("#m-trigger").inputValue()).toBe("none");
    await page.selectOption("#m-writer", "ia.set");
    await page.waitForFunction(() => document.querySelector("#result")?.getAttribute("data-name")?.includes("ia-set"), undefined, { timeout: 120_000 });
    expect(await page.locator("#m-trigger option").allTextContents()).toContain("onStart");
    expect(new URL(page.url()).searchParams.get("writer")).toBe("ia.set");
    expect((await glbMagic(page)).magic).toBe("glTF");
    await page.close();
  }, 180_000);

  it("the whole-sheet shortcut selects every probe the writer can drive", async () => {
    const { page } = await open(`feature=matrix.material.clearcoat&writer=anim.step&probe=${encodeURIComponent(probe)}`);
    await page.waitForSelector("#result[data-name]", { timeout: 120_000 });
    expect(await page.locator("#m-probes input:checked").count()).toBe(1);
    await page.getByRole("button", { name: /Whole sheet/ }).click();
    await page.waitForFunction((n) => document.querySelectorAll("#m-probes input:checked").length === n, fam.probes.length);
    expect(new URL(page.url()).searchParams.get("probe")).toBe("all");
    await page.close();
  }, 180_000);

  it("coverage.html shows the headline 'matrix pairs proven: N / M' and the property x writer grids with the engines that fail a pair", async () => {
    const pairs = buildCoverage().pairs;
    const page = await browser.newPage();
    await page.goto(`${base}/coverage.html`);
    await page.waitForSelector("#pairs-kpi", { timeout: 120_000 });
    expect(await page.locator("#pairs-kpi").textContent()).toContain(`Matrix pairs proven: ${pairs.proven} / ${pairs.total}`);
    expect(await page.locator("details.area[id^='pairs-']").count()).toBe(pairs.families.length);
    await page.locator("#matrix-pairs > summary").click();
    await page.locator("#pairs-" + pairs.families[0].id.replace(/\./g, "\\.") + " > summary").click();
    const f0 = pairs.families[0];
    expect(await page.locator("#pairs-" + f0.id.replace(/\./g, "\\.") + " thead th").count()).toBe(f0.writers.length + 1);
    const first = page.locator("#pairs-" + f0.id.replace(/\./g, "\\.") + " tbody tr").first().locator("td.pair").first();
    expect(await first.textContent()).toContain("fails: Babylon.js 1/1");
    await page.close();
  }, 180_000);
});
