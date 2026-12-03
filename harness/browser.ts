/** Node-only: Playwright Chromium (SwiftShader WebGL) driving one harness page per renderer. */
import { chromium, type Browser, type Page } from "playwright";
import type { PickRecord, RenderRequest, RenderResult, StepPlan } from "./page/types";
import { planInput } from "./steps";

export const CHROMIUM_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];

export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: CHROMIUM_ARGS });
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`renderer hung (Target timeout after ${ms} ms)`)), ms).unref())]);

/** Per-asset render limit on a warm page, and for the first render on a freshly opened page (start-up costs). */
export const RENDER_TIMEOUT_MS = 90_000;
export const COLD_RENDER_TIMEOUT_MS = 480_000;
/** Hangs in a row (fresh browsers included) after which the renderer is declared unusable on this machine: the run then
 * stops with a clear error instead of spending the rest of the CI job limit on cold-start timeouts. */
export const MAX_CONSECUTIVE_HANGS = 4;

/** Page errors that mean a wasm module trapped or aborted: the render will never complete. */
const WASM_TRAP = /RuntimeError|unreachable|Aborted\(|memory access out of bounds|wasm/i;

/** Extra attempts after a hang or crash of the renderer page. */
export const MAX_RETRIES = 2;

/**
 * A render with scripted pointer input: the page steps its fake clock only when told to (`harnessStep`), so the real Playwright mouse events can be
 * delivered between two frames at an exact fake time. `window.harnessBegin` loads the asset and starts the graph (fake time 0); the events
 * of each step index (harness/steps.ts `planInput`) go out after that many steps have been advanced; `harnessEnd` settles and captures.
 * The canvas sits at the page origin, so viewport pixels are canvas pixels; the viewport is enlarged to hold the whole canvas.
 */
async function scripted(page: Page, req: RenderRequest): Promise<RenderResult> {
  if (!req.interactivity) throw new Error("input needs interactivity (a fake clock to schedule against)");
  const plan = planInput(req.interactivity, req.input!);
  await page.setViewportSize({ width: Math.max(req.width, 320), height: Math.max(req.height, 240) });
  try {
    const { n } = (await page.evaluate((q: RenderRequest) => window.harnessBegin!(q), req)) as StepPlan;
    let at = 0;
    let pos: { x: number; y: number } | undefined;
    const moveTo = async (x: number, y: number) => {
      if (pos?.x !== x || pos?.y !== y) await page.mouse.move(x, y);
      pos = { x, y };
    };
    for (const d of plan) {
      if (d.afterStep > at) {
        await page.evaluate((k: number) => window.harnessStep!(k), d.afterStep - at);
        at = d.afterStep;
      }
      const { kind, x, y } = d.event;
      if (kind === "move") await page.mouse.move(x, y);
      else if (kind === "click") { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); }
      else { await moveTo(x, y); await (kind === "down" ? page.mouse.down() : page.mouse.up()); }
      pos = { x, y };
    }
    if (n > at) await page.evaluate((k: number) => window.harnessStep!(k), n - at);
    return (await page.evaluate(() => window.harnessEnd!())) as RenderResult;
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 }).catch(() => undefined);
  }
}

export interface RendererPage {
  render(req: RenderRequest, opts?: { retry?: boolean }): Promise<{ png: Uint8Array; rgba: Uint8Array; info: string; retries: number; picks?: PickRecord[] }>;
  /** Console errors / page errors seen since the last call. */
  drainLog(): string[];
  close(): Promise<void>;
}

