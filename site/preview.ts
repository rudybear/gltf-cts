/** three.js preview: orthographic front camera looking down -Z at the XY-plane test cell. */
import {
  AmbientLight, Box3, type Mesh, type Texture, DirectionalLight, NoToneMapping, OrthographicCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer, type Object3D
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** A fixed orthographic front camera (world units) and an exact pixel size: used by the render harness. */
export interface FixedView {
  width: number;
  height: number;
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
}

export interface Preview {
  /** Load a .glb / .gltf by URL. */
  loadUrl(url: string): Promise<void>;
  /** Load a GLB (binary) or self-contained .gltf (embedded) from memory. */
  loadBytes(bytes: Uint8Array, kind: "glb" | "gltf", fixed?: FixedView): Promise<void>;
  /** Remove the current model (e.g. after an invalid parameter combination). */
  clear(): void;
}

export function createPreview(canvas: HTMLCanvasElement): Preview {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(0x808080);
  const scene = new Scene();
  // Ambient = pi gives albedo-exact diffuse for the matte (roughness 1, metal 0) cells.
  scene.add(new AmbientLight(0xffffff, Math.PI));
  const sun = new DirectionalLight(0xffffff, 0);
  scene.add(sun);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  const loader = new GLTFLoader();
  let current: Object3D | undefined;

  function resize(): void {
    const w = canvas.clientWidth || 420;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, canvas.clientHeight || w, false);
  }

  /** Free the GPU resources of a model that is being replaced (the harness renders hundreds of assets in one page). */
  function dispose(root: Object3D): void {
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material])
        for (const v of Object.values(mat)) if (v && (v as Texture).isTexture) (v as Texture).dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
    });
  }

  function show(root: Object3D, fixed?: FixedView): void {
    if (current) {
      scene.remove(current);
      dispose(current);
    }
    current = root;
    scene.add(root);
    if (fixed) {
      renderer.setPixelRatio(1);
      renderer.setSize(fixed.width, fixed.height, false);
      camera.left = -fixed.halfW; camera.right = fixed.halfW; camera.top = fixed.halfH; camera.bottom = -fixed.halfH;
      camera.position.set(fixed.cx, fixed.cy, new Box3().setFromObject(root).max.z + 10);
      camera.lookAt(fixed.cx, fixed.cy, 0);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1);
      return;
    }
    resize();
    const box = new Box3().setFromObject(root);
    const c = box.getCenter(new Vector3());
    const s = box.getSize(new Vector3());
    const aspect = (canvas.width || 1) / (canvas.height || 1);
    let hh = Math.max(s.y, s.x / aspect) / 2 * 1.05 || 1;
    camera.left = -hh * aspect; camera.right = hh * aspect; camera.top = hh; camera.bottom = -hh;
    camera.position.set(c.x, c.y, box.max.z + 10);
    camera.lookAt(c.x, c.y, c.z);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1);
  }

  const parse = (data: ArrayBuffer | string): Promise<Object3D> => new Promise((ok, fail) => loader.parse(data, "", (g) => ok(g.scene), fail));
  return {
    async loadUrl(url) {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const isGlb = /\.glb(\?|$)/.test(url);
      show(await parse(isGlb ? await r.arrayBuffer() : await r.text()));
    },
    clear() {
      if (current) scene.remove(current);
      current = undefined;
      renderer.render(scene, camera);
    },
    async loadBytes(bytes, kind, fixed) {
      show(await parse(kind === "glb" ? bytes.slice().buffer : new TextDecoder().decode(bytes)), fixed);
    }
  };
}
