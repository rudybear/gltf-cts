/** Node-only: Playwright Chromium (SwiftShader WebGL) driving one harness page per renderer. */
import { chromium, type Browser, type Page } from "playwright";
import type { RenderRequest, RenderResult } from "./page/types";

export const CHROMIUM_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];

export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: CHROMIUM_ARGS });
}

export interface RendererPage {
  render(req: RenderRequest): Promise<{ png: Uint8Array; rgba: Uint8Array; info: string }>;
  /** Console errors / page errors seen since the last call. */
  drainLog(): string[];
  close(): Promise<void>;
}

export async function openRenderer(browser: Browser, baseUrl: string, renderer: "three" | "sample"): Promise<RendererPage> {
  const page: Page = await browser.newPage();
  const log: string[] = [];
  page.on("console", (m) => m.type() === "error" && log.push(m.text()));
  page.on("pageerror", (e) => log.push(String(e)));
  await page.goto(`${baseUrl}/${renderer}.html`);
  await page.waitForFunction("window.harnessReady === true", undefined, { timeout: 60_000 });
  return {
    async render(req) {
      const r = (await page.evaluate((q: RenderRequest) => window.harnessRender!(q), req)) as RenderResult;
      return { png: Buffer.from(r.png.split(",")[1], "base64"), rgba: Buffer.from(r.rgba, "base64"), info: r.info };
    },
    drainLog: () => log.splice(0),
    close: () => page.close()
  };
}
