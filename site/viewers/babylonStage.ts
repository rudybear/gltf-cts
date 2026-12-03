/**
 * Babylon.js staging shared by the site viewer (site/viewers/babylon.ts) and the render harness
 * (harness/page/babylon.ts): engine + scene + neutral light, glTF loading from memory, world bounds, disposal.
 *
 * Staging choices (see babylon.ts for the handedness story):
 *  - HemisphericLight, white sky and ground colour, intensity 1, no specular: uniform ambient, so a matte cell shows
 *    its albedo (Babylon does not divide Lambert by PI). No environment texture, so metals are darker than in
 *    engines with an IBL; the PBR comparePair markers compare cells of the same material class and still work.
 *  - Tone mapping and colour curves stay off (Babylon's default: `imageProcessingConfiguration.toneMappingEnabled`
 *    is false, exposure 1, contrast 1). The PBR/standard shaders still convert linear to sRGB on output.
 *  - Clear colour #808080 written as sRGB (the clear colour is not tone/gamma processed).
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import "@babylonjs/loaders/glTF/2.0";
import { BACKGROUND_RGB } from "./staging";

export interface BabylonStage {
  engine: Engine;
  scene: Scene;
  camera: FreeCamera;
}

export function createBabylonStage(canvas: HTMLCanvasElement): BabylonStage {
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true }, false);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(...BACKGROUND_RGB, 1);
  const light = new HemisphericLight("ambient", new Vector3(0, 1, 0), scene);
  light.diffuse = Color3.White();
  light.groundColor = Color3.White();
  light.specular = Color3.Black();
  light.intensity = 1;
  const camera = new FreeCamera("front", new Vector3(0, 0, -10), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  return { engine, scene, camera };
}

let loadCounter = 0;

/** Load a GLB (bytes) or a text .gltf (bytes, wrapped in a File: the only text source the loader accepts) into the scene. */
export async function loadIntoScene(scene: Scene, bytes: Uint8Array, kind: "glb" | "gltf", options: { autoStartInteractivity?: boolean } = {}): Promise<AssetContainer> {
  // The file name must be unique per load: the loader names embedded images after it ("<file>#image0"), and the
  // engine's texture cache is keyed by that name, so a reused name returns the PREVIOUS asset's textures.
  const source = kind === "glb" ? bytes : new File([bytes.slice().buffer], `model-${++loadCounter}.gltf`, { type: "model/gltf+json" });
  const container = await LoadAssetContainerAsync(source, scene, {
    pluginExtension: kind === "glb" ? ".glb" : ".gltf",
    // KHR_interactivity autostarts by default (the render harness relies on it); the site viewer starts the graph itself (Play / Restart)
    pluginOptions: { gltf: { animationStartMode: 0, ...(options.autoStartInteractivity === false ? { extensionOptions: { KHR_interactivity: { autoStart: false } } } : {}) } }
  });
  container.addAllToScene();
  await scene.whenReadyAsync();
  return container;
}

/** World-space (Babylon, handedness-converted) bounds of the container's geometry; +/-0.5 when it holds none. */
export function worldBounds(container: Pick<AssetContainer, "meshes">): { min: Vector3; max: Vector3 } {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const m of container.meshes) {
    if (m.getTotalVertices() === 0) continue;
    m.computeWorldMatrix(true);
    const b = m.getBoundingInfo().boundingBox;
    min.minimizeInPlace(b.minimumWorld);
    max.maximizeInPlace(b.maximumWorld);
  }
  if (!Number.isFinite(min.x)) { min.setAll(-0.5); max.setAll(0.5); }
  return { min, max };
}

/** The glTF JSON pointers (`/cameras/<index>`) the loader recorded on a Babylon camera (GLTFLoader.AddPointerMetadata, in `_internalMetadata`). */
const pointersOf = (c: Camera): string[] => (c as unknown as { _internalMetadata?: { gltf?: { pointers?: string[] } } })._internalMetadata?.gltf?.pointers ?? [];

/** The Babylon camera the glTF loader made for glTF camera `index`, if any. */
export function gltfCameraOf(container: Pick<AssetContainer, "cameras">, index: number): Camera | undefined {
  return container.cameras.find((c) => pointersOf(c).includes(`/cameras/${index}`));
}

/** Names of the glTF cameras the loader created, ordered by glTF camera index. */
export function gltfCameraNames(container: AssetContainer): { index: number; name: string }[] {
  const out: { index: number; name: string }[] = [];
  for (const c of container.cameras) {
    const ptr = pointersOf(c).find((x) => x.startsWith("/cameras/"));
    if (ptr) out.push({ index: Number(ptr.slice("/cameras/".length)), name: c.name });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Remove the container from the scene and free its GPU resources (meshes, materials, textures). */
export function unloadContainer(container: AssetContainer | undefined): void {
  if (!container) return;
  container.removeAllFromScene();
  container.dispose();
}
