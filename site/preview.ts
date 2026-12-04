/** three.js preview: orthographic front camera looking down -Z at the XY-plane test cell. */
import {
  AnimationMixer, LoopOnce, type AnimationClip,
  AmbientLight, Box3, Raycaster, Vector2, DataTexture, EquirectangularReflectionMapping, HalfFloatType, LinearFilter, LinearSRGBColorSpace, PMREMGenerator, RGBAFormat, DataUtils, type Camera, type Mesh, type PerspectiveCamera, type Texture, DirectionalLight, NoToneMapping, OrthographicCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer, type Object3D
} from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { ENV_HEIGHT, ENV_WIDTH, envFloats, type EnvKind } from "../src/oracle/env";

/** A fixed orthographic front camera (world units) and an exact pixel size: used by the render harness. */
/** Does this .gltf text / GLB declare KHR_interactivity at the root (JSON chunk of a GLB v2)? */
function isInteractive(data: ArrayBuffer | string): boolean {
  try {
    let text: string;
    if (typeof data === "string") text = data;
    else {
      const dv = new DataView(data);
      if (dv.getUint32(0, true) !== 0x46546c67) return false;
      text = new TextDecoder().decode(new Uint8Array(data, 20, dv.getUint32(12, true)));
    }
    return !!(JSON.parse(text) as { extensions?: Record<string, unknown> }).extensions?.KHR_interactivity;
  } catch { return false; }
}

export interface FixedView {
  width: number;
  height: number;
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
  /** Camera tests: render through `gltf.cameras[assetCamera]` (the front camera fields are ignored). */
  assetCamera?: number;
  /** Harness "lit" staging: dim ambient plus a fixed directional light (see harness/page/lighting.ts). */
  lit?: { direction: [number, number, number]; ambient: number; sun: number };
  /** Harness "asset" staging: no ambient, no sun; only the lights the asset declares (KHR_lights_punctual) shine. */
  assetLightsOnly?: boolean;
  /** Harness "env" staging: the procedural environment of src/oracle/env.ts as the only light (PMREM from an equirect half-float texture). */
  env?: EnvKind;
}

/** Animated assets: every clip plays on one mixer; `setTime` jumps to an absolute time (clamping at the clips' ends) and redraws. */
export interface PreviewAnimation {
  duration: number;
  setTime(t: number): void;
}

export interface Preview {
  /** The loaded model's animations (all clips), or undefined when it has none. */
  animation(): PreviewAnimation | undefined;
  /** Load a .glb / .gltf by URL. */
  loadUrl(url: string): Promise<void>;
  /** Load a GLB (binary) or self-contained .gltf (embedded) from memory. */
  loadBytes(bytes: Uint8Array, kind: "glb" | "gltf", fixed?: FixedView, time?: number, baseUrl?: string): Promise<void>;
  /** Remove the current model (e.g. after an invalid parameter combination). */
  clear(): void;
  /** Names of the glTF cameras of the loaded model, by glTF camera index. */
  cameras(): string[];
  /** Re-render the current model with the current camera and framing (no re-framing: moving nodes do not zoom the view). */
  render(): void;
  /** The camera the site view is rendered through now (free front camera or the selected glTF camera). */
  activeCamera(): Camera;
  /** Render through glTF camera `index` (null = the free front camera); effective aspect per spec (camera's aspectRatio, else the canvas'). */
  setCamera(index: number | null): void;
  /**
   * Harness pointer reference (NOT part of the viewer's rendering): every mesh hit under canvas pixel (px, py) of the current fixed view, nearest first,
   * with the glTF node it belongs to and the node's effective KHR_node_selectability / KHR_node_hoverability (the flag is false when the node or any ancestor says so).
   */
  pickAt(px: number, py: number): PickHit[];
}
export interface PickHit { node: string; selectable: boolean; hoverable: boolean }

/** Optional hooks (KHR_interactivity: three.js has no built-in support; the harness page / site viewer plug @gltfi/three-adapter in here). */
export interface PreviewHooks {
  /**
   * Called once with the GLTFLoader used for KHR_interactivity assets (register the interactivity plugin). Every other asset
   * is parsed by a plain GLTFLoader: the interactivity adapter also applies KHR_node_visibility, visibility animation tracks
   * and glTF 2.1 down-levelling, which would make three.js pass tests of features its own loader does not implement.
   */
  configureLoader?(loader: GLTFLoader): void;
  /** Called after a model was parsed and shown; may run asynchronous scene updates (graph ticks). The preview redraws afterwards. */
  afterLoad?(gltf: GLTF, root: Object3D, redraw: () => void, camera: Camera): void | Promise<void>;
  /** Called before the current model is replaced / cleared (stop a running graph). */
  beforeUnload?(): void;
}

