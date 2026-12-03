import { orthoHalfExtents } from "./staging";
import type { InputScript } from "./types";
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
  /** Set when the engine threw while running the graph (the run stops). */
  error?: string;
  time = 0;
  private started = false;
  private raf = 0;
  private last = 0;
  private down?: { x: number; y: number; id: number };
  private pending: InputScript["events"] = [];
  private scriptBounds?: InputScript["bounds"];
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
    try {
      this.fireScript();
      this.hooks.tick(dt);
    } catch (e) {
      // an exception inside the engine's graph (e.g. a spec deviation that throws) ends the run visibly instead of a silently frozen loop
      this.error = e instanceof Error ? e.message || String(e) : String(e);
      this.state = "stopped";
      this.changed();
      return;
    }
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

  script(s: InputScript): void {
    this.pending = [...s.events].sort((a, b) => a.t - b.t);
    this.scriptBounds = s.bounds;
  }

  /**
   * Scripted events that are due on the graph clock, mapped from world XY onto this canvas (same fit as the stage camera)
   * and sent as real DOM pointer events, so every engine handles them through its normal input path (three.js and the
   * Sample Renderer through this Runner's listeners, Babylon.js through its own scene picking).
   */
  private fireScript(): void {
    const b = this.scriptBounds;
    if (!b) return;
    while (this.pending.length && this.pending[0].t <= this.time) {
      const e = this.pending.shift()!;
      const r = this.canvas.getBoundingClientRect();
      const { hw, hh } = orthoHalfExtents(b.sx, b.sy, r.width / r.height);
      const clientX = r.left + ((e.wx - b.cx) / hw) * (r.width / 2) + r.width / 2;
      const clientY = r.top + r.height / 2 - ((e.wy - b.cy) / hh) * (r.height / 2);
      const send = (type: string, buttons: number): void => {
        this.canvas.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: type === "pointermove" ? -1 : 0, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, composed: true }));
      };
      if (e.kind === "move") send("pointermove", 0);
      else if (e.kind === "down") send("pointerdown", 1);
      else if (e.kind === "up") send("pointerup", 0);
      else { send("pointermove", 0); send("pointerdown", 1); send("pointerup", 0); }
    }
  }

  /** Remove the listeners and the frame loop (the viewer calls this before it replaces or clears the asset). */
  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.state = "stopped";
    for (const f of this.off.splice(0)) f();
  }
}
