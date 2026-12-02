/** Viewer selector + side-by-side grid shared by the index and generate pages. */
import { cameraNames } from "./gltfCameras";
import { createViewer, VIEWERS, type Viewer, type ViewerId } from "./types";

const STORAGE_KEY = "gltf-cts.viewers";
const ALL = VIEWERS.map((v) => v.id);

const parseIds = (s: string | null | undefined): ViewerId[] | undefined => {
  if (s === null || s === undefined) return undefined;
  const wanted = s.split(",").map((x) => x.trim());
  return ALL.filter((id) => wanted.includes(id));
};

/** Selection precedence: ?viewers= in the URL, then localStorage, then the page default. */
export function initialSelection(fallback: ViewerId[]): ViewerId[] {
  const fromUrl = parseIds(new URLSearchParams(location.search).get("viewers"));
  if (fromUrl) return fromUrl;
  try {
    const fromStore = parseIds(localStorage.getItem(STORAGE_KEY));
    if (fromStore) return fromStore;
  } catch { /* storage unavailable: use the default */ }
  return fallback;
}

interface Cell {
  id: ViewerId;
  root: HTMLElement;
  stage: HTMLElement;
  title: HTMLElement;
  error: HTMLElement;
  viewer?: Viewer;
  ready?: Promise<Viewer>;
  /** Loads into one engine never overlap. */
  chain: Promise<void>;
}

export interface Model {
  bytes: Uint8Array;
  kind: "glb" | "gltf";
  /** Camera tests: the glTF camera to render through by default and the viewport size the oracle assumes (the stage takes its aspect ratio). */
  assetCamera?: number;
  viewport?: { width: number; height: number };
}

export interface ViewerPanel {
  selection(): ViewerId[];
  /** Load into every selected viewer; resolves when all have finished (successfully or not). */
  show(model: Model): Promise<void>;
  /** Clear every viewer's model. */
  clear(): void;
  /** Called whenever the user changes the selection (after the URL/localStorage are updated). */
  onSelectionChange?: () => void;
}

