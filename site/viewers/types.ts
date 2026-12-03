/**
 * Viewer abstraction: every engine shows the same glTF with the same staging, so differences between the
 * panels come from the engine's glTF implementation, not from how we set the scene up.
 */
/** Animations of the loaded model, all of them playing on one shared clock: the panel calls `setTime` and the viewer redraws. */
export interface ViewerAnimation {
  /** Longest animation, seconds. */
  duration: number;
  /** Jump to an absolute time (held at each channel's first / last key outside its range) and draw. */
  setTime(t: number): void | Promise<void>;
}

/**
 * KHR_interactivity run control of one viewer (the panel's Play / Stop / Restart buttons drive it). State machine:
 *   load (graph not started)   -> "stopped", time 0  (the asset in its start state: every cell shows the red X)
 *   load + autoplay            -> "running", time 0   (the default; the graph starts and ticks in real time)
 *   stopped  --play()-->  running   (first Play starts the graph, later ones resume it where it stopped)
 *   running  --stop()-->  stopped   (graph, delays and animations are frozen; the scene keeps its current state)
 *   any      --restart()-> running, time 0  (the model is reloaded, so the scene is back in its start state, red X again,
 *                                            then a fresh graph runs: onStart fires again)
 * `time` counts graph seconds, only while running.
 */
export type InteractivityState = "running" | "stopped";
export interface ViewerInteractivity {
  readonly state: InteractivityState;
  readonly time: number;
  play(): void;
  stop(): void;
  restart(): Promise<void>;
  /** What real pointer input does in this engine (tooltip text): selection and hover support, or why not. */
  readonly input: string;
  /** The engine threw while running the graph (the run stopped); shown instead of the state. */
  readonly error?: string;
  /** Replay a test's scripted pointer input (the same events the CI harness sends) on the graph clock. */
  script?(s: InputScript): void;
}

/**
 * Scripted pointer input of a test, in world coordinates of the front view: the harness gives pixel positions of its own
 * orthographic render, the page converts them to world XY, and each viewer maps them onto its stage (fitted to `bounds`).
 */
export interface InputScript {
  events: { t: number; kind: "move" | "down" | "up" | "click"; wx: number; wy: number }[];
  /** XY centre and size of the scene bounds the stage camera is fitted to. */
  bounds: { cx: number; cy: number; sx: number; sy: number };
}

export interface LoadOptions {
  /** KHR_interactivity assets: start the graph right after loading (default true). */
  autoplay?: boolean;
}

export interface Viewer {
  readonly id: ViewerId;
  /** Human-readable engine name, e.g. "three.js". */
  readonly label: string;
  /** Exact version of the engine package this build bundles. */
  readonly version: string;
  /** One line on what this viewer is (shown as a tooltip). */
  readonly note: string;
  /** Create the engine inside `container` (a positioned, square, empty element). */
  mount(container: HTMLElement): Promise<void>;
  /** Load a GLB or a self-contained .gltf (embedded buffers/images) and render one frame. Rejects if the engine cannot load it. */
  load(bytes: Uint8Array, kind: "glb" | "gltf", options?: LoadOptions): Promise<void>;
  /** Set while the loaded asset has extensions.KHR_interactivity and this engine can run it. */
  readonly interactivity?: ViewerInteractivity;
  /** The panel sets this: called whenever `interactivity` or its `state` changes. */
  onInteractivityChange?: () => void;
  /** Set when this engine cannot run KHR_interactivity at all: the reason (tooltip of the disabled controls). */
  readonly interactivityUnsupported?: string;
  /** The loaded model's animations (undefined when it has none or the engine cannot scrub them). */
  animation?(): ViewerAnimation | undefined;
  /** Remove the current model and show only the background. */
  clear(): void;
  /**
   * Render through glTF camera `index` (`cameras[index]` of the loaded asset; null = the viewer's own free camera) and redraw.
   * The effective aspect ratio is the camera's `aspectRatio` or, when absent, the stage's. Absent when the engine cannot
   * render through a glTF camera (model-viewer).
   */
  setCamera?(index: number | null): Promise<void> | void;
  dispose(): void;
}

export type ViewerId = "three" | "babylon" | "khronos" | "modelviewer";

export interface ViewerInfo { id: ViewerId; label: string; short: string }

export const VIEWERS: readonly ViewerInfo[] = [
  { id: "three", label: "three.js", short: "three" },
  { id: "babylon", label: "Babylon.js", short: "babylon" },
  { id: "khronos", label: "Khronos Sample Renderer", short: "khronos" },
  { id: "modelviewer", label: "model-viewer", short: "modelviewer" }
];

/** Each engine is a dynamic import so a page only downloads the engines that are selected. */
export async function createViewer(id: ViewerId): Promise<Viewer> {
  switch (id) {
    case "three": return new (await import("./three")).ThreeViewer();
    case "babylon": return new (await import("./babylon")).BabylonViewer();
    case "khronos": return new (await import("./khronos")).KhronosViewer();
    case "modelviewer": return new (await import("./modelviewer")).ModelViewerViewer();
  }
}
