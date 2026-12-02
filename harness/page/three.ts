/** three.js 0.180.0 renderer page: the site preview (unlit-accurate: ambient PI, no tone mapping, sRGB) with a fixed camera. */
import { createPreview } from "../../site/preview";
import { capture } from "./capture";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const preview = createPreview(canvas);
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");

window.harnessRender = async (req) => {
  await preview.loadBytes(new TextEncoder().encode(req.gltf), "gltf", { width: req.width, height: req.height, ...req.camera, assetCamera: req.assetCamera }, req.time);
  return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "three.js");
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
