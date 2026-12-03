/**
 * Run loop + pointer gestures shared by the viewers that run KHR_interactivity (state machine: see ViewerInteractivity
 * in types.ts). One Runner per loaded asset; the engine-specific viewer supplies the hooks.
 *
 * Pointer input: the viewers' cameras are fixed (no orbit / pan), so nothing else listens on the canvas. A "click" is a
 * pointerdown + pointerup of the primary button that moved at most CLICK_SLOP pixels (a drag never selects, so it stays
 * available to any camera control); hover follows pointermove and ends on pointerleave. Input is only forwarded while
 * the graph is running (a stopped graph has no event handlers to receive it).
 */
import type { InteractivityState, ViewerInteractivity } from "./types";

/** A pointer position in CSS pixels relative to the canvas' top-left corner, plus the canvas' CSS size. */
export interface PointerAt { x: number; y: number; width: number; height: number }

export interface RunnerHooks {
  /** First Play after a load: start the graph (onStart fires). */
  start(): void;
  /** Stop: freeze graph, delays and animations (state kept). */
  suspend(): void;
  /** Play after Stop: continue where the graph stopped. */
  resume(): void;
  /** One animation frame while running: advance the graph by `dt` seconds and redraw. */
  tick(dt: number): void;
  /** Restart: reload the model in this engine and autoplay (the viewer creates a new Runner). */
  reload(): Promise<void>;
  select?(p: PointerAt): void;
  hover?(p: PointerAt | null): void;
}

const CLICK_SLOP = 5;

export class Runner implements ViewerInteractivity {
  state: InteractivityState = "stopped";
  time = 0;
  private started = false;
  private raf = 0;
  private last = 0;
  private down?: { x: number; y: number; id: number };
  private readonly off: (() => void)[] = [];

  constructor(
    readonly input: string,
    private readonly canvas: HTMLElement,
    private readonly hooks: RunnerHooks,
    private readonly changed: () => void
  ) {
    const at = (e: PointerEvent): PointerAt => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, width: r.width, height: r.height };
    };
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      canvas.addEventListener(type, fn as EventListener);
      this.off.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    on("pointerdown", (e) => { if (e.button === 0) this.down = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    on("pointerup", (e) => {
      const d = this.down;
      this.down = undefined;
      if (e.button !== 0 || !d || d.id !== e.pointerId || this.state !== "running") return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= CLICK_SLOP) hooks.select?.(at(e));
    });
    on("pointercancel", () => { this.down = undefined; });
    on("pointermove", (e) => { if (this.state === "running" && !(e.buttons & 1)) hooks.hover?.(at(e)); });
    on("pointerleave", () => { this.down = undefined; if (this.state === "running") hooks.hover?.(null); });
  }

  private frame = (now: number): void => {
    this.raf = 0;
    if (this.state !== "running") return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;
    this.hooks.tick(dt);
    if (this.state === "running") this.raf = requestAnimationFrame(this.frame);
  };

  play(): void {
    if (this.state === "running") return;
    this.state = "running";
    if (this.started) this.hooks.resume();
    else { this.started = true; this.hooks.start(); }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.changed();
  }

  stop(): void {
    if (this.state !== "running") return;
    this.state = "stopped";
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.hooks.hover?.(null);
    this.hooks.suspend();
    this.changed();
  }

  restart(): Promise<void> { return this.hooks.reload(); }

  /** Remove the listeners and the frame loop (the viewer calls this before it replaces or clears the asset). */
  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.state = "stopped";
    for (const f of this.off.splice(0)) f();
  }
}
