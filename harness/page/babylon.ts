/**
 * Babylon.js 9.38.1 page: the site's staging (site/viewers/babylonStage.ts: hemispheric white ambient, no tone
 * mapping, #808080 clear, left-handed with the loader's `__root__` conversion) with the harness's fixed
 * orthographic camera mapped to Babylon space by `babylonCamera` (harness/camera.ts).
 */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
// scene picking (flow-graph pointer events: onSelect / onHoverIn / onHoverOut) needs the ray side effects, which tree-shaking drops without an explicit import
import "@babylonjs/core/Culling/ray";
import { envHdr } from "../../src/oracle/env";
import { babylonCamera } from "../camera";
import { createBabylonStage, gltfCameraOf, loadInScene as loadInSceneOf, loadIntoScene, unloadContainer, worldBounds, type Loaded } from "../../site/viewers/babylonStage";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { KHR_materials_variants } from "@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_variants";
import { capture } from "./capture";
import { advance, installClock, stepsOf, uninstallClock } from "./clock";
import { LIT, normalised } from "./lighting";
import { registerSession } from "./session";
import type { RenderRequest } from "./types";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { GetKHRInteractivityImportResults } from "@babylonjs/loaders/glTF/2.0/Extensions/KHR_interactivity";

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
/** "env" staging: the procedural environment as a prefiltered HDR cube texture (src/oracle/env.ts; built once, served from a blob URL). */
const envTextures = new Map<string, BaseTexture>();
const environment = async (kind: "softbox" | "furnace"): Promise<BaseTexture> => {
  const hit = envTextures.get(kind);
  if (hit) return hit;
  const url = URL.createObjectURL(new Blob([envHdr(kind).slice().buffer], { type: "application/octet-stream" }));
  const tex = new HDRCubeTexture(url, scene, 128, false, true, false, true);
  await new Promise<void>((ok, fail) => { tex.onLoadObservable.addOnce(() => ok()); setTimeout(() => fail(new Error("HDR environment did not load")), 20000); });
  envTextures.set(kind, tex);
  return tex;
};

/** Debug hook for experiments (scripts/): the live engine, scene and the loader's KHR_interactivity import results. */
(window as unknown as { __babylon: unknown }).__babylon = { engine, scene, imports: () => GetKHRInteractivityImportResults(scene) };
const info = (): string => (dbg && gl ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "Babylon.js");
const loadInScene = (bytes: Uint8Array, kind: "glb" | "gltf"): Promise<Loaded> => loadInSceneOf(scene, bytes, kind);
const loadContainer = async (bytes: Uint8Array | string, kind: "glb" | "gltf"): Promise<Loaded> => {
  const c = await loadIntoScene(scene, bytes, kind);
  return { meshes: c.meshes, cameras: c.cameras, animationGroups: c.animationGroups, rootNodes: c.rootNodes, dispose: () => unloadContainer(c) };
};

/** The render in flight between begin and end. */
let current: { container: Loaded; req: RenderRequest; clock: boolean; ms: number } | undefined;
const cleanup = (): void => {
  if (!current) return;
  if (current.clock) uninstallClock();
  current.container.dispose();
  current = undefined;
};

