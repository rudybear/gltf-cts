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
  load(bytes: Uint8Array, kind: "glb" | "gltf"): Promise<void>;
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
