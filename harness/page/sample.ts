/**
 * Khronos glTF Sample Renderer (@khronosgroup/gltf-viewer) page. Neutral setup: uniform white environment (no
 * HDR to load), no punctual lights, no tone mapping, camera = the orthographic camera node the driver injected.
 */
import { GltfState, GltfView } from "@khronosgroup/gltf-viewer";
import { envHdr } from "../../src/oracle/env";
import { capture } from "./capture";
import { advance, installClock, stepsOf, uninstallClock } from "./clock";
import { LIT, normalised } from "./lighting";
import { registerSession } from "./session";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true })!;
const view = new GltfView(gl);
// KHR_draco_mesh_compression: the Sample Renderer takes the Draco decoder as a factory (the Emscripten module of libs/draco_decoder_gltf.js, served at /libs/ by harness/server.ts);
// the factory is called while the resource loader is created and the script loads asynchronously (loadGltf awaits the decoder's readiness).
// KHR_meshopt_compression needs no wiring: the renderer bundles its own meshopt decoder.
const dracoLib = (o: { onModuleLoaded(x: unknown): void }) => {
  const script = document.createElement("script");
  script.src = new URL("libs/draco_decoder_gltf.js", document.baseURI).href;
  script.onload = () => (window as unknown as { DracoDecoderModule(o: unknown): void }).DracoDecoderModule(o);
  document.head.appendChild(script);
};
const loader = view.createResourceLoader(dracoLib);
const state = view.createState();
const rp = state.renderingParameters;
rp.toneMap = GltfState.ToneMaps.NONE;
rp.useIBL = true;
rp.useUniformEnvironment = true;
rp.uniformEnvironmentColor = [1, 1, 1];
rp.iblIntensity = 1;
rp.usePunctual = false;
rp.renderEnvironmentMap = false;
rp.clearColor = [0.5, 0.5, 0.5, 1];
rp.exposure = 1;

/** A flat white 32x16 Radiance HDR (RGBE 128,128,128,129 = 1.0): the "neutral environment" (IBL = albedo-exact matte shading). */
function whiteHdr(): ArrayBuffer {
  const head = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 16 +X 32\n");
  const out = new Uint8Array(head.length + 32 * 16 * 4);
  out.set(head);
  for (let i = head.length; i < out.length; i += 4) out.set([128, 128, 128, 129], i);
  return out.buffer;
}
function whitePngDataUrl(level = 255): string {
  const c = document.createElement("canvas");
  c.width = c.height = 8;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = `rgb(${level},${level},${level})`;
  ctx.fillRect(0, 0, 8, 8);
  return c.toDataURL("image/png");
}
// Environment prefiltering (cubemap GGX/Lambertian/Charlie mips + BRDF LUTs) is the Sample Renderer's whole cold-start cost.
// At the package defaults (256² cube, 1024/2048 samples, 1024² LUTs) it took ~200 s per environment under SwiftShader on a
// 2-core CI runner, and over the 240 s first-render limit on slower ones. Both environments are smooth (uniform white, and
// a soft procedural gradient), so lower settings change nothing visible (patches/@khronosgroup__gltf-viewer@1.2.0.patch).
(globalThis as { __gltfCtsIblSampler?: object }).__gltfCtsIblSampler = { textureSize: 128, ggxSampleCount: 256, lambertianSampleCount: 512, sheenSamplCount: 32, lutResolution: 256 };
const timed = <T>(label: string, p: Promise<T>): Promise<T> => { const t0 = performance.now(); return p.then((v) => { console.info(`${label}: ${Math.round(performance.now() - t0)} ms`); return v; }); };
const lut = whitePngDataUrl();
const whiteEnv = timed("white environment", loader.loadEnvironment(whiteHdr(), { lut_sheen_E_file: lut }));
/** "env" staging: the procedural environment of src/oracle/env.ts (a flat .hdr), the only light. */
// The package does not ship the Charlie-sheen directional albedo LUT (lut_sheen_E.png). A flat 0.2 stands in for it (typical E of a
// rough sheen lobe); the flat white one above would make the sheen albedo scaling (1 - max3(sheenColor) * E) black out the base layer.
// Loaded on first use: only "env" staging tests need it, and every fresh page would otherwise pay for it at start-up.
let gradientEnv: ReturnType<typeof loader.loadEnvironment> | undefined;
const gradient = () => (gradientEnv ??= timed("gradient environment", loader.loadEnvironment(envHdr().slice().buffer, { lut_sheen_E_file: whitePngDataUrl(51) })));
/** True when the active graph declares a flow/setDelay node (the only op the Sample Renderer runs on a wall-clock timer). */
function usesSetDelay(ext: unknown): boolean {
  const e = ext as { graph?: number; graphs?: { declarations?: { op?: string }[] }[] } | undefined;
  const g = e?.graphs?.[e.graph ?? 0];
  return !!g?.declarations?.some((d) => d.op === "flow/setDelay");
}
const dbg = gl.getExtension("WEBGL_debug_renderer_info");

