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
  /** "lit": fixed directional light + dim ambient (see LIT in harness/page/lighting.ts) instead of flat ambient; "env": procedural image-based lighting (src/oracle/env.ts) only. Absent: flat. */
  lighting?: "lit" | "asset" | "env" | "furnace";
  // "asset": NO harness light (no sun, ambient intensity 0, no IBL): the only light is what the asset declares via KHR_lights_punctual.
  /** Base64 GLB bytes. When present the page loads these instead of `gltf` (container-level tests); `gltf` is then ignored. */
  glb?: string;
  /** KHR_materials_variants: select this variant (index into the root `variants` list, or its name) after loading. Absent: no variant is selected. */
  variant?: number | string;
  /**
   * Pointer proof of concept (additive; absent for every ordinary test): after loading, the harness driver performs these steps with Playwright's
   * mouse over the canvas (coordinates are canvas pixels, origin top-left). The page listens to pointermove / click on the canvas and records, per
   * event, what a picking viewer would find (RenderResult.picks). Only the three.js page implements it; the glTF extensions define the node flags,
   * not a visual response, so the expected picks are harness-provided reference behaviour (see harness/pointer.ts).
   */
  input?: InputStep[];
}
export interface InputStep { type: "move" | "click"; x: number; y: number }
/** One recorded pointer event: hits nearest first, and the first hit that is selectable / hoverable per the KHR_node_* flags (null = nothing). */
export interface PickRecord { type: "move" | "click"; x: number; y: number; hits: string[]; selected: string | null; hovered: string | null }
export interface RenderResult {
  /** PNG data URL of the canvas. */
  png: string;
  /** Raw RGBA8 pixels, base64, top row first. */
  rgba: string;
  info: string;
  /** Pointer records of `input` (filled by the harness driver, not by harnessRender). */
  picks?: PickRecord[];
}
declare global {
  interface Window {
    harnessPicks?: PickRecord[];
    harnessRender?: (req: RenderRequest) => Promise<RenderResult>;
  }
}
