/** Pure scheduling shared by the Node driver and the harness pages (no node:/DOM imports): frame steps of an interactivity render and when scripted input is delivered. */
import type { InputEvent } from "../src/features/types";

export interface StepSpec { duration: number; tickHz?: number }

/** `n` frame steps of `ms` fake milliseconds each cover `duration` seconds (step i, 1-based, ends at fake time i / tickHz). */
export const stepsOf = (i: StepSpec): { n: number; ms: number } => {
  const hz = i.tickHz ?? 60;
  return { n: Math.ceil(i.duration * hz), ms: 1000 / hz };
};

export interface Delivery {
  /** 0 = right after the graph started (fake time 0), k = after frame step k has been advanced (fake time k / tickHz). */
  afterStep: number;
  event: InputEvent;
}

/**
 * Plan the delivery of scripted input: an event with time t goes out after the first frame step whose fake time k / tickHz is >= t, before the next
 * frame; t <= 0 goes out before the first step. Events with equal t keep array order (stable sort). Throws on a bad event or t beyond the last step.
 */
export function planInput(spec: StepSpec, input: readonly InputEvent[]): Delivery[] {
  const { n } = stepsOf(spec);
  const hz = spec.tickHz ?? 60;
  const out = input.map((event, idx) => {
    if (!(["move", "down", "up", "click"] as string[]).includes(event.kind) || !Number.isFinite(event.t) || !Number.isFinite(event.x) || !Number.isFinite(event.y)) throw new Error(`bad input event ${JSON.stringify(event)}`);
    const afterStep = Math.max(0, Math.ceil((event.t as number) * hz - 1e-9));
    if (afterStep > n) throw new Error(`input event at t=${event.t} s is after the last frame step (duration ${spec.duration} s = ${n} steps)`);
    return { afterStep, event, idx };
  });
  return out.sort((a, b) => a.afterStep - b.afterStep || a.idx - b.idx).map(({ afterStep, event }) => ({ afterStep, event }));
}
