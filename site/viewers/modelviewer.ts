/**
 * Google <model-viewer> (which renders with three.js internally, so it mostly shows how glTF is staged by that
 * product wrapper, not an independent glTF implementation). Configuration needed to match the shared staging:
 *  - Orthographic is not available: a narrow field of view (8 deg) with the camera pulled back to frame the
 *    scene bounds approximates it. Orbit fixed at 0deg 90deg (front-on), camera-controls off.
 *  - environment-image = a flat white .hdr (emitted by the site build) (furnace lighting), tone-mapping="none", exposure 1,
 *    shadow-intensity 0, no skybox (the stage's CSS #808080 shows through), no interaction prompt, no auto-rotate.
 *  - The framing margin is matched from getDimensions(), so it is approximate (perspective, not orthographic).
 */
import type { Viewer, ViewerId } from "./types";
import { BACKGROUND, blobUrl, MARGIN, stageSize } from "./staging";

interface MV extends HTMLElement {
  src: string;
  updateComplete: Promise<boolean>;
  getDimensions(): { x: number; y: number; z: number };
  getBoundingBoxCenter(): { x: number; y: number; z: number };
  jumpCameraToGoal(): void;
}

const FOV_DEG = 8;

export class ModelViewerViewer implements Viewer {
  readonly id: ViewerId = "modelviewer";
  readonly label = "model-viewer";
  readonly version = "4.4.0";
  readonly note = "Google <model-viewer> web component (three.js inside), narrow-FOV perspective camera";
  private stage!: HTMLElement;
  private el?: MV;
  private urls: string[] = [];

  async mount(container: HTMLElement): Promise<void> {
    this.stage = container;
    await import("@google/model-viewer");
    container.style.background = BACKGROUND;
    // model-viewer picks its HDR loader by file extension, which a blob: URL lacks: a real file is emitted by the site build.
    this.urls.push(new URL("viewers/neutral.hdr", location.href).href);
  }

  private create(): MV {
    const el = document.createElement("model-viewer") as MV;
    el.className = "vcanvas";
    const a: Record<string, string> = {
      "environment-image": this.urls[0], "tone-mapping": "none", exposure: "1", "shadow-intensity": "0",
      "interaction-prompt": "none", "camera-orbit": "0deg 90deg 5m", "field-of-view": `${FOV_DEG}deg`,
      "min-field-of-view": `${FOV_DEG}deg`, "max-field-of-view": `${FOV_DEG}deg`, "disable-zoom": "", "disable-pan": "", "disable-tap": "",
      "interpolation-decay": "0", "reveal": "auto", "loading": "eager"
    };
    for (const [k, v] of Object.entries(a)) el.setAttribute(k, v);
    el.style.cssText = `width:100%;height:100%;display:block;background:${BACKGROUND};--poster-color:${BACKGROUND};--progress-bar-height:0`;
    return el;
  }

  async load(bytes: Uint8Array, kind: "glb" | "gltf"): Promise<void> {
    this.clear();
    const url = blobUrl(bytes, kind === "glb" ? "model/gltf-binary" : "model/gltf+json");
    this.urls.push(url);
    const el = this.create();
    this.el = el;
    const loaded = new Promise<void>((ok, fail) => {
      el.addEventListener("load", () => ok(), { once: true });
      el.addEventListener("error", (e) => {
        const d = (e as unknown as CustomEvent).detail as { sourceError?: Error; type?: string } | undefined;
        fail(d?.sourceError ?? new Error(`model-viewer error: ${d?.type ?? "unknown"}`));
      }, { once: true });
    });
    const envReady = new Promise<void>((ok) => {
      el.addEventListener("environment-change", () => ok(), { once: true });
      setTimeout(ok, 8000); // never block on the environment: report whatever is rendered
    });
    // src and environment-image must both be present when the element first updates, else the environment never loads.
    el.src = url;
    this.stage.append(el);
    await loaded;
    await envReady;
    await el.updateComplete;
    const d = el.getDimensions();
    const c = el.getBoundingBoxCenter();
    const { w, h } = stageSize(this.stage);
    const half = (Math.max(d.y, d.x / (w / h)) / 2) * MARGIN || 1;
    // Distance so that `half` fills half the vertical FOV, plus half the depth so the front face is what we frame.
    const dist = half / Math.tan((FOV_DEG * Math.PI) / 360) + d.z / 2;
    el.setAttribute("camera-target", `${c.x}m ${c.y}m ${c.z}m`);
    el.setAttribute("camera-orbit", `0deg 90deg ${dist}m`);
    el.setAttribute("min-camera-orbit", `0deg 90deg ${dist}m`);
    el.setAttribute("max-camera-orbit", `0deg 90deg ${dist}m`);
    await el.updateComplete;
    el.jumpCameraToGoal();
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
  }

  clear(): void {
    this.el?.remove();
    this.el = undefined;
    this.urls.splice(1).forEach((u) => URL.revokeObjectURL(u)); // keep [0], the environment URL
  }

  dispose(): void {
    this.clear();
    this.urls.length = 0;
  }
}
