/** three.js 0.180.0 renderer page: the site preview (unlit-accurate: ambient PI, no tone mapping, sRGB) with a fixed camera. */
import { Picker, registerInteractivity, ThreeInteractivityHost } from "@gltfi/three-adapter";
import { Raycaster, Vector2, type Camera, type Object3D } from "three";
import { createPreview } from "../../site/preview";
import { capture } from "./capture";
import { LIT } from "./lighting";
import { registerSession } from "./session";
import { stepsOf } from "../steps";
import type { RenderRequest } from "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
/** The interactivity request of the render in flight (three.js has no KHR_interactivity: @gltfi/three-adapter runs the graph). */
let pending: RenderRequest["interactivity"];
/** The variant of the render in flight (KHR_materials_variants). GLTFLoader r180 has no variants support, so afterLoad applies it the way the community plugin (three-gltf-extensions) does. */
let variantRequest: RenderRequest["variant"];
let host: ThreeInteractivityHost | undefined;
let picker: Picker | undefined;
let sceneRoot: Object3D | undefined;
let viewCamera: Camera | undefined;
let redrawNow: (() => void) | undefined;
let listening = false;

/**
 * Pointer forwarding (the adapter's Picker, README: "Use Picker / RaycasterPickStrategy to forward pointer hover/select"): the canvas pixel under the
 * pointer becomes a ray through the fixed orthographic camera; `pointermove` hovers the first hoverable hit (a miss reports hover-out), `pointerdown`
 * (primary button) selects the first selectable hit. The selection ray origin is the ray origin of the camera ray; the controller index is the
 * runtime's single-controller 0. Node matrices are refreshed first because the graph moves nodes without a frame being drawn in between.
 */
function pick(e: PointerEvent, kind: "hover" | "select"): void {
  if (!picker || !sceneRoot || !viewCamera) return;
  const r = canvas.getBoundingClientRect();
  const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  sceneRoot.updateMatrixWorld(true);
  viewCamera.updateMatrixWorld(true);
  const ray = new Raycaster();
  ray.setFromCamera(ndc, viewCamera);
  if (kind === "hover") picker.pickAndHover(ray, sceneRoot);
  else picker.pickAndSelect(ray, sceneRoot, ray.ray.origin.toArray());
  redrawNow?.();
}
function listen(): void {
  if (listening) return;
  listening = true;
  canvas.addEventListener("pointermove", (e) => pick(e, "hover"));
  canvas.addEventListener("pointerdown", (e) => e.button === 0 && pick(e, "select"));
}

const preview = createPreview(canvas, {
  configureLoader: (loader) => registerInteractivity(loader),
  beforeUnload: () => { host = undefined; picker = undefined; sceneRoot = undefined; viewCamera = undefined; redrawNow = undefined; },
  async afterLoad(gltf, root, redraw, camera) {
    // GLTFLoader r180 has no KHR_materials_variants support. The harness must not emulate it: variant-selection cells
    // are an expected failure for three.js (expected-failures.json), so the report reflects what three.js really does.
    void variantRequest;
    if (!pending || !(gltf.parser.json as { extensions?: Record<string, unknown> }).extensions?.KHR_interactivity) return;
    host = new ThreeInteractivityHost({ gltf: gltf.parser.json, parser: gltf.parser, scene: root });
    host.start();
    picker = new Picker(host.getTables(), host, undefined, () => host!.nestedPickOwners());
    sceneRoot = root;
    viewCamera = camera;
    redrawNow = redraw;
    listen();
  }
});
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
let dt = 1 / 60;

// Pointer proof of concept: record what a picking viewer finds under the pointer (see RenderRequest.input without `interactivity`).
window.harnessPicks = [];
const record = (type: "move" | "click") => (e: MouseEvent) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) * canvas.width) / r.width, y = ((e.clientY - r.top) * canvas.height) / r.height;
  const hits = preview.pickAt(x, y);
  window.harnessPicks!.push({ type, x: Math.round(x), y: Math.round(y), hits: hits.map((h) => h.node), selected: hits.find((h) => h.selectable)?.node ?? null, hovered: hits.find((h) => h.hoverable)?.node ?? null });
};
canvas.addEventListener("pointermove", record("move"));
canvas.addEventListener("click", record("click"));

registerSession({
  async begin(req) {
    pending = req.interactivity;
    variantRequest = req.variant;
    window.harnessPicks = [];
    dt = 1 / (pending?.tickHz ?? 60);
    const fixed = { width: req.width, height: req.height, ...req.camera, assetCamera: req.assetCamera, ...(req.lighting === "lit" ? { lit: LIT } : {}), ...(req.lighting === "asset" ? { assetLightsOnly: true } : {}), ...(req.lighting === "env" || req.lighting === "furnace" ? { env: req.lighting === "env" ? ("softbox" as const) : ("furnace" as const) } : {}) };
    if (req.url) {
      const r = await fetch(req.url);
      if (!r.ok) throw new Error(`${req.url}: HTTP ${r.status}`);
      await preview.loadBytes(new Uint8Array(await r.arrayBuffer()), /\.glb$/.test(req.url) ? "glb" : "gltf", fixed, req.time, req.url.slice(0, req.url.lastIndexOf("/") + 1));
    } else if (req.glb) await preview.loadBytes(Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb", fixed, req.time);
    else await preview.loadBytes(new TextEncoder().encode(req.gltf), "gltf", fixed, req.time);
    return pending ? { ...stepsOf(pending) } : { n: 0, ms: 0 };
  },
  // deterministic time: fixed steps of 1 / tickHz (no wall clock involved); three.js needs no fake clock, the adapter's tick takes the step
  async step(n) {
    for (let i = 0; i < n; i++) host?.tick(dt);
  },
  async end() {
    redrawNow?.();
    return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "three.js");
  }
});
