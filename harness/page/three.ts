/** three.js 0.180.0 renderer page: the site preview (unlit-accurate: ambient PI, no tone mapping, sRGB) with a fixed camera. */
import { createPreview } from "../../site/preview";
import { capture } from "./capture";
import { LIT } from "./lighting";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const preview = createPreview(canvas);
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");

window.harnessRender = async (req) => {
  const fixed = { width: req.width, height: req.height, ...req.camera, assetCamera: req.assetCamera, ...(req.lighting === "lit" ? { lit: LIT } : {}), ...(req.lighting === "env" || req.lighting === "furnace" ? { env: req.lighting === "env" ? ("softbox" as const) : ("furnace" as const) } : {}) };
  if (req.glb) await preview.loadBytes(Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb", fixed, req.time);
  else await preview.loadBytes(new TextEncoder().encode(req.gltf), "gltf", fixed, req.time);
  return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "three.js");
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
