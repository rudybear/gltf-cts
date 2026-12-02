/**
 * Khronos glTF Sample Renderer (@khronosgroup/gltf-viewer) page. Neutral setup: uniform white environment (no
 * HDR to load), no punctual lights, no tone mapping, camera = the orthographic camera node the driver injected.
 */
import { GltfState, GltfView } from "@khronosgroup/gltf-viewer";
import { capture } from "./capture";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, preserveDrawingBuffer: true })!;
const view = new GltfView(gl);
const loader = view.createResourceLoader((o: { onModuleLoaded(x: unknown): void }) => o.onModuleLoaded(null));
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
const dbg = gl.getExtension("WEBGL_debug_renderer_info");

window.harnessRender = async (req) => {
  canvas.width = req.width;
  canvas.height = req.height;
  const gltf = await loader.loadGltf(new TextEncoder().encode(req.gltf).buffer, undefined, false);
  state.gltf = gltf;
  state.sceneIndex = gltf.scene ?? 0;
  gltf.scenes[state.sceneIndex].applyTransformHierarchy(gltf);
  state.cameraNodeIndex = gltf.nodes.findIndex((n: { camera?: number }) => n.camera !== undefined);
  for (let i = 0; i < 3; i++) {
    view.renderFrame(state, canvas.width, canvas.height);
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
  view.renderFrame(state, canvas.width, canvas.height);
  return capture(canvas, dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "sample renderer");
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
