/**
 * Per-cell graph mutants of the pointer modules: each rewrites the behaviour graph of ONE cell the way a buggy Object Model implementation
 * would evaluate it, so the cell (and only that cell) turns red, and the coverage matrix can credit exactly the pointer templates the cell covers.
 *
 *   set-ignored@<cell>    pointer/set does nothing (answers `err`: the pointer is rewritten to an unresolvable one)   [writable properties]
 *   set-swapped@<cell>    pointer/set answers `out` for a read-only / invalid pointer and `err` otherwise            [read-only properties]
 *   get-invalid@<cell>    pointer/get reports isValid = false with the type default (rewritten to an unresolvable pointer)
 *   set-wrong-property@<cell>  pointer/set writes the sibling property of the same type (translation <-> scale, offset <-> scale, ...)
 */
import catalogue from "../../../coverage/ext-catalogue.json";
import type { Mutant, Params } from "../../types";
import type { CellDef } from "../asset";
import { alsoRunAfter, editGraph, graphOf } from "../mutants";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const access = new Map<string, string>((catalogue.items as { id: string; meta?: { access?: string } }[]).filter((i) => i.id.startsWith("KHR_interactivity/pointer:")).map((i) => [i.id, i.meta?.access ?? ""]));

/** Nodes a cell's chain uses: its flow nodes (from its start-sequence output) and their value dependencies. */
export function cellNodes(g: J, k: number): Set<number> {
  const entry = (g.nodes as J[]).findIndex((n) => n.extras?.cellEntry === k);
  const seen = new Set<number>();
  const stack: number[] = entry < 0 ? [] : [entry];
  while (stack.length) {
    const i = stack.pop()!;
    if (seen.has(i)) continue;
    seen.add(i);
    const n = g.nodes[i];
    for (const f of Object.values<J>(n.flows ?? {})) stack.push(f.node);
    for (const v of Object.values<J>(n.values ?? {})) if (v.node !== undefined) stack.push(v.node);
  }
  return seen;
}

const SIBLING: Record<string, string> = {
  translation: "scale", scale: "translation", offset: "scale", metallicFactor: "roughnessFactor", roughnessFactor: "metallicFactor",
  clearcoatFactor: "clearcoatRoughnessFactor", clearcoatRoughnessFactor: "clearcoatFactor", specularFactor: "anisotropyStrength", specularColorFactor: "sheenColorFactor", sheenColorFactor: "specularColorFactor",
  sheenRoughnessFactor: "clearcoatFactor", iridescenceFactor: "specularFactor", iridescenceIor: "ior", iridescenceThicknessMaximum: "iridescenceThicknessMinimum", iridescenceThicknessMinimum: "iridescenceThicknessMaximum",
  anisotropyStrength: "anisotropyRotation", anisotropyRotation: "anisotropyStrength", ior: "dispersion", dispersion: "ior", transmissionFactor: "thicknessFactor", thicknessFactor: "transmissionFactor",
  attenuationDistance: "thicknessFactor", attenuationColor: "specularColorFactor", emissiveStrength: "alphaCutoff", rotation: "alphaCutoff", alphaCutoff: "metallicFactor", strength: "scale", visible: "selectable", selectable: "visible", hoverable: "visible"
};
const UNRESOLVABLE = "/myProperty";

const opOf = (g: J, n: J) => g.declarations[n.declaration].op as string;
/** Every reference to the `isValid` output of node `i` reads the literal true instead (an engine that never reports an invalid pointer). */
function setIsValidTrue(g: J, i: number): void {
  const t = g.types.findIndex((x: J) => x.signature === "bool");
  for (const n of g.nodes as J[]) for (const [k, v] of Object.entries<J>(n.values ?? {})) if (v.node === i && (v.socket ?? "value") === "isValid") n.values[k] = { type: t, value: [true] };
}
function alsoRun(g: J, k: number, pick: (n: J, op: string, i: number) => boolean, flagOf: () => number | undefined): void {
  const flag = flagOf();
  if (flag === undefined) return;
  const mine = new Set(cellNodes(g, k));
  alsoRunAfter(g, flag, (n, op, i) => mine.has(i) && pick(n, op, i));
}
const pointerOf = (n: J): string | undefined => n.configuration?.pointer?.value?.[0];

