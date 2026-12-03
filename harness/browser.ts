/** Node-only: Playwright Chromium (SwiftShader WebGL) driving one harness page per renderer. */
import { chromium, type Browser, type Page } from "playwright";
import type { PickRecord, RenderRequest, RenderResult } from "./page/types";

export const CHROMIUM_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];

export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: CHROMIUM_ARGS });
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`renderer hung (Target timeout after ${ms} ms)`)), ms).unref())]);

/** Per-asset render limit on a warm page, and for the first render on a freshly opened page (start-up costs). */
export const RENDER_TIMEOUT_MS = 90_000;
export const COLD_RENDER_TIMEOUT_MS = 240_000;

/** Extra attempts after a hang or crash of the renderer page. */
export const MAX_RETRIES = 2;

export interface RendererPage {
  render(req: RenderRequest, opts?: { retry?: boolean }): Promise<{ png: Uint8Array; rgba: Uint8Array; info: string; retries: number; picks?: PickRecord[] }>;
  /** Console errors / page errors seen since the last call. */
  drainLog(): string[];
  close(): Promise<void>;
}

export async function openRenderer(browser: Browser, baseUrl: string, renderer: "three" | "sample" | "babylon"): Promise<RendererPage> {
  const log: string[] = [];
  const open = async (): Promise<Page> => {
    const page = await browser.newPage();
    page.on("console", (m) => m.type() === "error" && log.push(m.text()));
    page.on("pageerror", (e) => log.push(String(e)));
    await page.goto(`${baseUrl}/${renderer}.html`);
    await page.waitForFunction("window.harnessReady === true", undefined, { timeout: 180_000 });
    return page;
  };
  // The first render on a fresh page also pays one-off start-up costs: wasm compilation and, for the Sample Renderer,
  // environment (IBL) prefiltering. Under SwiftShader on a GitHub runner that alone can exceed the per-asset limit, so
  // it gets a longer limit. Without this, every retry (which opens a fresh page) hit the same cold-start timeout.
  let page = await open();
  let fresh = true;
  const once = async (req: RenderRequest) => {
    const limit = fresh ? COLD_RENDER_TIMEOUT_MS : RENDER_TIMEOUT_MS;
    fresh = false;
    const r = (await withTimeout(page.evaluate((q: RenderRequest) => window.harnessRender!(q), req), limit)) as RenderResult;
    const out = { png: Buffer.from(r.png.split(",")[1], "base64"), rgba: Buffer.from(r.rgba, "base64"), info: r.info };
    if (!req.input?.length) return out;
    // pointer proof of concept: real Playwright mouse events over the canvas; the page records the picks
    await page.setViewportSize({ width: Math.max(req.width, 320), height: Math.max(req.height, 240) });
    const box = (await page.locator("canvas").first().boundingBox())!;
    for (const s of req.input) {
      const x = box.x + (s.x * box.width) / req.width, y = box.y + (s.y * box.height) / req.height;
      await page.mouse.move(x, y);
      if (s.type === "click") await page.mouse.click(x, y);
    }
    const picks = (await page.evaluate(() => window.harnessPicks ?? [])) as PickRecord[];
    return { ...out, picks };
  };
  let renders = 0;
  return {
    async render(req, opts) {
      // Mutants are deliberately broken assets: a hang there is an outcome (skipped), not flakiness worth a cold restart.
      const maxRetries = opts?.retry === false ? 0 : MAX_RETRIES;
      // Recycle the page regularly: hundreds of assets in one WebGL context exhaust SwiftShader.
      if (++renders % 150 === 0) {
        await withTimeout(page.close(), 5000).catch(() => undefined);
        page = await open();
        fresh = true;
      }
      // A hung or crashed renderer page (GPU process / OOM / timeout under SwiftShader, flaky on CI runners) is
      // replaced and the asset retried, up to MAX_RETRIES times. Errors that are not hangs/crashes (a load error of a
      // corrupt asset) are thrown at once and never retried.
      for (let retries = 0; ; retries++) {
        try {
          return { ...(await once(req)), retries };
        } catch (e) {
          if (!/crashed|closed|Target/i.test(String((e as Error).message)) || retries >= maxRetries) {
            // a hung page must still be replaced before the next asset, retried or not
            if (/Target|crashed|closed/i.test(String((e as Error).message))) {
              await withTimeout(page.close(), 5000).catch(() => undefined);
              page = await open();
              fresh = true;
            }
            throw Object.assign(e as Error, { retries });
          }
          await withTimeout(page.close(), 5000).catch(() => undefined);
          page = await open();
          fresh = true;
        }
      }
    },
    drainLog: () => log.splice(0),
    close: () => page.close()
  };
}