/**
 * "lit" staging: the Sample Renderer takes punctual lights from the asset (KHR_lights_punctual), so a directional light
 * node is injected (a root node rotated so that the light's -Z axis points along LIT.direction). Intensity is in lux:
 * the renderer divides Lambert by PI, so LIT.sun * PI gives the same "albedo-exact" unit as the other engines.
 */
function withSun(json: Record<string, any>): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [dx, dy, dz] = normalised(LIT.direction);
  // quaternion rotating (0,0,-1) onto d: axis = (0,0,-1) x d = (dy, -dx, 0), angle = acos(-dz)
  const angle = Math.acos(-dz);
  const ax = [dy, -dx, 0];
  const l = Math.hypot(ax[0], ax[1]) || 1;
  const s = Math.sin(angle / 2);
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), "KHR_lights_punctual"])];
  (json.extensions ??= {}).KHR_lights_punctual = { lights: [{ type: "directional", color: [1, 1, 1], intensity: LIT.sun * Math.PI }] };
  json.nodes ??= [];
  const node = json.nodes.push({ name: "harness-sun", rotation: [(ax[0] / l) * s, (ax[1] / l) * s, 0, Math.cos(angle / 2)], extensions: { KHR_lights_punctual: { light: 0 } } }) - 1;
  const scene = json.scenes[json.scene ?? 0];
  (scene.nodes ??= []).push(node);
  return json;
}

/** The interactivity render in flight between begin and end. */
let running: { ms: number; pace: boolean } | undefined;
let sceneState: { ticking: boolean } = { ticking: false };

const stopGraph = (): void => {
  if (!sceneState.ticking) return;
  sceneState.ticking = false;
  state.graphController.stopGraphEngine();
  uninstallClock();
};

/**
 * Pointer forwarding (README "GraphController": the renderer picks with an id pass at `state.selectionPositions[0]` / `hoverPositions[0]` in CANVAS
 * PIXELS, y down, when `triggerSelection` is set / the graph has hover nodes, and reports the hit node to the graph controller). The viewer needs
 * no DOM listeners: the pages only record where the pointer is and let the next frame step pick. `pointermove` sets the hover position, `pointerdown`
 * (primary button) sets the selection position (same pixel) and triggers one selection. Picking happens in the frame step that follows the event.
 */
canvas.addEventListener("pointermove", (e) => {
  const r = canvas.getBoundingClientRect();
  state.hoverPositions[0] = { x: e.clientX - r.left, y: e.clientY - r.top };
});
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  const p = { x: e.clientX - r.left, y: e.clientY - r.top };
  state.hoverPositions[0] = p;
  state.selectionPositions[0] = p;
  state.triggerSelection = true;
});

