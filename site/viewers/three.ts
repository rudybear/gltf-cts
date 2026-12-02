/**
 * three.js r180 GLTFLoader viewer. It wraps site/preview.ts (shared with the render harness), whose staging is:
 *  - OrthographicCamera at +Z looking at the scene centre; frustum from the scene Box3 plus the shared margin.
 *  - AmbientLight at intensity PI: three divides Lambert by PI, so PI gives albedo-exact matte shading.
 *  - NoToneMapping, outputColorSpace sRGB, clear colour #808080, no shadow maps.
 */
import { createPreview, type Preview } from "../preview";
import type { Viewer, ViewerAnimation, ViewerId } from "./types";

export class ThreeViewer implements Viewer {
  readonly id: ViewerId = "three";
  readonly label = "three.js";
  readonly version = "0.180.0";
  readonly note = "three.js GLTFLoader + WebGLRenderer, MeshStandardMaterial";
  private preview!: Preview;
  private canvas!: HTMLCanvasElement;

  async mount(container: HTMLElement): Promise<void> {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "vcanvas";
    container.append(this.canvas);
    this.preview = createPreview(this.canvas);
  }

  load(bytes: Uint8Array, kind: "glb" | "gltf"): Promise<void> {
    return this.preview.loadBytes(bytes, kind);
  }

  animation(): ViewerAnimation | undefined { return this.preview.animation(); }

  clear(): void { this.preview.clear(); }

  setCamera(index: number | null): void { this.preview.setCamera(index); }

  dispose(): void { this.preview.clear(); this.canvas.remove(); }
}
