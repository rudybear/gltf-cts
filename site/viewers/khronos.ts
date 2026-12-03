/**
 * Khronos glTF Sample Renderer (the reference implementation, @khronosgroup/gltf-viewer) through
 * GltfView / GltfState / ResourceLoader. Configuration needed to match the shared staging:
 *  - GltfState.userCamera switched to type "orthographic", positioned by hand at +Z looking at the scene centre
 *    (scene extents come from userCamera.resetView).
 *  - IBL on, but fed by a flat white environment (useUniformEnvironment + a 32x16 white .hdr we generate), so the
 *    ambient light is uniform. The renderer still needs a loaded environment object, hence the tiny .hdr.
 *    (same neutral setup as harness/page/sample.ts, which drives the headless render harness)
 *  - Tone map NONE (linear, clamped; the renderer still encodes sRGB), clear colour #808080, no environment background.
 *  - KHR_interactivity: the built-in graphController (GltfState.graphController) runs the graph: initializeGraphs + loadGraph
 *    on load, resumeGraph (Play) / pauseGraph (Stop); renderFrame ticks it (simulateTick) from the Runner's frame loop.
 *    Selection / hover: the renderer picks through a 1x1 id framebuffer: a click sets state.selectionPositions +
 *    triggerSelection, pointer move sets state.hoverPositions (hover is computed when the graph has an onHoverIn / Out
 *    node); both results go to graphController.receiveSelection / receiveHover. Details and gaps: interactivity.ts.
 *  - The renderer's wasm/worker files are served from ./viewers/khronos/libs/ (copied by the site build).
 */
import { GltfState, GltfView } from "@khronosgroup/gltf-viewer";
import { Runner, type PointerAt } from "./interactivity";
import type { LoadOptions, Viewer, ViewerAnimation, ViewerId, ViewerInteractivity } from "./types";
import { BACKGROUND_RGB, blobUrl, flatPngUrl, neutralHdr, orthoHalfExtents, stageSize } from "./staging";