function rewriteCell(kind: string, json: J, k: number): void {
  const g = graphOf(json);
  if (kind === "anim-autoplay") {
    // an engine that starts every animation when the graph starts: the cell's flow/setDelay is preceded by an animation/start of its animation
    const mine = cellNodes(g, k);
    editGraph(g, (n, i, e) => {
      if (!mine.has(i) || e.opOf(n) !== "flow/setDelay" || n.extras?.anim === undefined) return undefined;
      const get = e.add({ declaration: e.decl("pointer/get"), configuration: { pointer: { value: [`/animations/${n.extras.anim}`] }, type: { value: [e.type("ref")] } } });
      const start: J = { declaration: e.decl("animation/start"), values: { animation: e.out(get), startTime: e.lit("float", 0), endTime: e.lit("float", 5), speed: e.lit("float", 1) } };
      const sIdx = e.add(start);
      const kept = e.keep(n);
      start.flows = { out: { node: kept, socket: "in", _new: true } };
      return sIdx;
    });
    return;
  }
  if (kind === "camera-partial-nan" || kind === "camera-both-projections") {
    // an engine that reports the active camera inconsistently: the values are constants, so the violation does not depend on whether the engine provides a camera
    const mine = cellNodes(g, k);
    editGraph(g, (n, i, e) => {
      const p = e.opOf(n) === "pointer/get" && mine.has(i) ? pointerOf(n) : undefined;
      const m = p ? /^\/extensions\/KHR_interactivity\/activeCamera\/(position|rotation|(?:perspective|orthographic)\/(\w+))$/.exec(p) : null;
      if (!m) return undefined;
      const nan = e.out(e.add({ declaration: e.decl("math/NaN") }));
      const num = (x: number) => e.lit("float", x);
      if (kind === "camera-both-projections") {
        if (m[2]) e.redirect(i, "value", num(1));
      } else if (m[1] === "position") e.redirect(i, "value", e.out(e.op("math/combine3", { a: nan, b: num(0), c: num(0) })));
      else if (m[1] === "rotation") e.redirect(i, "value", e.out(e.op("math/combine4", { a: nan, b: num(0), c: num(0), d: num(1) })));
      else e.redirect(i, "value", m[2] === "yfov" || m[2] === "ymag" ? nan : num(1));
      return undefined;
    });
    return;
  }
  if (kind === "anim-get-stale" || kind === "anim-write-sticks") {
    const mine = cellNodes(g, k);
    editGraph(g, (n, i, e) => {
      const role = n.extras?.sem;
      if (!mine.has(i) || e.opOf(n) !== "pointer/get") return undefined;
      if (kind === "anim-get-stale" && role === "anim-get") {
        // a get that returns the animation state of the PREVIOUS update: one tick (1/60 s) of the 0 -> 1 over 1 s animation behind
        const kept = e.keep(n);
        e.redirect(i, "value", e.out(e.op("math/sub", { a: e.out(kept), b: e.lit("float", 1 / 60) })));
        return kept;
      }
      if (kind === "anim-write-sticks" && role === "anim-again") {
        const kept = e.keep(n);
        e.redirect(i, "value", e.lit("float", 0.77)); // the pointer/set detached the property from the animation: it keeps the written value
        return kept;
      }
      return undefined;
    });
    return;
  }
  if (kind === "anim-restart-fires-first-done" || kind === "anim-stop-fires-done") {
    const starts = [...cellNodes(g, k)].filter((i) => opOf(g, g.nodes[i]) === "animation/start").sort((a, b) => a - b);
    const done = (): number | undefined => { const st = starts.find((i) => g.nodes[i].flows?.done); return st === undefined ? undefined : g.nodes[st].flows.done.node; };
    alsoRun(g, k, (_n, op, i) => (kind === "anim-restart-fires-first-done" ? i === starts[1] : op === "animation/stop"), done);
    return;
  }
  const ids = cellNodes(g, k);
  for (const i of ids) {
    const n = g.nodes[i];
    const op = opOf(g, n);
    if (kind === "get-invalid" && op === "pointer/get") n.configuration.pointer.value[0] = UNRESOLVABLE;
    else if (kind === "anim-state-after-set" && op === "pointer/set") {
      // the animation state is applied after the write: the write has no lasting effect (the node still answers `out`)
      let d = g.declarations.findIndex((x: J) => x.op === "flow/sequence");
      if (d < 0) d = g.declarations.push({ op: "flow/sequence" }) - 1;
      n.declaration = d;
      n.flows = n.flows?.out ? { "00": n.flows.out } : {};
      delete n.values;
      delete n.configuration;
    }
    else if (kind === "set-ignored" && (op === "pointer/set" || op === "pointer/interpolate")) n.configuration.pointer.value[0] = UNRESOLVABLE;
    else if (kind === "slerp-as-nlerp" && op === "pointer/interpolate" && pointerOf(n)?.endsWith("/rotation")) { n.values.p1.value = [1 / 3, 0.17]; n.values.p2.value = [2 / 3, 0.83]; }
    else if (kind === "easing-linear" && op === "pointer/interpolate") { n.values.p1.value = [1 / 3, 1 / 3]; n.values.p2.value = [2 / 3, 2 / 3]; }
    else if (kind === "duration-halved" && op === "pointer/interpolate") n.values.duration.value[0] = n.values.duration.value[0] / 2;
    else if (kind === "never-done" && op === "pointer/interpolate" && n.flows) delete n.flows.done;
    else if (kind === "anim-start-refused" && op === "animation/start") n.values.animation = { type: g.types.findIndex((t: J) => t.signature === "ref") };
    else if (kind === "anim-speed-halved" && op === "animation/start" && n.values.speed.value) n.values.speed.value[0] = n.values.speed.value[0] / 2;
    else if (kind === "anim-never-done" && op === "animation/start" && n.flows) delete n.flows.done;
    else if (kind === "anim-stop-ignored" && op === "animation/stop") n.values.animation = { type: g.types.findIndex((t: J) => t.signature === "ref") };
    else if (kind === "anim-stopAt-late" && op === "animation/stopAt" && n.values.stopTime.value) n.values.stopTime.value[0] = 100;
    else if (kind === "anim-reverse-ignored" && op === "animation/start" && n.values.startTime.value && n.values.endTime.value && n.values.startTime.value[0] > n.values.endTime.value[0]) [n.values.startTime.value[0], n.values.endTime.value[0]] = [n.values.endTime.value[0], n.values.startTime.value[0]];
    else if (kind === "anim-loop-clamped" && op === "animation/start" && n.values.endTime.node !== undefined && opOf(g, g.nodes[n.values.endTime.node]) === "math/Inf") n.values.endTime = { type: g.types.findIndex((t: J) => t.signature === "float"), value: [1] };
    else if (kind === "anim-stopAt-no-done" && op === "animation/stopAt" && n.flows) delete n.flows.done;
    else if (kind === "anim-stopAt-nan-accepted" && op === "animation/stopAt" && n.values.stopTime.node !== undefined && opOf(g, g.nodes[n.values.stopTime.node]) === "math/NaN") n.values.stopTime = { type: g.types.findIndex((t: J) => t.signature === "float"), value: [1] };
    else if (kind === "isvalid-always" && op === "pointer/get") setIsValidTrue(g, i);
    else if (kind === "anim-err-swapped" && op.startsWith("animation/") && n.flows) { const { out, err } = n.flows; delete n.flows.out; delete n.flows.err; if (err) n.flows.out = err; if (out) n.flows.err = out; }
    else if (kind === "set-swapped" && (op === "pointer/set" || op === "pointer/interpolate") && n.flows) { const { out, err } = n.flows; delete n.flows.out; delete n.flows.err; if (err) n.flows.out = err; if (out) n.flows.err = out; }
    else if (kind === "set-wrong-property" && (op === "pointer/set" || op === "pointer/interpolate")) {
      const p = pointerOf(n);
      const last = p?.split("/").pop();
      if (p && last && SIBLING[last]) n.configuration.pointer.value[0] = p.slice(0, p.length - last.length) + SIBLING[last];
    }
  }
}

