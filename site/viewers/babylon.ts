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
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { Scene } from "@babylonjs/core/scene";
import type { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Viewer, ViewerAnimation, ViewerId } from "./types";
import { orthoHalfExtents, stageSize } from "./staging";
import { createBabylonStage, gltfCameraOf, loadIntoScene, unloadContainer, worldBounds } from "./babylonStage";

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
  private selected: number | null = null;

  async mount(container: HTMLElement): Promise<void> {
    this.stage = container;
    const canvas = document.createElement("canvas");
    canvas.className = "vcanvas";
    container.append(canvas);
    ({ engine: this.engine, scene: this.scene, camera: this.camera } = createBabylonStage(canvas));
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf"): Promise<void> {
    this.unload();
    this.current = await loadIntoScene(this.scene, bytes, kind);
    const { min, max } = worldBounds(this.current);
    const size = stageSize(this.stage);
    this.engine.setSize(Math.round(size.w * (window.devicePixelRatio || 1)), Math.round(size.h * (window.devicePixelRatio || 1)));
    const c = min.add(max).scale(0.5);
    const { hw, hh } = orthoHalfExtents(max.x - min.x, max.y - min.y, size.w / size.h);
    Object.assign(this.camera, { orthoLeft: -hw, orthoRight: hw, orthoTop: hh, orthoBottom: -hh, minZ: 0.01, maxZ: 100 });
    this.camera.position.set(c.x, c.y, max.z + 10);
    this.camera.setTarget(new Vector3(c.x, c.y, c.z));
    // every animation group stays paused at its first frame; `animation().setTime` scrubs them (the glTF loader maps seconds to frames at 60 fps)
    for (const g of this.current.animationGroups) { g.start(false, 1, g.from, g.to); g.pause(); g.goToFrame(g.from); }
    this.draw();
  }

  animation(): ViewerAnimation | undefined {
    const groups = this.current?.animationGroups ?? [];
    if (!groups.length) return undefined;
    return {
      duration: Math.max(...groups.map((g) => g.to)) / 60,
      setTime: (t) => { for (const g of groups) g.goToFrame(t * 60); this.scene.render(); }
    };
  }

  /** Render through the selected glTF camera (the loader's camera for `cameras[index]`; Babylon takes the aspect from the canvas), else the free front camera. */
  private draw(): void {
    const gc = this.current && this.selected !== null ? gltfCameraOf(this.current, this.selected) : undefined;
    this.scene.activeCamera = gc ?? this.camera;
    const size = stageSize(this.stage);
    this.engine.setSize(Math.round(size.w * (window.devicePixelRatio || 1)), Math.round(size.h * (window.devicePixelRatio || 1)));
    this.scene.render();
    this.scene.render();
  }

  setCamera(index: number | null): void {
    this.selected = index;
    if (this.current) this.draw();
  }

  private unload(): void {
    this.scene.activeCamera = this.camera;
    unloadContainer(this.current);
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