export function createViewerPanel(host: HTMLElement, fallback: ViewerId[]): ViewerPanel {
  let selected = new Set<ViewerId>(initialSelection(fallback));
  let model: Model | undefined;
  let seq = 0;
  const cells = new Map<ViewerId, Cell>();

  const bar = document.createElement("div");
  bar.className = "vbar";
  const grid = document.createElement("div");
  grid.className = "vgrid";
  host.append(bar, grid);

  const boxes = new Map<ViewerId, HTMLInputElement>();
  const mk = (label: string, onchange: (c: boolean) => void, title?: string): { wrap: HTMLLabelElement; box: HTMLInputElement } => {
    const wrap = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.onchange = () => onchange(box.checked);
    wrap.append(box, ` ${label}`);
    if (title) wrap.title = title;
    return { wrap, box };
  };
  const strong = document.createElement("b");
  strong.textContent = "Viewers: ";
  bar.append(strong);
  for (const v of VIEWERS) {
    const { wrap, box } = mk(v.label, (c) => { c ? selected.add(v.id) : selected.delete(v.id); apply(true); });
    box.dataset.viewer = v.id;
    boxes.set(v.id, box);
    bar.append(wrap);
  }
  const all = mk("Compare all", (c) => { selected = new Set(c ? ALL : []); apply(true); });
  all.box.id = "compare-all";
  bar.append(all.wrap);
  // Camera selector: the free camera (each viewer's own framing) or one of the asset's glTF cameras.
  const camLabel = document.createElement("label");
  camLabel.title = "Camera tests only mean something when seen through the asset's own camera. model-viewer cannot render through a glTF camera.";
  const camSelect = document.createElement("select");
  camSelect.id = "camera-select";
  camLabel.append("Camera: ", camSelect);
  camLabel.hidden = true;
  bar.append(camLabel);
  let cameraSel: number | null = null;
  const camNote = document.createElement("span");
  camNote.className = "cam-note";
  bar.append(camNote);
  camSelect.onchange = () => {
    cameraSel = camSelect.value === "" ? null : Number(camSelect.value);
    void applyCameraAll();
  };

  function persist(): void {
    const ids = ALL.filter((id) => selected.has(id));
    try { localStorage.setItem(STORAGE_KEY, ids.join(",")); } catch { /* ignore */ }
    const u = new URL(location.href);
    u.searchParams.set("viewers", ids.join(","));
    history.replaceState(null, "", u);
  }

  function cell(id: ViewerId): Cell {
    let c = cells.get(id);
    if (c) return c;
    const info = VIEWERS.find((v) => v.id === id)!;
    const root = document.createElement("figure");
    root.className = "vcell";
    root.dataset.viewer = id;
    root.dataset.state = "idle";
    const title = document.createElement("figcaption");
    title.innerHTML = "";
    const name = document.createElement("b");
    name.textContent = info.label;
    title.append(name);
    const stage = document.createElement("div");
    stage.className = "vstage";
    const error = document.createElement("div");
    error.className = "error";
    error.hidden = true;
    root.append(title, stage, error);
    c = { id, root, stage, title, error, chain: Promise.resolve() };
    cells.set(id, c);
    return c;
  }

  function setCaption(c: Cell, v?: Viewer): void {
    const info = VIEWERS.find((x) => x.id === c.id)!;
    c.title.replaceChildren();
    const b = document.createElement("b");
    b.textContent = info.label;
    c.title.append(b);
    if (v) {
      const ver = document.createElement("span");
      ver.className = "ver";
      ver.textContent = ` ${v.version}`;
      c.title.append(ver);
      c.title.title = v.note;
    }
  }

  /** Stage aspect: the viewport the oracle assumes while a glTF camera is selected, else square. */
  function applyStageShape(): void {
    const vp = model?.viewport;
    for (const c of cells.values()) {
      if (vp && cameraSel !== null) {
        c.stage.style.aspectRatio = `${vp.width} / ${vp.height}`;
        c.stage.style.maxWidth = `${Math.round(Math.min(420, 420 * (vp.width / vp.height)))}px`;
      } else {
        c.stage.style.aspectRatio = "";
        c.stage.style.maxWidth = "";
      }
    }
  }
  async function applyCamera(c: Cell): Promise<void> {
    const v = c.viewer;
    if (!v) return;
    if (v.setCamera) await v.setCamera(cameraSel);
  }
  async function applyCameraAll(): Promise<void> {
    applyStageShape();
    await Promise.all([...cells.values()].map((c) => applyCamera(c)));
    const noCam = [...cells.values()].filter((c) => c.viewer && !c.viewer.setCamera).map((c) => c.viewer!.label);
    camNote.textContent = cameraSel !== null && noCam.length ? ` ${noCam.join(", ")}: cannot render through a glTF camera (free camera shown)` : "";
  }
  /** Fill the camera select for a new model; default = the test's assetCamera, else the free camera. */
  function syncCameraList(m: Model): void {
    const names = cameraNames(m.bytes, m.kind);
    camSelect.replaceChildren(new Option("free camera", ""), ...names.map((n, i) => new Option(`glTF camera ${n}`, String(i))));
    camLabel.hidden = names.length === 0;
    cameraSel = m.assetCamera !== undefined && m.assetCamera < names.length ? m.assetCamera : null;
    camSelect.value = cameraSel === null ? "" : String(cameraSel);
  }

  function setState(c: Cell, state: "idle" | "loading" | "ok" | "error", msg?: string): void {
    c.root.dataset.state = state;
    c.error.hidden = state !== "error";
    c.error.textContent = state === "error" ? msg ?? "failed" : "";
  }

  function ensure(c: Cell): Promise<Viewer> {
    c.ready ??= (async () => {
      const v = await createViewer(c.id);
      await v.mount(c.stage);
      c.viewer = v;
      setCaption(c, v);
      return v;
    })();
    return c.ready;
  }

  function loadInto(c: Cell, m: Model, my: number): Promise<void> {
    setState(c, "loading");
    c.chain = c.chain.then(() => (my === seq ? loadNow(c, m, my) : undefined));
    return c.chain;
  }

  async function loadNow(c: Cell, m: Model, my: number): Promise<void> {
    try {
      const v = await ensure(c);
      applyStageShape();
      await v.load(m.bytes, m.kind);
      if (my === seq) await applyCameraAll();
      if (my === seq) setState(c, "ok");
    } catch (e) {
      // A failed load leaves the previous model on screen in some engines: clear it so the error is unambiguous.
      try { c.viewer?.clear(); } catch { /* ignore */ }
      if (my === seq) setState(c, "error", e instanceof Error ? e.message || String(e) : String(e));
      // A viewer that failed to even mount is retried on the next load.
      if (!c.viewer) c.ready = undefined;
    }
  }

  function apply(user: boolean): void {
    for (const [id, box] of boxes) box.checked = selected.has(id);
    all.box.checked = selected.size === ALL.length;
    for (const [id, c] of cells) {
      if (!selected.has(id)) {
        c.viewer?.dispose();
        c.root.remove();
        cells.delete(id);
      }
    }
    for (const id of ALL.filter((x) => selected.has(x))) {
      const c = cell(id);
      setCaption(c, c.viewer);
      grid.append(c.root);
    }
    if (user) {
      persist();
      panel.onSelectionChange?.();
      if (model) void panel.show(model);
    }
  }

  const panel: ViewerPanel = {
    selection: () => ALL.filter((id) => selected.has(id)),
    async show(m) {
      model = m;
      syncCameraList(m);
      const my = ++seq;
      await Promise.all([...cells.values()].map((c) => loadInto(c, m, my)));
    },
    clear() {
      model = undefined;
      seq++;
      for (const c of cells.values()) { try { c.viewer?.clear(); } catch { /* ignore */ } setState(c, "idle"); }
    }
  };
  apply(false);
  return panel;
}