/** Behaviour ids (slugs) a kind of rewrite isolates (a cell has to carry the id, see BEHAVIOUR_RULES in module.ts). */
const KIND_BEHAVIOURS: Record<string, string[]> = {
  "anim-state-after-set": ["pointer-animated-state-first"], "anim-get-stale": ["pointer-animated-state-first"], "anim-write-sticks": ["pointer-animated-state-first"],
  "camera-partial-nan": ["active-camera-nan-when-unavailable"], "camera-both-projections": ["active-camera-nan-when-unavailable"],
  "slerp-as-nlerp": ["pointer-interpolate-slerp-quaternion"],
  "get-invalid": ["animation-state-pointers", "asset-capability-version", "asset-capability-extensions", "limits-pointers-min-one", "delay-and-event-ref-pointers", "pointer-node-global-matrix"],
  "isvalid-always": ["pointer-get-isvalid", "pointer-get-weights-array"],
  "set-swapped": ["pointer-set-errors", "pointer-get-weights-array"],
  "anim-never-done": ["animation-done-flow"],
  "anim-speed-halved": ["animation-direction-and-speed"],
  "anim-reverse-ignored": ["animation-direction-and-speed"],
  "anim-loop-clamped": ["animation-timeline-mapping", "animation-direction-and-speed"],
  "anim-stop-ignored": ["animation-stop-keeps-values"],
  "anim-stop-fires-done": ["animation-stop-keeps-values"],
  "anim-stopAt-late": ["animation-stopat-scheduling"],
  "anim-stopAt-no-done": ["animation-stopat-scheduling"],
  "anim-err-swapped": ["animation-start-arguments"],
  "anim-stopAt-nan-accepted": ["animation-stopat-nan-err"],
  "anim-restart-fires-first-done": ["animation-restart-no-done"],
  "anim-autoplay": ["animations-not-autoplay"]
};

