/** Viewer selector + side-by-side grid shared by the index and generate pages. */
import { cameraNames, hasInteractivity } from "./gltfCameras";
import { createViewer, VIEWERS, type InputScript, type Viewer, type ViewerId } from "./types";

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
  inter: { row: HTMLElement; play: HTMLButtonElement; stop: HTMLButtonElement; restart: HTMLButtonElement; status: HTMLElement };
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
  /** Scripted pointer input of the test: replayed on every load / restart, like the CI harness does. */
  script?: InputScript;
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

  // Animation transport: one clock for every viewer. Shown only when a loaded viewer reports animations.
  const transport = document.createElement("div");
  transport.className = "vanim";
  transport.hidden = true;
  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "vplay";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.step = "0.001";
  slider.className = "vtime";
  slider.setAttribute("aria-label", "animation time");
  const timeText = document.createElement("span");
  timeText.className = "vtimetext";
  const loopLabel = document.createElement("label");
  const loopBox = document.createElement("input");
  loopBox.type = "checkbox";
  loopBox.checked = true;
  loopLabel.append(loopBox, " loop");
  const speed = document.createElement("select");
  speed.className = "vspeed";
  for (const v of [0.25, 0.5, 1, 2]) speed.append(new Option(`${v}x`, String(v), false, v === 1));
  transport.append(playBtn, slider, timeText, loopLabel, speed);
  host.insertBefore(transport, grid);
  const clock = { t: 0, duration: 0, playing: true, last: 0, raf: 0 };
  const shownTime = () => { slider.value = String(clock.t); timeText.textContent = `${clock.t.toFixed(2)} / ${clock.duration.toFixed(2)} s`; playBtn.textContent = clock.playing ? "Pause" : "Play"; };
  const scrub = (): void => {
    for (const c of cells.values()) {
      try { void Promise.resolve(c.viewer?.animation?.()?.setTime(clock.t)).catch(() => undefined); } catch { /* an engine that cannot scrub keeps its pose */ }
    }
    shownTime();
  };
  const tick = (now: number): void => {
    clock.raf = 0;
    if (!clock.playing || !clock.duration) return;
    const dt = Math.min(0.1, (now - clock.last) / 1000) * Number(speed.value);
    clock.last = now;
    clock.t += dt;
    if (clock.t >= clock.duration) {
      if (loopBox.checked) clock.t %= clock.duration;
      else { clock.t = clock.duration; clock.playing = false; }
    }
    scrub();
    if (clock.playing) clock.raf = requestAnimationFrame(tick);
  };
  const run = (): void => {
    if (clock.playing && !clock.raf && clock.duration) { clock.last = performance.now(); clock.raf = requestAnimationFrame(tick); }
  };
  playBtn.onclick = () => {
    clock.playing = !clock.playing;
    if (clock.playing && !loopBox.checked && clock.t >= clock.duration) clock.t = 0;
    shownTime();
    run();
  };
  slider.oninput = () => { clock.t = Number(slider.value); scrub(); };
  /** After every load: find the animation length, rewind, show / hide the transport. */
  const syncAnimation = (): void => {
    cancelAnimationFrame(clock.raf);
    clock.raf = 0;
    clock.duration = Math.max(0, ...[...cells.values()].map((c) => c.viewer?.animation?.()?.duration ?? 0));
    transport.hidden = clock.duration <= 0;
    slider.max = String(clock.duration);
    clock.t = 0;
    if (clock.duration > 0) { scrub(); run(); }
  };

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
    const row = document.createElement("div");
    row.className = "vinter";
    row.hidden = true;
    const btn = (label: string, cls: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.onclick = run;
      return b;
    };
    const status = document.createElement("span");
    status.className = "vinterstatus";
    status.setAttribute("aria-live", "off");
    const inter = {
      row, status,
      play: btn("Play", "vi-play", () => c!.viewer?.interactivity?.play()),
      stop: btn("Stop", "vi-stop", () => c!.viewer?.interactivity?.stop()),
      restart: btn("Restart", "vi-restart", () => restartCell(c!))
    };
    row.append(inter.play, inter.stop, inter.restart, status);
    root.append(title, stage, row, error);
    c = { id, root, stage, title, error, inter, chain: Promise.resolve() };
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

  // KHR_interactivity run controls (state machine: ViewerInteractivity in types.ts). Shown only for assets with extensions.KHR_interactivity.
  let interactive = false;
  /** `?autoplay=0`: load interactive assets stopped in their start state (red X), so Play shows the graph run. */
  const autoplay = new URLSearchParams(location.search).get("autoplay") !== "0";
  function restartCell(c: Cell): void {
    c.chain = c.chain.then(async () => {
      try {
        await c.viewer?.interactivity?.restart();
        if (model?.script) c.viewer?.interactivity?.script?.(model.script);
        await applyCamera(c);
        setState(c, "ok");
      }
      catch (e) { try { c.viewer?.clear(); } catch { /* ignore */ } setState(c, "error", e instanceof Error ? e.message || String(e) : String(e)); }
      refreshInteractivity();
    });
  }
  function refreshInteractivity(): void {
    for (const c of cells.values()) {
      const { row, play, stop, restart, status } = c.inter;
      row.hidden = !interactive;
      if (!interactive) { delete c.root.dataset.interactivity; continue; }
      const v = c.viewer;
      const run = v?.interactivity;
      const off = (reason: string, text: string): void => {
        for (const b of [play, stop, restart]) { b.disabled = true; b.title = reason; }
        status.textContent = text;
        status.title = reason;
      };
      if (v?.interactivityUnsupported) { off(v.interactivityUnsupported, "not supported"); c.root.dataset.interactivity = "unsupported"; }
      else if (!run) { off(c.root.dataset.state === "error" ? "the asset failed to load in this viewer" : "waiting for the asset to load", c.root.dataset.state === "error" ? "not loaded" : "loading"); c.root.dataset.interactivity = "none"; }
      else {
        play.disabled = run.state === "running";
        stop.disabled = run.state === "stopped";
        restart.disabled = false;
        play.title = "Start the graph, or resume it where Stop left it";
        stop.title = "Freeze the graph, its delays and animations (the scene keeps its current state)";
        restart.title = "Reload the asset (start state, red X again) and run the graph from the beginning";
        status.textContent = run.error ? `graph error at t=${run.time.toFixed(1)}s` : `${run.state} t=${run.time.toFixed(1)}s`;
        status.title = run.error ? `The engine threw while running the graph: ${run.error}` : run.input;
        c.root.dataset.interactivity = run.error ? "error" : run.state;
      }
    }
    const act = (f: (i: NonNullable<Viewer["interactivity"]>) => void): void => { for (const c of cells.values()) { const i = c.viewer?.interactivity; if (i) f(i); } };
    allRow.hidden = !interactive;
    allPlay.onclick = () => act((i) => i.play());
    allStop.onclick = () => act((i) => i.stop());
    allRestart.onclick = () => { for (const c of cells.values()) if (c.viewer?.interactivity) restartCell(c); };
  }
  const allRow = document.createElement("div");
  allRow.className = "vinterall";
  allRow.hidden = true;
  const mkAll = (label: string, cls: string): HTMLButtonElement => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label; return b; };
  const allPlay = mkAll("Play all", "vi-play-all");
  const allStop = mkAll("Stop all", "vi-stop-all");
  const allRestart = mkAll("Restart all", "vi-restart-all");
  const allLabel = document.createElement("b");
  allLabel.textContent = "KHR_interactivity: ";
  allRow.append(allLabel, allPlay, allStop, allRestart);
  host.insertBefore(allRow, grid);
  setInterval(() => { if (interactive) refreshInteractivity(); }, 100);

  function setState(c: Cell, state: "idle" | "loading" | "ok" | "error", msg?: string): void {
    c.root.dataset.state = state;
    c.error.hidden = state !== "error";
    c.error.textContent = state === "error" ? msg ?? "failed" : "";
  }

  function ensure(c: Cell): Promise<Viewer> {
    c.ready ??= (async () => {
      const v = await createViewer(c.id);
      await v.mount(c.stage);
      v.onInteractivityChange = () => refreshInteractivity();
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
      await v.load(m.bytes, m.kind, { autoplay });
      if (m.script) v.interactivity?.script?.(m.script);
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
      interactive = hasInteractivity(m.bytes, m.kind);
      refreshInteractivity();
      syncCameraList(m);
      const my = ++seq;
      await Promise.all([...cells.values()].map((c) => loadInto(c, m, my)));
      if (my === seq) syncAnimation();
    },
    clear() {
      model = undefined;
      interactive = false;
      refreshInteractivity();
      seq++;
      cancelAnimationFrame(clock.raf);
      clock.raf = 0;
      transport.hidden = true;
      for (const c of cells.values()) { try { c.viewer?.clear(); } catch { /* ignore */ } setState(c, "idle"); }
    }
  };
  apply(false);
  return panel;
}
