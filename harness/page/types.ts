import type { InputEvent } from "../../src/features/types";
export type { InputEvent };

/** Contract between the Node driver and the harness pages (`window.harnessRender`). */
export interface RenderRequest {
  /** glTF JSON text (self-contained, embedded buffers). */
  gltf: string;
  width: number;
  height: number;
  /** Orthographic front camera in world units (three.js); the sample renderer reads it from the injected camera node. */
  camera: { cx: number; cy: number; halfW: number; halfH: number };
  /**
   * Camera tests: render through glTF camera `cameras[assetCamera]` of the asset (the front camera above is ignored) at
   * exactly width x height. Effective aspect ratio per spec: the camera's `aspectRatio` when present, else width / height.
   */
  assetCamera?: number;
  /**
   * Animated assets: apply every animation of the asset at this time (seconds, <= its duration) before drawing. Absent =
   * the asset's static pose (no animation applied).
   */
  time?: number;
  /**
   * KHR_interactivity assets: start the graph, advance a fake clock in fixed steps of 1 / tickHz (default 60 Hz) up to `duration`
   * seconds, rendering a frame per step, then capture. Absent: the asset is drawn as loaded (graph, if any, not run).
   */
  interactivity?: { duration: number; tickHz?: number };
  /**
   * Scripted pointer input (needs `interactivity`): events in viewport pixels (origin top-left of the canvas) at fake-clock times, delivered by the
   * Node driver through Playwright mouse events between frame steps (see harness/input.ts for the exact semantics). The page only exposes the
   * stepping hooks; a page asked to render this request in ONE harnessRender call (no driver) rejects it.
   */
  input?: InputEvent[];
  /** "lit": fixed directional light + dim ambient (see LIT in harness/page/lighting.ts) instead of flat ambient; "env": procedural image-based lighting (src/oracle/env.ts) only. Absent: flat. */
  lighting?: "lit" | "env" | "furnace";
  /** Base64 GLB bytes. When present the page loads these instead of `gltf` (container-level tests); `gltf` is then ignored. */
  glb?: string;
}
export interface RenderResult {
  /** PNG data URL of the canvas. */
  png: string;
  /** Raw RGBA8 pixels, base64, top row first. */
  rgba: string;
  info: string;
}
/** Stepping protocol (the page implements it; `harnessRender` = begin, step(all), end): lets the Node driver deliver mouse events between frames. */
export interface StepPlan {
  /** Number of frame steps up to `duration` and the fake milliseconds of one step. */
  n: number;
  ms: number;
}
declare global {
  interface Window {
    harnessRender?: (req: RenderRequest) => Promise<RenderResult>;
    /** Load the asset, start the graph (fake time 0), no frame step yet. */
    harnessBegin?: (req: RenderRequest) => Promise<StepPlan>;
    /** Advance `n` frame steps (fake time += n / tickHz). */
    harnessStep?: (n: number) => Promise<void>;
    /** Settle, capture, tear down. */
    harnessEnd?: () => Promise<RenderResult>;
  }
}
