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
import { ImportMeshAsync, LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { GetKHRInteractivityImportResults } from "@babylonjs/loaders/glTF/2.0/Extensions/KHR_interactivity";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import "@babylonjs/loaders/glTF/2.0";
import { BACKGROUND_RGB } from "./staging";
import * as KTX2DECODER from "@babylonjs/ktx2decoder";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { DracoCompression } from "@babylonjs/core/Meshes/Compression/dracoCompression";
import { MeshoptCompression } from "@babylonjs/core/Meshes/Compression/meshoptCompression";

/**
 * KHR_texture_basisu: Babylon.js decodes KTX2 with its own transcoder (babylon.ktx2Decoder.js + wasm), which it loads from cdn.babylonjs.com
 * by default. Here the ES module of @babylonjs/ktx2decoder is the decoder and its wasm / MSC transcoder files are served next to the page under
 * ktx2/ (harness/server.ts, site/vite.config.ts), so decoding works offline. Decoding runs on the main thread (no worker pool, which would
 * need the UMD build of the decoder).
 */
function configureKtx2(): void {
  const base = new URL("ktx2/", document.baseURI).href;
  (globalThis as unknown as { KTX2DECODER: unknown }).KTX2DECODER = KTX2DECODER;
  KhronosTextureContainer2.DefaultNumWorkers = 0;
  KTX2DECODER.MSCTranscoder.JSModuleURL = `${base}msc_basis_transcoder.js`;
  KTX2DECODER.MSCTranscoder.WasmModuleURL = `${base}msc_basis_transcoder.wasm`;
  KTX2DECODER.ZSTDDecoder.WasmModuleURL = `${base}zstddec.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_ASTC.WasmModuleURL = `${base}uastc_astc.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_BC7.WasmModuleURL = `${base}uastc_bc7.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_RGBA_UNORM.WasmModuleURL = `${base}uastc_rgba8_unorm_v2.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_RGBA_SRGB.WasmModuleURL = `${base}uastc_rgba8_srgb_v2.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_R8_UNORM.WasmModuleURL = `${base}uastc_r8_unorm.wasm`;
  KTX2DECODER.LiteTranscoder_UASTC_RG8_UNORM.WasmModuleURL = `${base}uastc_rg8_unorm.wasm`;
}

/**
 * KHR_draco_mesh_compression / EXT_meshopt_compression: Babylon.js fetches its Draco and meshopt decoders from cdn.babylonjs.com by default. Here the copies that ship in
 * @babylonjs/core/assets are served next to the page (babylon-draco/, babylon-meshopt/: harness/server.ts, site/vite.config.ts), so decoding works offline.
 * (Babylon.js 9.38 implements EXT_meshopt_compression only, not KHR_meshopt_compression.)
 */
function configureCompression(): void {
  const draco = new URL("babylon-draco/", document.baseURI).href;
  DracoCompression.Configuration = { decoder: { wasmUrl: `${draco}draco_wasm_wrapper_gltf.js`, wasmBinaryUrl: `${draco}draco_decoder_gltf.wasm`, fallbackUrl: `${draco}draco_decoder_gltf.js` } };
  MeshoptCompression.Configuration = { decoder: { url: new URL("babylon-meshopt/meshopt_decoder.js", document.baseURI).href } };
}

export interface BabylonStage {
  engine: Engine;
  scene: Scene;
  camera: FreeCamera;
}

export function createBabylonStage(canvas: HTMLCanvasElement): BabylonStage {
  configureKtx2();
  configureCompression();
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
export async function loadIntoScene(scene: Scene, bytes: Uint8Array | string, kind: "glb" | "gltf", options: { autoStartInteractivity?: boolean } = {}): Promise<AssetContainer> {
  // The file name must be unique per load: the loader names embedded images after it ("<file>#image0"), and the
  // engine's texture cache is keyed by that name, so a reused name returns the PREVIOUS asset's textures.
  // a string is a URL (assets with external files: the engine resolves the relative uris itself)
  const source = typeof bytes === "string" ? bytes : kind === "glb" ? bytes : new File([bytes.slice().buffer], `model-${++loadCounter}.gltf`, { type: "model/gltf+json" });
  const container = await LoadAssetContainerAsync(source, scene, {
    pluginExtension: kind === "glb" ? ".glb" : ".gltf",
    // KHR_interactivity autostarts by default (the render harness relies on it); the site viewer starts the graph itself (Play / Restart)
    pluginOptions: { gltf: { animationStartMode: 0, ...(options.autoStartInteractivity === false ? { extensionOptions: { KHR_interactivity: { autoStart: false } } } : {}) } }
  });
  container.addAllToScene();
  await scene.whenReadyAsync();
  return container;
}


/** What the page needs of a loaded asset (an AssetContainer, or the entities an in-scene load added). */
export interface Loaded { meshes: AbstractMesh[]; cameras: Camera[]; animationGroups: AnimationGroup[]; rootNodes: unknown[]; dispose(): void }

/**
 * KHR_interactivity assets are loaded straight INTO the scene (ImportMeshAsync), not into an AssetContainer: the loader's interactivity extension
 * turns the node a graph refers to (event/onSelect, onHoverIn / Out `nodeIndex`, pointer targets) into a serialized reference {className, id, uniqueId}
 * and the flow graph resolves it against the SCENE while it is parsed. With an AssetContainer the meshes are not in the scene yet at that moment, the
 * reference stays a plain object and no pointer event ever matches its target (see docs/interactivity-notes.md, "Babylon.js findings").
 * Disposal removes what the load added (entities are compared with a snapshot) and stops the asset's flow graphs.
 */
export async function loadInScene(scene: Scene, bytes: Uint8Array, kind: "glb" | "gltf", options: { autoStartInteractivity?: boolean } = {}): Promise<Loaded> {
  const before = { meshes: new Set(scene.meshes), tn: new Set(scene.transformNodes), mats: new Set(scene.materials), cams: new Set(scene.cameras), lights: new Set(scene.lights), anims: new Set(scene.animationGroups), skel: new Set(scene.skeletons), geo: new Set(scene.geometries) };
  const source = kind === "glb" ? bytes : new File([bytes.slice().buffer], `model-i${++loadCounter}.gltf`, { type: "model/gltf+json" });
  const fresh = <T,>(now: T[], was: Set<T>): T[] => now.filter((x) => !was.has(x));
  // removes what the load added; also run when the loader REJECTS the asset (a graph the KHR_interactivity extension refuses throws after the
  // meshes were added to the scene, and those stale meshes would otherwise show up in the next render)
  const disposeAdded = (cameras: Camera[]): void => {
    for (const r of GetKHRInteractivityImportResults(scene)) for (const g of r.graphs) { g?.flowGraph?.dispose(); g?.coordinator?.dispose(); }
    (GetKHRInteractivityImportResults(scene) as unknown[]).length = 0;
    for (const g of fresh(scene.animationGroups, before.anims)) g.dispose();
    for (const m of fresh(scene.meshes, before.meshes)) m.dispose(false, false);
    for (const n of fresh(scene.transformNodes, before.tn)) n.dispose(false, false);
    for (const c of cameras) c.dispose();
    for (const l of fresh(scene.lights, before.lights)) l.dispose();
    for (const k of fresh(scene.skeletons, before.skel)) k.dispose();
    for (const m of fresh(scene.materials, before.mats)) m.dispose(false, true);
    // textures go with their materials (forceDisposeTextures); disposing scene.textures explicitly made the NEXT load never become ready
    for (const g of fresh(scene.geometries, before.geo)) g.dispose();
  };
  let res: Awaited<ReturnType<typeof ImportMeshAsync>>;
  try {
    res = await ImportMeshAsync(source, scene, { pluginExtension: kind === "glb" ? ".glb" : ".gltf", pluginOptions: { gltf: { animationStartMode: 0, ...(options.autoStartInteractivity === false ? { extensionOptions: { KHR_interactivity: { autoStart: false } } } : {}) } } });
    await scene.whenReadyAsync();
  } catch (e) {
    disposeAdded(fresh(scene.cameras, before.cams));
    throw e;
  }
  const cameras = fresh(scene.cameras, before.cams);
  return {
    meshes: res.meshes, cameras, animationGroups: res.animationGroups, rootNodes: [...res.transformNodes.filter((n) => !n.parent), ...res.meshes.filter((n) => !n.parent)],
    dispose: () => disposeAdded(cameras)
  };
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