export async function openRenderer(browser: Browser, baseUrl: string, renderer: "three" | "sample" | "babylon"): Promise<RendererPage> {
  const log: string[] = [];
  // A hang can wedge the whole browser (the shared GPU process under SwiftShader), not only the page: on CI every
  // fresh page then hung too, and each later asset burned 90 s + 2 × 240 s before failing. After a hang the page is
  // therefore reopened in a freshly launched private browser.
  let br = browser;
  let owned = false;
  const open = async (): Promise<Page> => {
    const page = await br.newPage();
    page.on("console", (m) => m.type() === "error" && log.push(m.text()));
    page.on("pageerror", (e) => log.push(String(e)));
    await page.goto(`${baseUrl}/${renderer}.html`, { timeout: 120_000 });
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
    // A wasm trap inside a decoder (e.g. a corrupted Draco/meshopt/KTX2 mutant in the Sample Renderer) often leaves the
    // render promise pending forever; fail fast on the page error instead of waiting out the whole timeout.
    let onTrap: ((e: Error) => void) | undefined;
    const trapped = new Promise<never>((_, rej) => {
      onTrap = (e: Error) => { if (WASM_TRAP.test(String(e))) rej(new Error(`renderer crashed: ${String(e).slice(0, 200)}`)); };
      page.on("pageerror", onTrap);
    });
    let r: RenderResult;
    try {
      // scheduled input needs the stepping protocol; without a clock (`interactivity` absent) the events run after a plain render (pick-recorder proof of concept)
      const job = req.input?.length && req.interactivity ? scripted(page, req) : page.evaluate((q: RenderRequest) => window.harnessRender!(q), req);
      r = (await withTimeout(Promise.race([job, trapped]), limit)) as RenderResult;
    } finally {
      if (onTrap) page.off("pageerror", onTrap);
      trapped.catch(() => undefined);
    }
    const out = { png: Buffer.from(r.png.split(",")[1], "base64"), rgba: Buffer.from(r.rgba, "base64"), info: r.info };
    if (!req.input?.length) return out;
    if (!req.interactivity) {
      await page.setViewportSize({ width: Math.max(req.width, 320), height: Math.max(req.height, 240) });
      const box = (await page.locator("canvas").first().boundingBox())!;
      for (const s of req.input) {
        const x = box.x + (s.x * box.width) / req.width, y = box.y + (s.y * box.height) / req.height;
        await page.mouse.move(x, y);
        if (s.kind === "click") await page.mouse.click(x, y);
        else if (s.kind === "down") await page.mouse.down();
        else if (s.kind === "up") await page.mouse.up();
      }
    }
    const picks = (await page.evaluate(() => window.harnessPicks ?? [])) as PickRecord[];
    return { ...out, picks };
  };
  const recover = async (why: string) => {
    console.log(`\n[${renderer}] renderer hung or crashed (${why.slice(0, 160)}); relaunching the browser`);
    await withTimeout(page.close(), 5000).catch(() => undefined);
    const old = br;
    br = await launch();
    if (owned) await withTimeout(old.close(), 10_000).catch(() => undefined);
    owned = true;
    page = await open();
    fresh = true;
  };
  let renders = 0;
  let hangsInARow = 0;
  const noteHang = (e: unknown) => {
    if (++hangsInARow >= MAX_CONSECUTIVE_HANGS)
      throw Object.assign(new Error(`${renderer} renderer unusable: ${hangsInARow} hangs or crashes in a row, the last: ${String((e as Error).message).slice(0, 160)}`), { fatal: true });
  };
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
          const out = await once(req);
          hangsInARow = 0;
          return { ...out, retries };
        } catch (e) {
          // wasm traps in corrupted mutants ("renderer crashed: RuntimeError…") are outcomes, not an unusable renderer
          if (/Target|closed/i.test(String((e as Error).message))) noteHang(e);
          if (!/crashed|closed|Target/i.test(String((e as Error).message)) || retries >= maxRetries) {
            // a hung page must still be replaced before the next asset, retried or not
            if (/Target|crashed|closed/i.test(String((e as Error).message))) await recover(String((e as Error).message));
            throw Object.assign(e as Error, { retries });
          }
          await recover(String((e as Error).message));
        }
      }
    },
    drainLog: () => log.splice(0),
    close: async () => {
      await withTimeout(page.close(), 5000).catch(() => undefined);
      if (owned) await withTimeout(br.close(), 10_000).catch(() => undefined);
    }
  };
}
