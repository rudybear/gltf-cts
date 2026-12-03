/** three.js 0.180.0 renderer page: the site preview (unlit-accurate: ambient PI, no tone mapping, sRGB) with a fixed camera. */
import { registerInteractivity, ThreeInteractivityHost } from "@gltfi/three-adapter";
import type { Material, Mesh, Object3D } from "three";
import { createPreview } from "../../site/preview";
import { capture } from "./capture";
import { LIT } from "./lighting";
import type { RenderRequest } from "./types";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
/** The interactivity request of the render in flight (three.js has no KHR_interactivity: @gltfi/three-adapter runs the graph). */
let pending: RenderRequest["interactivity"];
/** The variant of the render in flight (KHR_materials_variants). GLTFLoader r180 has no variants support, so afterLoad applies it the way the community plugin (three-gltf-extensions) does. */
let variantRequest: RenderRequest["variant"];
let host: ThreeInteractivityHost | undefined;
/** Harness-side reference selection: for every mesh primitive whose mappings contain the variant, swap in that mapping's material (three-gltf-extensions' GLTFMaterialsVariantsExtension.selectVariant). */
async function selectVariant(gltf: { parser: any }, root: Object3D, variant: number | string): Promise<void> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const json = gltf.parser.json;
  const names: { name?: string }[] = json.extensions?.KHR_materials_variants?.variants ?? [];
  const index = typeof variant === "number" ? variant : names.findIndex((v) => v.name === variant);
  const jobs: Promise<void>[] = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    const assoc = mesh.isMesh ? (gltf.parser.associations.get(mesh) as { meshes?: number; primitives?: number } | undefined) : undefined;
    if (!assoc || assoc.meshes === undefined || assoc.primitives === undefined) return;
    const mappings: { material: number; variants: number[] }[] = json.meshes[assoc.meshes].primitives[assoc.primitives].extensions?.KHR_materials_variants?.mappings ?? [];
    const hit = mappings.find((m) => m.variants.includes(index));
    if (hit) jobs.push(gltf.parser.getDependency("material", hit.material).then((m: Material) => { mesh.material = m; }));
  });
  await Promise.all(jobs);
}
const preview = createPreview(canvas, {
  configureLoader: (loader) => registerInteractivity(loader),
  beforeUnload: () => { host = undefined; },
  async afterLoad(gltf, root, redraw) {
    // GLTFLoader r180 has no KHR_materials_variants support. The harness must not emulate it: variant-selection cells
    // are an expected failure for three.js (expected-failures.json), so the report reflects what three.js really does.
    void variantRequest; void selectVariant;
    if (!pending || !(gltf.parser.json as { extensions?: Record<string, unknown> }).extensions?.KHR_interactivity) return;
    host = new ThreeInteractivityHost({ gltf: gltf.parser.json, parser: gltf.parser, scene: root });
    host.start();
    // deterministic time: fixed steps of 1 / tickHz up to the duration (no wall clock involved)
    const dt = 1 / (pending.tickHz ?? 60);
    for (let t = 0; t < pending.duration; t += dt) host.tick(dt);
    redraw();
  }
});
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");

// Pointer proof of concept: record what a picking viewer finds under the pointer (see RenderRequest.input).
window.harnessPicks = [];
const record = (type: "move" | "click") => (e: MouseEvent) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) * canvas.width) / r.width, y = ((e.clientY - r.top) * canvas.height) / r.height;
  const hits = preview.pickAt(x, y);
  window.harnessPicks!.push({ type, x: Math.round(x), y: Math.round(y), hits: hits.map((h) => h.node), selected: hits.find((h) => h.selectable)?.node ?? null, hovered: hits.find((h) => h.hoverable)?.node ?? null });
};
canvas.addEventListener("pointermove", record("move"));
canvas.addEventListener("click", record("click"));

window.harnessRender = async (req) => {
  pending = req.interactivity;
  variantRequest = req.variant;
  window.harnessPicks = [];
  const fixed = { width: req.width, height: req.height, ...req.camera, assetCamera: req.assetCamera, ...(req.lighting === "lit" ? { lit: LIT } : {}), ...(req.lighting === "asset" ? { assetLightsOnly: true } : {}), ...(req.lighting === "env" || req.lighting === "furnace" ? { env: req.lighting === "env" ? ("softbox" as const) : ("furnace" as const) } : {}) };
  if (req.glb) await preview.loadBytes(Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb", fixed, req.time);
  else await preview.loadBytes(new TextEncoder().encode(req.gltf), "gltf", fixed, req.time);
  return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "three.js");
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
