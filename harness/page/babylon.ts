/**
 * Babylon.js 9.38.1 page: the site's staging (site/viewers/babylonStage.ts: hemispheric white ambient, no tone
 * mapping, #808080 clear, left-handed with the loader's `__root__` conversion) with the harness's fixed
 * orthographic camera mapped to Babylon space by `babylonCamera` (harness/camera.ts).
 */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { babylonCamera } from "../camera";
import { createBabylonStage, gltfCameraOf, loadIntoScene, unloadContainer, worldBounds } from "../../site/viewers/babylonStage";
import { capture } from "./capture";
import { LIT, normalised } from "./lighting";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const { engine, scene, camera } = createBabylonStage(canvas);
const ambient = scene.getLightByName("ambient") as HemisphericLight;
// "lit" staging: the directional light is created once, intensity 0 (off) in the flat staging. Babylon is left-handed with the
// loader's __root__ conversion, so a glTF direction (x, y, z) is (-x, y, z) in Babylon space (like the camera).
const [lx, ly, lz] = normalised(LIT.direction);
const sun = new DirectionalLight("sun", new Vector3(-lx, ly, lz), scene);
sun.diffuse = Color3.White();
sun.specular = Color3.White();
sun.intensity = 0;
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");

/** Gaussian splats upload and sort asynchronously (worker): keep rendering for about 1 s before the capture. */
async function settleSplats(container: { meshes: { getClassName(): string }[] }): Promise<void> {
  if (!container.meshes.some((m) => m.getClassName() === "GaussianSplattingMesh")) return;
  for (let i = 0; i < 60; i++) {
    scene.render();
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
}

window.harnessRender = async (req) => {
  engine.setHardwareScalingLevel(1);
  engine.setSize(req.width, req.height);
  const lit = req.lighting === "lit";
  ambient.intensity = lit ? LIT.ambient : req.lighting === "asset" ? 0 : 1; // "asset": only the asset's own KHR_lights_punctual lights
  sun.intensity = lit ? LIT.sun * Math.PI : 0; // Babylon's PBR divides a directional light's Lambert term by PI, unlike its ambient
  const container = req.glb
    ? await loadIntoScene(scene, Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb")
    : await loadIntoScene(scene, new TextEncoder().encode(req.gltf), "gltf");
  try {
    if (req.assetCamera !== undefined) {
      // Camera test: render through the camera the glTF loader created for cameras[assetCamera]. Babylon takes the aspect
      // ratio from the render size (the camera's glTF aspectRatio is not used) and maxZ 0 = infinite far plane.
      const gc = gltfCameraOf(container, req.assetCamera);
      if (!gc) throw new Error(`Babylon.js loader created no camera for glTF camera ${req.assetCamera}`);
      scene.activeCamera = gc;
      await settleSplats(container);
      scene.render();
      scene.render();
      const out = capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "Babylon.js");
      scene.activeCamera = camera;
      return out;
    }
    const cam = babylonCamera(req.camera, worldBounds(container).max.z);
    Object.assign(camera, { orthoLeft: cam.orthoLeft, orthoRight: cam.orthoRight, orthoTop: cam.orthoTop, orthoBottom: cam.orthoBottom, minZ: 0.01, maxZ: 1000 });
    camera.position.set(...cam.position);
    camera.setTarget(new Vector3(...cam.target));
    if (req.time !== undefined) {
      // every animation group, paused at `time` (the glTF loader maps seconds to frames at 60 fps; goToFrame clamps to each channel's key range)
      for (const g of container.animationGroups) {
        g.start(false, 1, g.from, g.to);
        g.pause();
        g.goToFrame(req.time * 60);
      }
    }
    await settleSplats(container);
    scene.render();
    scene.render();
    return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "Babylon.js");
  } finally {
    unloadContainer(container);
  }
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
