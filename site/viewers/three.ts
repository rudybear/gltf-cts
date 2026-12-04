/**
 * three.js r187 GLTFLoader viewer. It wraps site/preview.ts (shared with the render harness), whose staging is:
 *  - OrthographicCamera at +Z looking at the scene centre; frustum from the scene Box3 plus the shared margin.
 *  - AmbientLight at intensity PI: three divides Lambert by PI, so PI gives albedo-exact matte shading.
 *  - NoToneMapping, outputColorSpace sRGB, clear colour #808080, no shadow maps.
 *
 * KHR_interactivity: three.js has no built-in support; @gltfi/three-adapter runs the graph (ThreeInteractivityHost: start /
 * tick(dt)) and routes selection / hover (Picker: raycast from the canvas pointer, KHR_node_selectability / hoverability
 * honoured by the adapter). Run control and pointer gestures: see interactivity.ts.
 */
import { Picker, registerInteractivity, ThreeInteractivityHost } from "@gltfi/three-adapter";
import { Raycaster, Vector2 } from "three";
import { createPreview, type Preview } from "../preview";
import { Runner, type PointerAt } from "./interactivity";
import type { LoadOptions, Viewer, ViewerAnimation, ViewerId, ViewerInteractivity } from "./types";

export class ThreeViewer implements Viewer {
  readonly id: ViewerId = "three";
  readonly label = "three.js";
  readonly version = "0.187.0";
  readonly note = "three.js GLTFLoader + WebGLRenderer, MeshStandardMaterial";
  onInteractivityChange?: () => void;
  private preview!: Preview;
  private canvas!: HTMLCanvasElement;
  private run?: Runner;
  private host?: ThreeInteractivityHost;
  private bytes?: Uint8Array;
  private kind: "glb" | "gltf" = "glb";

  get interactivity(): ViewerInteractivity | undefined { return this.run; }

  async mount(container: HTMLElement): Promise<void> {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "vcanvas";
    container.append(this.canvas);
    this.preview = createPreview(this.canvas, {
      configureLoader: (loader) => registerInteractivity(loader),
      beforeUnload: () => this.drop(),
      afterLoad: (gltf, root) => {
        if (!(gltf.parser.json as { extensions?: Record<string, unknown> }).extensions?.KHR_interactivity) return;
        const host = new ThreeInteractivityHost({ gltf: gltf.parser.json, parser: gltf.parser, scene: root });
        this.host = host;
        const picker = new Picker(host.getTables(), host, undefined, () => host.nestedPickOwners());
        const ray = new Raycaster();
        const ndc = (p: PointerAt): Vector2 => new Vector2((p.x / p.width) * 2 - 1, -(p.y / p.height) * 2 + 1);
        this.run = new Runner(
          "three.js: selection (click) and hover (pointer move) are raycast through @gltfi/three-adapter's Picker; KHR_node_selectability / KHR_node_hoverability are honoured",
          this.canvas,
          {
            start: () => host.start(),
            suspend: () => undefined, // ticks stop with the frame loop: delays and animations are frozen with them
            resume: () => undefined,
            tick: (dt) => { host.tick(dt); this.preview.render(); },
            reload: () => this.reload(),
            select: (p) => { ray.setFromCamera(ndc(p), this.preview.activeCamera()); picker.pickAndSelect(ray, root); },
            hover: (p) => {
              if (!p) { host.hover(-1); return; }
              ray.setFromCamera(ndc(p), this.preview.activeCamera());
              picker.pickAndHover(ray, root);
            }
          },
          () => this.onInteractivityChange?.()
        );
      }
    });
  }

  /** The graph of the asset being replaced / cleared goes away with it. */
  private drop(): void {
    this.run?.dispose();
    this.run = undefined;
    this.host?.dispose();
    this.host = undefined;
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf", options?: LoadOptions): Promise<void> {
    this.bytes = bytes;
    this.kind = kind;
    await this.preview.loadBytes(bytes, kind);
    if (options?.autoplay ?? true) this.run?.play();
    this.onInteractivityChange?.();
  }

  private async reload(): Promise<void> {
    if (this.bytes) await this.load(this.bytes, this.kind, { autoplay: true });
  }

  /** Graph-owned animations (animation/start) run inside the graph; the panel's scrubber does not apply. */
  animation(): ViewerAnimation | undefined { return this.run ? undefined : this.preview.animation(); }

  clear(): void { this.preview.clear(); this.drop(); this.onInteractivityChange?.(); }

  setCamera(index: number | null): void { this.preview.setCamera(index); }

  dispose(): void { this.drop(); this.preview.clear(); this.canvas.remove(); }
}