registerSession({
  async begin(req) {
    stopGraph(); // a previous render that never reached end
    state.hoverPositions[0] = { x: undefined, y: undefined } as never;
    state.selectionPositions[0] = { x: undefined, y: undefined } as never;
    state.triggerSelection = false;
    const env = req.lighting === "env"; // "furnace" is what the flat staging already is here: a uniform white environment
    state.environment = env ? await gradient() : await whiteEnv;
    rp.useUniformEnvironment = !env;
    canvas.width = req.width;
    canvas.height = req.height;
    const lit = req.lighting === "lit";
    const assetOnly = req.lighting === "asset"; // no harness light: punctual lights of the asset only, no environment light
    rp.usePunctual = lit || assetOnly;
    rp.iblIntensity = lit ? LIT.ambient : assetOnly ? 0 : 1;
    let source: string | Uint8Array = req.gltf;
    if (lit && !req.glb) source = JSON.stringify(withSun(JSON.parse(req.gltf)));
    const file = req.glb
      ? new File([Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0))], "asset.glb", { type: "model/gltf-binary" })
      : new File([source], "asset.gltf", { type: "model/gltf+json" });
    // external-file assets: the renderer fetches the main file by URL and resolves relative uris against it (its own FileResolver)
    const gltf = await loader.loadGltf(req.url ?? [file.name, file], undefined, false);
    if (!gltf?.scenes?.[gltf.scene ?? 0]) throw new Error("sample renderer loaded no scene: " + JSON.stringify(Object.keys(gltf ?? {})) + " scene=" + gltf?.scene + " scenes=" + gltf?.scenes?.length);
    state.gltf = gltf;
    // KHR_materials_variants: the renderer picks mapped materials by variant NAME (`state.variant`, "default" = none)
    {
      const vs: { name?: string }[] = (gltf as { extensions?: { KHR_materials_variants?: { variants?: { name?: string }[] } } }).extensions?.KHR_materials_variants?.variants ?? [];
      state.variant = req.variant === undefined ? "default" : typeof req.variant === "number" ? vs[req.variant]?.name ?? "default" : req.variant;
    }
    state.sceneIndex = gltf.scene ?? 0;
    gltf.scenes[state.sceneIndex].applyTransformHierarchy(gltf);
    // every animation enabled, the clock pinned to `time`; without a time the asset is drawn in its static pose
    state.animationIndices = req.time !== undefined ? (gltf.animations ?? []).map((_: unknown, i: number) => i) : [];
    if (req.time !== undefined) state.animationTimer.setTimeOverride(req.time);
    else state.animationTimer.clearTimeOverride();
    // camera tests: the node that instantiates cameras[assetCamera]; the others: the injected orthographic harness camera node
    state.cameraNodeIndex =
      req.assetCamera !== undefined
        ? gltf.nodes.findIndex((n: { camera?: number }) => n.camera === req.assetCamera)
        : gltf.nodes.findIndex((n: { name?: string }) => n.name === "harness-camera");
    if (req.assetCamera !== undefined && state.cameraNodeIndex < 0) throw new Error(`no node instantiates glTF camera ${req.assetCamera}`);
    const ext = (gltf as { extensions?: { KHR_interactivity?: { graph?: number } } }).extensions?.KHR_interactivity;
    sceneState = { ticking: !!req.interactivity && !!ext };
    if (!sceneState.ticking) return { n: 0, ms: 0 };
    // KHR_interactivity is built in: start graph `graph` and tick it with the fake clock (the engine reads performance.now)
    installClock();
    (rp as unknown as { enabledExtensions?: Record<string, boolean> }).enabledExtensions ??= {};
    ((rp as unknown as { enabledExtensions: Record<string, boolean> }).enabledExtensions).KHR_interactivity = true;
    const gc = state.graphController;
    gc.initializeGraphs(state);
    gc.loadGraph(ext!.graph ?? 0);
    gc.playing = true; // the page drives ticks itself through renderFrame -> simulateTick (no wall-clock timer)
    // the host application owns the animation timer (GltfState.animationTimer is created paused and the Sample Viewer app calls start() after loading): without it elapsedSec() stays
    // 0 and an animation that the graph starts (animation/start) never advances. The fake clock is installed, so the timer runs on graph time.
    state.animationTimer.start();
    const plan = stepsOf(req.interactivity!);
    // flow/setDelay of the Sample Renderer is a wall-clock setTimeout (not tied to ticks): pace long assets in real time so delays fire;
    // real-time pacing costs ~duration of wall time per render, so only graphs that actually use flow/setDelay pay it
    running = { ms: plan.ms, pace: req.interactivity!.duration > 0.3 && usesSetDelay(ext) };
    return plan;
  },
  async step(n) {
    if (!sceneState.ticking || !running) return;
    for (let i = 0; i < n; i++) {
      advance(running.ms);
      view.renderFrame(state, canvas.width, canvas.height);
      if (running.pace) await new Promise<void>((r) => setTimeout(r, running!.ms));
    }
  },
  async end() {
    // Gaussian splats are depth-sorted by an asynchronous worker: give it time (about 1 s of frames) before the capture
    const frames = ((state.gltf as { extensionsUsed?: string[] } | undefined)?.extensionsUsed ?? []).includes("KHR_gaussian_splatting") ? 60 : 3;
    for (let i = 0; i < frames; i++) {
      view.renderFrame(state, canvas.width, canvas.height);
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    }
    view.renderFrame(state, canvas.width, canvas.height);
    const out = capture(canvas, dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "sample renderer");
    stopGraph();
    running = undefined;
    return out;
  }
});