registerSession({
  async begin(req) {
    cleanup(); // a previous render that never reached end (the driver failed between the calls)
    engine.setHardwareScalingLevel(1);
    const env = req.lighting === "env" || req.lighting === "furnace";
    scene.environmentTexture = env ? await environment(req.lighting === "furnace" ? "furnace" : "softbox") : null;
    engine.setSize(req.width, req.height);
    const lit = req.lighting === "lit";
    ambient.intensity = env ? 0 : lit ? LIT.ambient : req.lighting === "asset" ? 0 : 1; // "asset": only the asset's own KHR_lights_punctual lights
    sun.intensity = lit ? LIT.sun * Math.PI : 0; // Babylon's PBR divides a directional light's Lambert term by PI, unlike its ambient
    // KHR_interactivity is built into the glTF loader (autoStart: the graph starts when the asset is ready); a fake clock makes ticks deterministic
    if (req.interactivity) installClock();
    let container: Loaded;
    try {
      const load = req.interactivity ? loadInScene : loadContainer;
      if (req.url) container = await loadContainer(req.url, /\.glb$/.test(req.url) ? "glb" : "gltf");
      else container = req.glb ? await load(Uint8Array.from(atob(req.glb), (c) => c.charCodeAt(0)), "glb") : await load(new TextEncoder().encode(req.gltf), "gltf");
    } catch (e) {
      if (req.interactivity) uninstallClock();
      // Babylon.js 9.38.1 bug: GLTFLoader._loadAsync (glTFLoader.pure.js l.386-415) sets scene.blockMaterialDirtyMechanism and restores it without a
      // try/finally, so a load that throws synchronously (loadUriAsync l.2233, e.g. a ".." uri) leaves it true and every LATER asset in this scene stops
      // rebuilding shaders (an animated texture transform keeps the identity-matrix effect). The failed asset is judged on its own; later assets must not
      // inherit its scene state (recorded as an engine finding, not hidden: the failing asset still fails).
      scene.blockMaterialDirtyMechanism = false;
      throw e;
    }
    // Babylon.js 9.38.1 defers work with Tools.SetImmediate (a setTimeout of 1 ms): the loader's per-scene TransmissionHelper classifies the meshes of a NEW asset
    // there and only then hands the opaque render target to a transmissive material (@babylonjs/loaders transmissionHelper.js `_addMesh`). A viewer renders
    // continuously, so a later frame shows the transmission; the harness captures after two frames without ever yielding to the event loop, and every transmissive
    // asset after the first of a page rendered opaque white (gltf-cts audit 2026-12-05: Material_Transmission_02 alone shows the backdrop, after another asset not).
    // Let the deferred queue drain before the first frame.
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    current = { container, req, clock: !!req.interactivity, ms: req.interactivity ? stepsOf(req.interactivity).ms : 0 };
    try {
      if (req.variant !== undefined) {
        // KHR_materials_variants: the loader extension keeps the mappings on the glTF root node ("__root__"); select by name
        const root = container.rootNodes[0] as TransformNode;
        // GetAvailableVariants only lists variants that some mapping names; the index refers to the ROOT list, so read that from the JSON
        const rootNames: { name?: string }[] = req.gltf ? JSON.parse(req.gltf).extensions?.KHR_materials_variants?.variants ?? [] : [];
        const name = typeof req.variant === "number" ? rootNames[req.variant]?.name : req.variant;
        if (name === undefined) throw new Error(`no variant ${req.variant} in the asset's root variants list`);
        // a primitive-less asset (mappings ignored / absent) has nothing to select: the loader throws, the viewer then shows the default materials
        try { KHR_materials_variants.SelectVariant(root, name); } catch { /* nothing to select */ }
        await scene.whenReadyAsync();
      }
      if (req.assetCamera === undefined) {
        const cam = babylonCamera(req.camera, worldBounds(container).max.z);
        Object.assign(camera, { orthoLeft: cam.orthoLeft, orthoRight: cam.orthoRight, orthoTop: cam.orthoTop, orthoBottom: cam.orthoBottom, minZ: 0.01, maxZ: 1000 });
        camera.position.set(...cam.position);
        camera.setTarget(new Vector3(...cam.target));
      }
      if (req.time !== undefined) {
        // every animation group, paused at `time` (the glTF loader maps seconds to frames at 60 fps; goToFrame clamps to each channel's key range).
        // Also for camera tests (assetCamera): an animated camera node (camera.animated) must be sampled at `time` like any other node.
        for (const g of container.animationGroups) {
          g.start(false, 1, g.from, g.to);
          g.pause();
          g.goToFrame(req.time * 60);
        }
      }
    } catch (e) {
      cleanup();
      throw e;
    }
    return req.interactivity ? stepsOf(req.interactivity) : { n: 0, ms: 0 };
  },
  async step(n) {
    if (!current) throw new Error("harnessStep before harnessBegin");
    for (let i = 0; i < n; i++) {
      advance(current.ms);
      // the flow graph's tick reads engine.getDeltaTime(), which beginFrame measures from performance.now (the fake clock)
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    }
  },
  async end() {
    if (!current) throw new Error("harnessEnd before harnessBegin");
    const { container, req } = current;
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
        const out = capture(canvas, info());
        scene.activeCamera = camera;
        return out;
      }
      await settleSplats(container);
      scene.render();
      scene.render();
      return capture(canvas, info());
    } finally {
      cleanup();
    }
  }
});