export function createPreview(canvas: HTMLCanvasElement, hooks: PreviewHooks = {}): Preview {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(0x808080);
  const scene = new Scene();
  // Ambient = pi gives albedo-exact diffuse for the matte (roughness 1, metal 0) cells.
  const ambient = new AmbientLight(0xffffff, Math.PI);
  scene.add(ambient);
  const sun = new DirectionalLight(0xffffff, 0);
  scene.add(sun);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  /** PMREM of the procedural environment, built on first use. */
  const envMaps = new Map<EnvKind, Texture>();
  const environment = (kind: EnvKind): Texture => {
    const hit = envMaps.get(kind);
    if (hit) return hit;
    const f = envFloats(kind);
    const half = new Uint16Array(f.length);
    for (let i = 0; i < f.length; i++) half[i] = DataUtils.toHalfFloat(f[i]);
    const eq = new DataTexture(half, ENV_WIDTH, ENV_HEIGHT, RGBAFormat, HalfFloatType);
    eq.mapping = EquirectangularReflectionMapping;
    eq.colorSpace = LinearSRGBColorSpace;
    eq.magFilter = LinearFilter;
    eq.minFilter = LinearFilter;
    eq.needsUpdate = true;
    const pmrem = new PMREMGenerator(renderer);
    const tex = pmrem.fromEquirectangular(eq).texture;
    envMaps.set(kind, tex);
    pmrem.dispose();
    eq.dispose();
    return tex;
  };
  // KHR_draco_mesh_compression: DRACOLoader with the decoder served next to the page under draco/ (harness/server.ts, site/vite.config.ts), no CDN.
  // GLTFLoader r187 implements both EXT_meshopt_compression and KHR_meshopt_compression (r183, mrdoob/three.js#32163).
  // KHR_texture_basisu: the Basis transcoder (basis_transcoder.{js,wasm}) is served next to the page under basis/ (harness/server.ts, site/vite.config.ts)
  const draco = new DRACOLoader().setDecoderPath(new URL("draco/", document.baseURI).href);
  const ktx2 = new KTX2Loader().setTranscoderPath(new URL("basis/", document.baseURI).href).detectSupport(renderer);
  const makeLoader = (): GLTFLoader => new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
  const loader = makeLoader();
  let interactiveLoader: GLTFLoader | undefined;
  const loaderFor = (data: ArrayBuffer | string): GLTFLoader => {
    if (!hooks.configureLoader || !isInteractive(data)) return loader;
    if (!interactiveLoader) { interactiveLoader = makeLoader(); hooks.configureLoader(interactiveLoader); }
    return interactiveLoader;
  };
  let lastGltf: GLTF | undefined;
  let current: Object3D | undefined;
  let mixer: AnimationMixer | undefined;
  let clips: AnimationClip[] = [];
  /** Redraws the current view (fixed harness view or the site's free / glTF camera) after the animation time changed. */
  let redraw = (): void => { renderer.render(scene, camera); };
  /** glTF cameras by glTF camera index (GLTFLoader's `gltf.cameras`, each a child of its node) and their JSON definitions. */
  let gltfCameras: Camera[] = [];
  let cameraDefs: { name?: string; perspective?: { aspectRatio?: number } }[] = [];
  let selected: number | null = null;
  const viewportAspect = new WeakMap<Camera, number>();

  /** Render through a glTF camera. three.js does NOT take the aspect from the viewport for these: set it as the spec says. */
  function renderThrough(index: number, w: number, h: number): void {
    const cam = gltfCameras[index];
    if (!cam) throw new Error(`no glTF camera ${index}`);
    if ((cam as PerspectiveCamera).isPerspectiveCamera) {
      // The camera's own aspect is authoritative when the asset authors an aspectRatio (GLTFLoader set it, and a KHR_interactivity write through the
      // three adapter changes it): only an unauthored aspectRatio takes the viewport's, unless a write changed it from what this function (or the loader's default 1) set.
      const p = cam as PerspectiveCamera;
      if (cameraDefs[index]?.perspective?.aspectRatio === undefined && p.aspect === (viewportAspect.get(cam) ?? 1)) {
        p.aspect = w / h;
        viewportAspect.set(cam, p.aspect);
      }
      p.updateProjectionMatrix();
    }
    renderer.render(scene, cam);
    canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1);
  }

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
    hooks.beforeUnload?.();
    if (current) {
      scene.remove(current);
      dispose(current);
    }
    current = root;
    mixer?.stopAllAction();
    mixer = undefined;
    scene.add(root);
    scene.environment = fixed?.env ? environment(fixed.env) : null;
    ambient.intensity = fixed?.env ? 0 : Math.PI * (fixed?.lit?.ambient ?? (fixed?.assetLightsOnly ? 0 : 1));
    sun.intensity = Math.PI * (fixed?.lit?.sun ?? 0);
    if (fixed?.lit) {
      // the light travels along `direction`: it sits at the opposite side of the origin and shines at it
      const d = fixed.lit.direction;
      sun.position.set(-d[0], -d[1], -d[2]).normalize().multiplyScalar(10);
    }
    if (clips.length) {
      mixer = new AnimationMixer(root);
      for (const clip of clips) {
        const a = mixer.clipAction(clip);
        a.setLoop(LoopOnce, 1);
        a.clampWhenFinished = true; // hold the last keyframe after the clip's end
        a.play();
      }
    }
    redraw = draw;
    if (fixed?.assetCamera !== undefined) {
      renderer.setPixelRatio(1);
      renderer.setSize(fixed.width, fixed.height, false);
      renderThrough(fixed.assetCamera, fixed.width, fixed.height);
      redraw = () => renderThrough(fixed.assetCamera!, fixed.width, fixed.height);
      return;
    }
    if (fixed) {
      redraw = () => {
        renderer.render(scene, camera);
        canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1);
      };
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
    draw();
  }

  /** Site rendering: through the selected glTF camera, else the free front camera framed on the model. */
  function draw(): void {
    resize();
    if (selected !== null && gltfCameras[selected]) {
      renderThrough(selected, canvas.width, canvas.height);
      return;
    }
    const root = current!;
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

  let parser: { json: any; associations: Map<unknown, { nodes?: number }> } | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  const raycaster = new Raycaster();
  const parse = (data: ArrayBuffer | string, baseUrl = ""): Promise<Object3D> =>
    new Promise((ok, fail) =>
      loaderFor(data).parse(data, baseUrl, (g) => {
        parser = g.parser as unknown as typeof parser;
        lastGltf = g;
        gltfCameras = g.cameras;
        clips = g.animations;
        cameraDefs = (g.parser.json as { cameras?: typeof cameraDefs }).cameras ?? [];
        ok(g.scene);
      }, fail)
    );
  return {
    async loadUrl(url) {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const isGlb = /\.glb(\?|$)/.test(url);
      show(await parse(isGlb ? await r.arrayBuffer() : await r.text(), url.slice(0, url.lastIndexOf("/") + 1)));
    },
    clear() {
      if (current) scene.remove(current);
      mixer?.stopAllAction();
      mixer = undefined;
      current = undefined;
      gltfCameras = [];
      cameraDefs = [];
      renderer.render(scene, camera);
    },
    render() {
      if (!current) return;
      if (selected !== null && gltfCameras[selected]) renderThrough(selected, canvas.width, canvas.height);
      else { renderer.render(scene, camera); canvas.dataset.rendered = String(Number(canvas.dataset.rendered ?? 0) + 1); }
    },
    activeCamera: () => (selected !== null && gltfCameras[selected] ? gltfCameras[selected] : camera),
    pickAt(px, py) {
      if (!current || !parser) return [];
      const ndc = new Vector2((px / canvas.width) * 2 - 1, -((py / canvas.height) * 2 - 1));
      raycaster.setFromCamera(ndc, camera);
      const nodes = parser.json.nodes ?? [];
      return raycaster.intersectObject(current, true).map((h) => {
        let idx: number | undefined;
        for (let o: Object3D | null = h.object; o && idx === undefined; o = o.parent) idx = parser!.associations.get(o)?.nodes;
        // flags: this node and every ancestor in the glTF node tree (parents found through `children`)
        const parentOf = (i: number): number => nodes.findIndex((n: any) => (n.children ?? []).includes(i)); // eslint-disable-line @typescript-eslint/no-explicit-any
        let selectable = true, hoverable = true;
        for (let i = idx ?? -1; i >= 0; i = parentOf(i)) {
          const e = nodes[i].extensions;
          if (e?.KHR_node_selectability?.selectable === false) selectable = false;
          if (e?.KHR_node_hoverability?.hoverable === false) hoverable = false;
        }
        return { node: idx === undefined ? "?" : (nodes[idx].name ?? `node ${idx}`), selectable, hoverable };
      });
    },
    cameras: () => cameraDefs.map((c, i) => c.name ?? `camera ${i}`),
    setCamera(index) {
      selected = index;
      if (current) draw();
    },
    async loadBytes(bytes, kind, fixed, time, baseUrl) {
      show(await parse(kind === "glb" ? bytes.slice().buffer : new TextDecoder().decode(bytes), baseUrl), fixed);
      if (hooks.afterLoad && lastGltf && current) {
        await hooks.afterLoad(lastGltf, current, () => redraw(), camera);
        redraw();
      }
      if (time !== undefined && mixer) {
        mixer.setTime(time);
        redraw();
      }
    },
    animation() {
      if (!mixer || !clips.length) return undefined;
      const m = mixer;
      return {
        duration: Math.max(...clips.map((c) => c.duration)),
        setTime(t) {
          m.setTime(t);
          redraw();
        }
      };
    }
  };
}
