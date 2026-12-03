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
import { GetKHRInteractivityImportResult } from "@babylonjs/loaders/glTF/2.0/Extensions/KHR_interactivity";
import type { FlowGraph } from "@babylonjs/core/FlowGraph/flowGraph";
// side effect: Scene.pick / createPickingRay need Ray (tree-shaken otherwise: "Ray needs to be imported before")
import "@babylonjs/core/Culling/ray";
import { Runner } from "./interactivity";
import { hasInteractivity } from "./gltfCameras";
import type { LoadOptions, Viewer, ViewerAnimation, ViewerId, ViewerInteractivity } from "./types";
import { orthoHalfExtents, stageSize } from "./staging";
import { createBabylonStage, gltfCameraOf, loadInScene, loadIntoScene, unloadContainer, worldBounds, type Loaded } from "./babylonStage";

/**
 * KHR_interactivity: the loader extension builds a FlowGraph (autoStart is off here: the Runner starts it, see interactivity.ts).
 * Selection and hover come from Babylon's own scene pointer path: scene.attachControl() makes the engine's input manager pick
 * under the real pointer (onPointerObservable POINTERPICK for a click that did not drag, onMeshUnderPointerUpdated for hover),
 * which the flow graph's mesh-pick / pointer-over blocks consume; KHR_node_selectability / hoverability set the meshes' pickability.
 * Stop = FlowGraph.pause() (pending delays are cancelled by Babylon) plus no more frames; Play = FlowGraph.start() (resume).
 */
export class BabylonViewer implements Viewer {
  readonly id: ViewerId = "babylon";
  readonly label = "Babylon.js";
  readonly version = "9.38.1";
  readonly note = "Babylon.js core + glTF 2.0 loader (PBRMaterial), left-handed with a __root__ handedness node";
  private engine!: Engine;
  private scene!: Scene;
  private camera!: FreeCamera;
  private stage!: HTMLElement;
  private current?: Loaded;
  private selected: number | null = null;
  onInteractivityChange?: () => void;
  private run?: Runner;
  private graphs: { flowGraph?: FlowGraph; coordinator?: { dispose(): void } }[] = [];
  private bytes?: Uint8Array;
  private kind: "glb" | "gltf" = "glb";

  get interactivity(): ViewerInteractivity | undefined { return this.run; }

  async mount(container: HTMLElement): Promise<void> {
    this.stage = container;
    const canvas = document.createElement("canvas");
    canvas.className = "vcanvas";
    container.append(canvas);
    ({ engine: this.engine, scene: this.scene, camera: this.camera } = createBabylonStage(canvas));
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf", options?: LoadOptions): Promise<void> {
    this.unload();
    this.bytes = bytes;
    this.kind = kind;
    const interactive = hasInteractivity(bytes, kind);
    // KHR_interactivity assets load straight into the scene: the loader's flow graph resolves its node references (event/onSelect,
    // onHoverIn / Out targets) against the SCENE while it is parsed, so with an AssetContainer no pointer event ever matched its
    // target and selection / hover did nothing (the render harness found this first; docs/interactivity-notes.md, "Babylon.js findings").
    if (interactive) this.current = await loadInScene(this.scene, bytes, kind, { autoStartInteractivity: false });
    else {
      const c = await loadIntoScene(this.scene, bytes, kind);
      this.current = { meshes: c.meshes, cameras: c.cameras, animationGroups: c.animationGroups, rootNodes: c.rootNodes, dispose: () => unloadContainer(c) };
    }
    const { min, max } = worldBounds(this.current);
    const size = stageSize(this.stage);
    this.engine.setSize(Math.round(size.w * (window.devicePixelRatio || 1)), Math.round(size.h * (window.devicePixelRatio || 1)));
    const c = min.add(max).scale(0.5);
    const { hw, hh } = orthoHalfExtents(max.x - min.x, max.y - min.y, size.w / size.h);
    Object.assign(this.camera, { orthoLeft: -hw, orthoRight: hw, orthoTop: hh, orthoBottom: -hh, minZ: 0.01, maxZ: 100 });
    this.camera.position.set(c.x, c.y, max.z + 10);
    this.camera.setTarget(new Vector3(c.x, c.y, c.z));
    // every animation group stays paused at its first frame; `animation().setTime` scrubs them (the glTF loader maps seconds to frames at 60 fps)
    // (graph-owned animations of an interactive asset are left to the graph)
    if (!interactive) for (const g of this.current.animationGroups) { g.start(false, 1, g.from, g.to); g.pause(); g.goToFrame(g.from); }
    this.draw();
    if (interactive) this.setupInteractivity(options?.autoplay ?? true);
    this.onInteractivityChange?.();
  }

  private setupInteractivity(autoplay: boolean): void {
    const result = GetKHRInteractivityImportResult(this.scene);
    this.graphs = result?.graphs ?? [];
    const flow = result?.graphs[result.document.defaultGraphIndex]?.flowGraph;
    if (!flow) throw new Error("Babylon.js built no flow graph for this KHR_interactivity asset (graph rejected or unsupported)");
    this.scene.attachControl();
    // the stage renders at devicePixelRatio x the CSS size (engine.setSize); picking divides CSS-pixel pointer coordinates by this level
    this.engine.setHardwareScalingLevel(1 / (window.devicePixelRatio || 1));
    // hover: Babylon only picks under a moving pointer for meshes with enablePointerMoveEvents (or when this scene flag is set)
    this.scene.constantlyUpdateMeshUnderPointer = true;
    this.run = new Runner(
      "Babylon.js: real pointer events go through the scene's own picking (selection = click without drag, hover = pointer move) to the loader's mesh-pick / pointer-over blocks",
      this.canvasOf(),
      {
        start: () => flow.start(true),
        suspend: () => flow.pause(),
        resume: () => {
          // the frame delta since the last frame would be the whole pause: consume it without rendering
          this.engine.beginFrame();
          this.engine.endFrame();
          flow.start(true);
        },
        // the flow graph ticks in the scene's before-render, with the engine's measured frame time
        tick: () => { this.engine.beginFrame(); this.scene.render(); this.engine.endFrame(); },
        reload: () => this.reload()
      },
      () => this.onInteractivityChange?.()
    );
    if (autoplay) this.run.play();
  }

  private canvasOf(): HTMLElement { return this.engine.getRenderingCanvas()!; }

  private async reload(): Promise<void> {
    if (this.bytes) await this.load(this.bytes, this.kind, { autoplay: true });
  }

  animation(): ViewerAnimation | undefined {
    if (this.run) return undefined;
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
    if (this.run) {
      this.run.dispose();
      this.run = undefined;
      this.scene.detachControl();
      this.scene.constantlyUpdateMeshUnderPointer = false;
      this.engine.setHardwareScalingLevel(1);
    }
    // the loader's flow graphs outlive the container: stop them so a replaced asset does not keep running
    for (const g of this.graphs) { g.flowGraph?.dispose(); g.coordinator?.dispose(); }
    this.graphs = [];
    this.scene.activeCamera = this.camera;
    this.current?.dispose();
    this.current = undefined;
  }

  clear(): void {
    this.unload();
    this.onInteractivityChange?.();
    this.scene.render();
  }

  dispose(): void {
    this.unload();
    this.scene.dispose();
    this.engine.dispose();
  }
}