/** The mutants for the cells of a pointer module (one set of a chunked module per `set` value). */
export function ptrMutants(setCells: (p: Params) => CellDef[], sets: string[]): Mutant[] {
  const out: Mutant[] = [];
  // Render cost: one mutant per kind and asset (it rewrites every applicable cell at once), not one per cell.
  const agg = new Map<string, { kind: string; set: string; desc: string; covers: Set<string>; cells: number[] }>();
  for (const s of sets) {
    setCells({ set: s }).forEach((c, k) => {
      const ptrs = c.covers.filter((x) => x.startsWith("KHR_interactivity/pointer:"));
      if (!ptrs.length && !c.covers.some((x) => x.includes("/behaviour."))) return;
      const writable = ptrs.some((x) => access.get(x) === "rw");
      const base = [...ptrs, "KHR_interactivity/node:pointer/get", "KHR_interactivity/node:pointer/get.config:pointer", "KHR_interactivity/node:pointer/get.config:type"];
      const setIds = c.id.startsWith("pointer/interpolate") ? ["KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"] : ["KHR_interactivity/node:pointer/set", "KHR_interactivity/node:pointer/set.config:pointer", "KHR_interactivity/node:pointer/set.config:type"];
      const isInterp = c.id.startsWith("pointer/interpolate ");
      const isAnim = c.id.startsWith("animation") || c.id.startsWith("KHR_animation_pointer");
      const has = (id: string) => c.covers.includes(`KHR_interactivity/node:${id}`);
      const isErrInterp = c.id === "pointer/interpolate err";
      const isValidCell = isAnim || c.id.startsWith("isValid") || c.id === "template parameters" || c.id.startsWith("pointer/set err") || isErrInterp;
      const kinds: { kind: string; desc: string; covers: string[] }[] = [];
      if (!isErrInterp) kinds.push({ kind: "get-invalid", desc: "pointer/get of this cell's pointers reports isValid = false (value = type default)", covers: base });
      if (!isValidCell && writable) {
        kinds.push({ kind: "set-ignored", desc: "pointer/set of this cell's writable pointers does nothing (answers err)", covers: [...ptrs, ...setIds] });
        if (ptrs.some((x) => access.get(x) === "rw" && SIBLING[x.split("/").pop()!]))
          kinds.push({ kind: "set-wrong-property", desc: "pointer/set writes the sibling property of the same type (translation <-> scale, offset <-> scale, ...)", covers: [...ptrs, ...setIds] });
      }
      if (isAnim) {
        const AN = (ops: string[]) => ops.flatMap((o) => [`KHR_interactivity/node:${o}`]);
        if (c.id === "animation err flows") {
          kinds.push({ kind: "anim-err-swapped", desc: "animation/start, stop and stopAt answer out for invalid input instead of err", covers: AN(["animation/start", "animation/stop", "animation/stopAt"]) });
          kinds.push({ kind: "anim-stopAt-nan-accepted", desc: "animation/stopAt accepts a NaN stop time (answers out instead of err)", covers: AN(["animation/stopAt"]) });
        } else {
          if (has("animation/start") && c.id !== "KHR_animation_pointer state before get and set") {
            kinds.push({ kind: "anim-start-refused", desc: "animation/start refuses the animation (err): it never plays", covers: [...ptrs, ...AN(["animation/start"])] });
            kinds.push({ kind: "anim-speed-halved", desc: "animation/start plays at half the requested speed", covers: [...ptrs, ...AN(["animation/start"])] });
            kinds.push({ kind: "anim-never-done", desc: "animation/start never activates its done flow", covers: [...ptrs, ...AN(["animation/start"])] });
            if (c.id === "animation/start reverse") kinds.push({ kind: "anim-reverse-ignored", desc: "animation/start plays forward although startTime > endTime", covers: AN(["animation/start"]) });
            if (c.id === "animation/start loop, stop") kinds.push({ kind: "anim-loop-clamped", desc: "animation/start with endTime = Infinity plays to time 1 once instead of looping", covers: AN(["animation/start"]) });
            if (c.id === "animation/start restart") kinds.push({ kind: "anim-restart-fires-first-done", desc: "restarting a playing animation also activates the replaced entry's done flow", covers: AN(["animation/start"]) });
          }
          if (has("animation/stop")) {
            kinds.push({ kind: "anim-stop-ignored", desc: "animation/stop does nothing (err)", covers: [...ptrs, ...AN(["animation/stop"])] });
            kinds.push({ kind: "anim-stop-fires-done", desc: "animation/stop also activates the start's done flow", covers: AN(["animation/stop"]) });
          }
          if (has("animation/stopAt")) {
            kinds.push({ kind: "anim-stopAt-late", desc: "animation/stopAt stops far too late", covers: [...ptrs, ...AN(["animation/stopAt"])] });
            kinds.push({ kind: "anim-stopAt-no-done", desc: "animation/stopAt never activates its done flow", covers: AN(["animation/stopAt"]) });
          }
        }
      }
      if (c.id === "KHR_animation_pointer state before get and set") {
        const claim = [...ptrs, ...setIds];
        kinds.push({ kind: "anim-state-after-set", desc: "the animation state is applied after pointer/set: the write is overwritten before it can be read back", covers: claim });
        kinds.push({ kind: "anim-get-stale", desc: "pointer/get returns the animation state of the previous update (one tick behind the playhead)", covers: ptrs });
        kinds.push({ kind: "anim-write-sticks", desc: "a pointer/set detaches the property from the active animation: it keeps the written value", covers: claim });
      }
      if (c.id === "animation not autoplayed") kinds.push({ kind: "anim-autoplay", desc: "every glTF animation starts playing when the graph starts (the engine autoplays animations of an asset with a behaviour graph)", covers: ["KHR_interactivity/node:animation/start"] });
      if (c.id.startsWith("activeCamera/")) {
        kinds.push({ kind: "camera-partial-nan", desc: "the active camera is reported with some components NaN and others real (position (NaN, 0, 0), rotation (NaN, 0, 0, 1), one projection value NaN)", covers: ptrs });
        if (c.id !== "activeCamera/position, rotation") kinds.push({ kind: "camera-both-projections", desc: "the active camera is reported with a perspective and an orthographic projection at the same time", covers: ptrs });
      }
      if (c.id.startsWith("isValid ") || c.id === "template parameters" || c.id === "/nodes/{}/weights.length") kinds.push({ kind: "isvalid-always", desc: "pointer/get reports isValid = true for every pointer (invalid ones keep their default value)", covers: ["KHR_interactivity/node:pointer/get", "KHR_interactivity/node:pointer/get.config:pointer"] });
      if (c.id.startsWith("pointer/set err")) kinds.push({ kind: "set-swapped", desc: "pointer/set answers out for invalid pointers instead of err", covers: [...ptrs, ...setIds] });
      if (isErrInterp) kinds.push({ kind: "set-swapped", desc: "pointer/interpolate answers out for invalid inputs instead of err", covers: [...ptrs, "KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"] });
      if (isInterp && !isErrInterp) {
        const ic = ["KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"];
        kinds.push({ kind: "duration-halved", desc: "pointer/interpolate runs twice as fast (done early, progress ahead of the easing)", covers: [...ptrs, ...ic] });
        kinds.push({ kind: "never-done", desc: "pointer/interpolate never activates its done flow", covers: [...ptrs, ...ic] });
        if (c.id === "pointer/interpolate rotation slerp linear") kinds.push({ kind: "slerp-as-nlerp", desc: "the rotation is interpolated component-wise and normalised (nlerp: the angle follows an S-shaped warp of the progress, emulated with the control points (1/3, 0.17), (2/3, 0.83) of the linear easing)", covers: [...ptrs, ...ic] });
        if (!c.id.endsWith(" linear")) kinds.push({ kind: "easing-linear", desc: "pointer/interpolate ignores the control points (linear easing)", covers: [...ptrs, ...ic] });
      }
      // the reference interpreter already lets a write to these read-only pointers succeed (tests/interactivity.test.ts KNOWN_INTERPRETER_DEVIATIONS): the mutant cannot flip them headlessly
      if (!isValidCell && !writable && c.id !== "/materials/{}/doubleSided" && c.id !== "/nodes/{}/matrix") kinds.push({ kind: "set-swapped", desc: "pointer/set of a read-only pointer answers out instead of err", covers: [...ptrs, ...setIds] });
      for (const m of kinds) {
        // behaviour claims (ext-behaviours-interactivity.ts): only the ones this kind of rewrite isolates, on the cells that carry them
        for (const b of KIND_BEHAVIOURS[m.kind] ?? []) if (c.covers.includes(`KHR_interactivity/behaviour.${b}`)) m.covers.push(`KHR_interactivity/behaviour.${b}`);
        const key = `${m.kind}|${s}`;
        const e = agg.get(key) ?? { kind: m.kind, set: s, desc: m.desc, covers: new Set<string>(), cells: [] };
        for (const x of m.covers) e.covers.add(x);
        e.cells.push(k);
        agg.set(key, e);
      }
    });
  }
  for (const e of agg.values()) {
    const id = `${e.kind}@all-${e.set}`;
    out.push({
      id, description: `${e.desc} (in ${e.cells.length} cells at once)`, covers: [...e.covers],
      mutate: (p: Params) => ({ ...p, mutant: id }),
      appliesTo: (p: Params) => String(p.set) === e.set,
      rewrite: (json: J) => { for (const k of e.cells) rewriteCell(e.kind, json, k); }
    });
  }
  return out;
}
