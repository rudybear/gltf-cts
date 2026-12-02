/** Node-only: Playwright Chromium (SwiftShader WebGL) driving one harness page per renderer. */
import { chromium, type Browser, type Page } from "playwright";
import type { RenderRequest, RenderResult } from "./page/types";

export const CHROMIUM_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];

export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: CHROMIUM_ARGS });
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`renderer hung (Target timeout after ${ms} ms)`)), ms).unref())]);

/** Extra attempts after a hang or crash of the renderer page. */
export const MAX_RETRIES = 2;

export interface RendererPage {
  render(req: RenderRequest): Promise<{ png: Uint8Array; rgba: Uint8Array; info: string; retries: number }>;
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
    await page.waitForFunction("window.harnessReady === true", undefined, { timeout: 60_000 });
    return page;
  };
  let page = await open();
  const once = async (req: RenderRequest) => {
    const r = (await withTimeout(page.evaluate((q: RenderRequest) => window.harnessRender!(q), req), 45_000)) as RenderResult;
    return { png: Buffer.from(r.png.split(",")[1], "base64"), rgba: Buffer.from(r.rgba, "base64"), info: r.info };
  };
  let renders = 0;
  return {
    async render(req) {
      // Recycle the page regularly: hundreds of assets in one WebGL context exhaust SwiftShader.
      if (++renders % 150 === 0) {
        await withTimeout(page.close(), 5000).catch(() => undefined);
        page = await open();
      }
      // A hung or crashed renderer page (GPU process / OOM / timeout under SwiftShader, flaky on CI runners) is
      // replaced and the asset retried, up to MAX_RETRIES times. Errors that are not hangs/crashes (a load error of a
      // corrupt asset) are thrown at once and never retried.
      for (let retries = 0; ; retries++) {
        try {
          return { ...(await once(req)), retries };
        } catch (e) {
          if (!/crashed|closed|Target/i.test(String((e as Error).message)) || retries >= MAX_RETRIES) throw Object.assign(e as Error, { retries });
          await withTimeout(page.close(), 5000).catch(() => undefined);
          page = await open();
        }
      }
    },
    drainLog: () => log.splice(0),
    close: () => page.close()
  };
}
