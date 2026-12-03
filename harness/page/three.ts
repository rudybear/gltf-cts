/** three.js 0.180.0 renderer page: the site preview (unlit-accurate: ambient PI, no tone mapping, sRGB) with a fixed camera. */
import { createPreview } from "../../site/preview";
import { capture } from "./capture";
import { LIT } from "./lighting";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const preview = createPreview(canvas);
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
  window.harnessPicks = [];
  const fixed = { width: req.width, height: req.height, ...req.camera, assetCamera: req.assetCamera, ...(req.lighting === "lit" ? { lit: LIT } : {}), ...(req.lighting === "asset" ? { assetLightsOnly: true } : {}), ...(req.lighting === "env" || req.lighting === "furnace" ? { env: req.lighting === "env" ? ("softbox" as const) : ("furnace" as const) } : {}) };
  if (req.glb) await preview.loadBytes(Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb", fixed, req.time);
  else await preview.loadBytes(new TextEncoder().encode(req.gltf), "gltf", fixed, req.time);
  return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "three.js");
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