/* The package ships no type declarations. */
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Tight world AABB of all POSITION accessors reachable from the scene (accessor min/max through each node's world matrix). */
function tightBounds(gltf: Any, sceneIndex: number): { min: number[]; max: number[] } | undefined {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const todo: Any[] = (gltf.scenes[sceneIndex].nodes as number[]).map((i) => gltf.nodes[i]);
  while (todo.length) {
    const node = todo.pop();
    for (const c of node.children) todo.push(gltf.nodes[c]);
    if (node.mesh === undefined) continue;
    const m = node.getRenderedWorldTransform() as ArrayLike<number>; // column-major 4x4
    for (const prim of gltf.meshes[node.mesh].primitives) {
      const pos = prim.glAttributes.find((a: Any) => a.attribute === "POSITION");
      const acc = pos && gltf.accessors[pos.accessor];
      if (!acc?.min || !acc?.max) return undefined;
      for (let k = 0; k < 8; k++) {
        const p = [k & 1 ? acc.max[0] : acc.min[0], k & 2 ? acc.max[1] : acc.min[1], k & 4 ? acc.max[2] : acc.min[2]];
        for (let i = 0; i < 3; i++) {
          const v = m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i];
          min[i] = Math.min(min[i], v);
          max[i] = Math.max(max[i], v);
        }
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : undefined;
}

export class KhronosViewer implements Viewer {
  readonly id: ViewerId = "khronos";
  readonly label = "Khronos Sample Renderer";
  readonly version = "1.2.0";
  readonly note = "Khronos glTF-Sample-Renderer (reference implementation), WebGL2";
  private stage!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private view!: Any;
  private state!: Any;
  private loader!: Any;
  private urls: string[] = [];
  private selected: number | null = null;
  onInteractivityChange?: () => void;
  private run?: Runner;
  private bytes?: Uint8Array;
  private kind: "glb" | "gltf" = "glb";

  get interactivity(): ViewerInteractivity | undefined { return this.run; }

  async mount(container: HTMLElement): Promise<void> {
    this.stage = container;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "vcanvas";
    container.append(this.canvas);
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 is required by the Khronos Sample Renderer");
    this.view = new GltfView(gl);
    const libPath = new URL("viewers/khronos/libs/", location.href).href;
    // KHR_draco_mesh_compression: the decoder factory loads the Emscripten module libs/draco_decoder_gltf.js (copied by the site build) and hands it the loader's callbacks.
    const dracoLib = (o: Any) => {
      const script = document.createElement("script");
      script.src = `${libPath}draco_decoder_gltf.js`;
      script.onload = () => (window as unknown as { DracoDecoderModule(o: unknown): void }).DracoDecoderModule(o);
      document.head.appendChild(script);
    };
    this.loader = this.view.createResourceLoader(dracoLib, undefined, libPath);
    this.state = this.view.createState();
    const p = this.state.renderingParameters;
    p.toneMap = GltfState.ToneMaps.NONE;
    p.clearColor = [...BACKGROUND_RGB, 1];
    p.useIBL = true;
    p.useUniformEnvironment = true;
    p.uniformEnvironmentColor = [1, 1, 1];
    p.renderEnvironmentMap = false;
    p.blurEnvironmentMap = false;
    const hdr = blobUrl(neutralHdr(), "image/vnd.radiance");
    const lut = await flatPngUrl();
    this.urls.push(hdr, lut);
    this.state.environment = await this.loader.loadEnvironment(hdr, { lut_sheen_E_file: lut });
    this.state.userCamera.type = "orthographic";
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf", options?: LoadOptions): Promise<void> {
    this.drop();
    this.bytes = bytes;
    this.kind = kind;
    const url = blobUrl(bytes, kind === "glb" ? "model/gltf-binary" : "model/gltf+json");
    try {
      const gltf = await this.loader.loadGltf(url);
      this.state.gltf = gltf;
      this.state.sceneIndex = gltf.scene ?? 0;
      if (this.state.sceneIndex >= gltf.scenes.length) this.state.sceneIndex = 0;
      // every animation enabled, the clock pinned to t = 0 (the panel scrubs it through animation().setTime)
      this.state.animationIndices = (gltf.animations ?? []).map((_: unknown, i: number) => i);
      const ext = gltf.extensions?.KHR_interactivity;
      if (ext) {
        // the graph owns the animations (animation/start): the timer runs from the first Play, frozen by Stop, restarted by Restart
        const timer = this.state.animationTimer;
        timer.clearTimeOverride();
        timer.paused = true;
        timer.reset();
        this.state.animationIndices = [];
      } else this.state.animationTimer.setTimeOverride(0);
      const size = stageSize(this.stage);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(size.w * dpr);
      this.canvas.height = Math.round(size.h * dpr);
      if (gltf.scenes.length > 0) {
        gltf.scenes[this.state.sceneIndex].applyTransformHierarchy(gltf);
        const cam = this.state.userCamera;
        cam.resetView(gltf, this.state.sceneIndex);
        // The renderer's own sceneExtents are deliberately conservative (inflated), which would shrink the cell: use tight bounds.
        const { min, max } = tightBounds(gltf, this.state.sceneIndex) ?? (cam.sceneExtents as { min: ArrayLike<number>; max: ArrayLike<number> });
        const { hw, hh } = orthoHalfExtents(max[0] - min[0], max[1] - min[1], size.w / size.h);
        Object.assign(cam.orthographic, { xmag: hw, ymag: hh, znear: 0.01, zfar: 100 });
        const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
        // Column-major translation: the camera sits 10 units in front of the nearest face, looking down -Z.
        cam.transform = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, cx, cy, max[2] + 10, 1]);
      }
      this.pickCamera();
      await this.draw();
      if (ext) this.setupInteractivity(ext.graph ?? 0, options?.autoplay ?? true);
      this.onInteractivityChange?.();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private setupInteractivity(graph: number, autoplay: boolean): void {
    const gc = this.state.graphController;
    const timer = this.state.animationTimer;
    gc.initializeGraphs(this.state);
    gc.loadGraph(graph);
    if (gc.graphIndex === undefined) throw new Error("Khronos Sample Renderer rejected the KHR_interactivity graph (see the console)");
    // graphController.receiveHover drops a pick that hit nothing, so onHoverOut would never fire when the pointer moves onto the
    // background: report such a miss to the engine's own hover entry point (the same call receiveHover makes for a node).
    this.state.enableHover = true;
    this.state.hoverCallback = (info: { node?: unknown; controller: number }) => { if (!info.node) gc.decorator.hoverOn(undefined, info.controller); };
    /** Canvas pixel position (origin top-left) of a pointer. */
    const px = (p: PointerAt): { x: number; y: number } => ({ x: (p.x * this.canvas.width) / p.width, y: (p.y * this.canvas.height) / p.height });
    this.run = new Runner(
      "Khronos Sample Renderer: selection (click) and hover (pointer move) are resolved by the renderer's picking pass and delivered through graphController.receiveSelection / receiveHover; a hover pick that hits nothing is forwarded to the engine's hoverOn(undefined) here, because the controller itself ignores misses (no onHoverOut otherwise)",
      this.canvas,
      {
        start: () => { timer.start(); gc.resumeGraph(); },
        suspend: () => { gc.pauseGraph(); timer.pause(); },
        resume: () => { timer.unpause(); gc.resumeGraph(); },
        tick: () => this.view.renderFrame(this.state, this.canvas.width, this.canvas.height),
        reload: () => this.reload(),
        select: (p) => { this.state.selectionPositions[0] = px(p); this.state.triggerSelection = true; },
        hover: (p) => {
          this.state.hoverPositions[0] = p ? px(p) : { x: undefined, y: undefined };
          if (!p) gc.decorator.hoverOn(undefined, 0);
        }
      },
      () => this.onInteractivityChange?.()
    );
    if (autoplay) this.run.play();
  }

  /** The graph of the asset being replaced / cleared stops with it. */
  private drop(): void {
    if (!this.run) return;
    this.state.enableHover = false;
    this.state.hoverCallback = undefined;
    this.run.dispose();
    this.run = undefined;
    this.state.graphController.stopGraphEngine();
  }

  private async reload(): Promise<void> {
    if (this.bytes) await this.load(this.bytes, this.kind, { autoplay: true });
  }

  animation(): ViewerAnimation | undefined {
    if (this.run) return undefined;
    const anims: Any[] = this.state.gltf?.animations ?? [];
    if (!anims.length) return undefined;
    const duration = Math.max(0, ...anims.flatMap((a) => (a.channels ?? []).map((c: Any) => this.state.gltf.accessors[a.samplers[c.sampler].input].max?.[0] ?? 0)));
    return {
      duration,
      setTime: (t) => {
        this.state.animationTimer.setTimeOverride(t);
        this.view.renderFrame(this.state, this.canvas.width, this.canvas.height);
      }
    };
  }

  /** The Sample Renderer renders through a camera NODE: the node that instantiates cameras[selected]; undefined = its free user camera. */
  private pickCamera(): void {
    const nodes: Any[] = this.state.gltf?.nodes ?? [];
    const node = this.selected === null ? -1 : nodes.findIndex((n) => n.camera === this.selected);
    this.state.cameraNodeIndex = node >= 0 ? node : undefined;
  }

  async setCamera(index: number | null): Promise<void> {
    this.selected = index;
    if (!this.state.gltf) return;
    const size = stageSize(this.stage);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(size.w * dpr);
    this.canvas.height = Math.round(size.h * dpr);
    this.pickCamera();
    await this.draw();
  }

  private async draw(): Promise<void> {
    // At least two frames so state that depends on the previous frame has settled.
    for (let i = 0; i < 3; i++) {
      this.view.renderFrame(this.state, this.canvas.width, this.canvas.height);
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.view.renderFrame(this.state, this.canvas.width, this.canvas.height);
  }

  clear(): void {
    this.drop();
    this.state.gltf = undefined;
    // Rendering without a glTF would give a black frame: paint the shared background instead.
    const gl = this.canvas.getContext("webgl2")!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(...BACKGROUND_RGB, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.onInteractivityChange?.();
  }

  dispose(): void {
    this.drop();
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.canvas.remove();
  }
}
