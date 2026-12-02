/**
 * Babylon.js viewer (core + @babylonjs/loaders glTF 2.0). Configuration needed to match the shared staging:
 *  - Babylon is left-handed; the loader adds a `__root__` node (Y rotation by PI plus a Z mirror) that converts
 *    handedness: in Babylon world space glTF X is negated while Y and Z are kept. A left-handed camera looking down
 *    -Z has its right vector at -X, so it sees glTF +X on the right: the camera sits at +Z (max Z + 10) looking at
 *    the scene centre, exactly like the other viewers, and the cell is seen front-on, not mirrored.
 *  - FreeCamera in ORTHOGRAPHIC mode, frustum from the world bounding boxes of the loaded meshes.
 *  - HemisphericLight with identical sky and ground colour at intensity 1: uniform ambient, Lambert not divided by PI.
 *  - No environment texture, no tone mapping (the default), clear colour #808080, glTF animations not auto-started.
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
import type { Viewer, ViewerId } from "./types";
import { BACKGROUND_RGB, orthoHalfExtents, stageSize } from "./staging";

export class BabylonViewer implements Viewer {
  readonly id: ViewerId = "babylon";
  readonly label = "Babylon.js";
  readonly version = "9.38.1";
  readonly note = "Babylon.js core + glTF 2.0 loader (PBRMaterial), left-handed with a __root__ handedness node";
  private engine!: Engine;
  private scene!: Scene;
  private camera!: FreeCamera;
  private stage!: HTMLElement;
  private current?: AssetContainer;

  async mount(container: HTMLElement): Promise<void> {
    this.stage = container;
    const canvas = document.createElement("canvas");
    canvas.className = "vcanvas";
    container.append(canvas);
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true }, false);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(...BACKGROUND_RGB, 1);
    const light = new HemisphericLight("ambient", new Vector3(0, 1, 0), this.scene);
    light.diffuse = Color3.White();
    light.groundColor = Color3.White();
    light.specular = Color3.Black();
    light.intensity = 1;
    this.camera = new FreeCamera("front", new Vector3(0, 0, -10), this.scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf"): Promise<void> {
    this.unload();
    // The text-based .gltf path needs a File (an ArrayBufferView is only accepted for binary containers).
    const source = kind === "glb" ? bytes : new File([bytes.slice().buffer], "model.gltf", { type: "model/gltf+json" });
    const container = await LoadAssetContainerAsync(source, this.scene, {
      pluginExtension: kind === "glb" ? ".glb" : ".gltf",
      pluginOptions: { gltf: { animationStartMode: 0 } }
    });
    container.addAllToScene();
    this.current = container;
    await this.scene.whenReadyAsync();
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
    const size = stageSize(this.stage);
    this.engine.setSize(Math.round(size.w * (window.devicePixelRatio || 1)), Math.round(size.h * (window.devicePixelRatio || 1)));
    const c = min.add(max).scale(0.5);
    const { hw, hh } = orthoHalfExtents(max.x - min.x, max.y - min.y, size.w / size.h);
    Object.assign(this.camera, { orthoLeft: -hw, orthoRight: hw, orthoTop: hh, orthoBottom: -hh, minZ: 0.01, maxZ: 100 });
    this.camera.position.set(c.x, c.y, max.z + 10);
    this.camera.setTarget(new Vector3(c.x, c.y, c.z));
    this.scene.render();
    this.scene.render();
  }

  private unload(): void {
    this.current?.removeAllFromScene();
    this.current?.dispose();
    this.current = undefined;
  }

  clear(): void {
    this.unload();
    this.scene.render();
  }

  dispose(): void {
    this.unload();
    this.scene.dispose();
    this.engine.dispose();
  }
}
