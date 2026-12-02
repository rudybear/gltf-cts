/**
 * Babylon.js 9.38.1 page: the site's staging (site/viewers/babylonStage.ts: hemispheric white ambient, no tone
 * mapping, #808080 clear, left-handed with the loader's `__root__` conversion) with the harness's fixed
 * orthographic camera mapped to Babylon space by `babylonCamera` (harness/camera.ts).
 */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { babylonCamera } from "../camera";
import { createBabylonStage, gltfCameraOf, loadIntoScene, unloadContainer, worldBounds } from "../../site/viewers/babylonStage";
import { capture } from "./capture";
import "./types";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const { engine, scene, camera } = createBabylonStage(canvas);
const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
const dbg = gl?.getExtension("WEBGL_debug_renderer_info");

window.harnessRender = async (req) => {
  engine.setHardwareScalingLevel(1);
  engine.setSize(req.width, req.height);
  const container = await loadIntoScene(scene, new TextEncoder().encode(req.gltf), "gltf");
  try {
    if (req.assetCamera !== undefined) {
      // Camera test: render through the camera the glTF loader created for cameras[assetCamera]. Babylon takes the aspect
      // ratio from the render size (the camera's glTF aspectRatio is not used) and maxZ 0 = infinite far plane.
      const gc = gltfCameraOf(container, req.assetCamera);
      if (!gc) throw new Error(`Babylon.js loader created no camera for glTF camera ${req.assetCamera}`);
      scene.activeCamera = gc;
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
    scene.render();
    scene.render();
    return capture(canvas, dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "Babylon.js");
  } finally {
    unloadContainer(container);
  }
};
(window as unknown as { harnessReady: boolean }).harnessReady = true;
