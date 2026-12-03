import type { RenderRequest, RenderResult, StepPlan } from "./types";
import "./types";

/**
 * A renderer page implements the three stepping hooks; `harnessRender` (the one-call API every non-input render uses) is begin + step(all) + end, so
 * a render with and without scripted input runs exactly the same frames. With `input` the Node driver interleaves Playwright mouse events between
 * `harnessStep` calls (harness/browser.ts, schedule in harness/steps.ts); calling `harnessRender` with `input` directly cannot deliver them and rejects.
 */
export interface Session {
  begin(req: RenderRequest): Promise<StepPlan>;
  step(n: number): Promise<void>;
  end(): Promise<RenderResult>;
}

export function registerSession(s: Session): void {
  window.harnessBegin = (req) => s.begin(req);
  window.harnessStep = (n) => s.step(n);
  window.harnessEnd = () => s.end();
  window.harnessRender = async (req) => {
    if (req.input?.length && req.interactivity) throw new Error("scripted input needs the step protocol (harnessBegin / harnessStep / harnessEnd) driven from Node");
    const plan = await s.begin(req);
    await s.step(plan.n);
    return s.end();
  };
  (window as unknown as { harnessReady: boolean }).harnessReady = true;
}
