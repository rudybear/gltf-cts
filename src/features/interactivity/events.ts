/**
 * Interaction events (KHR_node_selectability / KHR_node_hoverability READMEs "Interaction with KHR_interactivity", Specification.adoc l.4504-4547
 * event/stopPropagation): event/onSelect, event/onHoverIn, event/onHoverOut with their outputs (selectedNode / hoveredNode, controllerIndex,
 * selectionPoint, selectionRayOrigin, event), the bubbling order up the node hierarchy, event/stopPropagation (stopImmediate false / true),
 * handlers with the same configuration, an invalid nodeIndex, and selectable / hoverable = false (on the node, on an ancestor, an unselectable quad in
 * front of a selectable one), also toggled at run time through the Object Model pointers.
 *
 * Input: the module's `input` script (RenderRequest.input) moves / clicks over the tiles at fake-clock times; every cell has its own time window.
 * Each target is a quad of the cell (the red X plate stays behind it, unselectable and unhoverable, like the green check plate that appears on pass).
 * The cell graph logs what happened (order digits, counters) and checks it inside the graph; the green check appears only when the engine delivered
 * the events exactly as specified.
 */
import type { Doc } from "../../builder/doc";
import { LAYER_DZ } from "../../cell/cell";
import { fitCamera, imageSize, projectPoint } from "../../oracle/frontview";
import type { Box } from "../../oracle/types";
import { X_LAYER } from "../geom/common";
import type { InputEvent, Mutant, Params } from "../types";
import { floatMatches, matches } from "./check";
import { editGraph } from "./mutants";
import type { CellDef, StageApi, SubCtx } from "./asset";
import { tileCenter } from "./asset";
import type { GraphBuilder, Sig, Src } from "./graph";
import { defineGridModule } from "./module";
import { N, P, close, pget, pset } from "./ptr/kit";

const SEL = "KHR_node_selectability", HOV = "KHR_node_hoverability";
const SPECSEL = "KHR_node_selectability README, 'Interaction with KHR_interactivity'";
const SPECHOV = "KHR_node_hoverability README, 'Interaction with KHR_interactivity'";
export const PIXEL_WIDTH = 1500; // the grid modules render 1500 px wide
const TARGET_Z = X_LAYER * LAYER_DZ + 0.002;
const SPACING = 0.55;

interface Target { P?: number; C: number; F?: number }
interface Ev { t: number; kind: InputEvent["kind"]; at: "center" | "gap" }
interface EvCell {
  id: string; label: string[]; spec: string; covers: string[]; duration: number;
  /** Selectability extension values (applies to the child `C`; `parent` to the optional parent). */
  node?: { selectable?: boolean; hoverable?: boolean; parent?: { selectable?: boolean; hoverable?: boolean }; front?: boolean };
  /** Pointer script of the cell relative to its time window start. */
  events: Ev[];
  /** Build the handlers; returns the pass rows, evaluated after the cell's input window. */
  graph(c: SubCtx, T: Target, g: GraphBuilder, tile: [number, number], w: number): Src[];
}

const setVar = (g: GraphBuilder, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });
const logDigit = (g: GraphBuilder, v: number, d: number): number => setVar(g, v, g.val("math/add", { a: g.val("math/mul", { a: g.get(v), b: g.i(10) }), b: g.i(d) }));
const addOne = (g: GraphBuilder, v: number): number => setVar(g, v, g.val("math/add", { a: g.get(v), b: g.i(1) }));
const flowFrom = (c: SubCtx, ev: number, first: number): void => { c.g.link(ev, "out", first); };
const onSel = (g: GraphBuilder, node: number): number => g.node("event/onSelect", { config: { nodeIndex: node } });
const onIn = (g: GraphBuilder, node: number): number => g.node("event/onHoverIn", { config: { nodeIndex: node } });
const onOut = (g: GraphBuilder, node: number): number => g.node("event/onHoverOut", { config: { nodeIndex: node } });
/** Own-entry cells: the first event node starts the chain; further event nodes are standalone entries. */
const quad = (st: StageApi, name: string, mesh: number, t: number[], ext: Record<string, unknown> | undefined, parent?: number): number => {
  const idx = st.addNode({ name, mesh, translation: t, ...(ext && Object.keys(ext).length ? { extensions: ext } : {}) }, parent === undefined);
  return idx;
};

function stageTargets(st: StageApi, spec: EvCell["node"] = {}): Target {
  const doc = st.doc;
  const [cx, cy] = st.center;
  const mesh = (doc.json.nodes as { name?: string; mesh?: number }[]).find((n) => n.name === `x.${st.cellId}`)!.mesh as number;
  // the cell's own red X plate and check plate must not take the pointer
  const mute = { [SEL]: { selectable: false }, [HOV]: { hoverable: false } };
  for (const nm of [`x.${st.cellId}`, `check.${st.cellId}`]) (doc.json.nodes as { name?: string; extensions?: unknown }[]).find((n) => n.name === nm)!.extensions = mute;
  st.uses(SEL, HOV);
  const ext = (o: { selectable?: boolean; hoverable?: boolean } | undefined): Record<string, unknown> => ({
    ...(o?.selectable !== undefined ? { [SEL]: { selectable: o.selectable } } : {}),
    ...(o?.hoverable !== undefined ? { [HOV]: { hoverable: o.hoverable } } : {})
  });
  const C = st.addNode({ name: `target.${st.index}`, mesh, translation: spec.parent ? [0, 0, TARGET_Z] : [cx, cy, TARGET_Z], ...(Object.keys(ext(spec)).length ? { extensions: ext(spec) } : {}) }, !spec.parent);
  let P: number | undefined;
  if (spec.parent) {
    P = st.addNode({ name: `parent.${st.index}`, translation: [cx, cy, 0], children: [C], ...(Object.keys(ext(spec.parent)).length ? { extensions: ext(spec.parent) } : {}) }, true);
  }
  let F: number | undefined;
  if (spec.front) F = st.addNode({ name: `front.${st.index}`, mesh, translation: [cx, cy, TARGET_Z + 0.004], extensions: { [SEL]: { selectable: false }, [HOV]: { hoverable: false } } }, true);
  return { P, C, F };
}

const cell = (id: string, label: string[], spec: string, covers: string[], duration: number, events: Ev[], node: EvCell["node"], graph: EvCell["graph"]): EvCell => ({ id, label, spec, covers, duration, events, node, graph });
const BASE_NODES = [N("event/onStart"), N("variable/set"), N("variable/get")];
const SELC = [N("event/onSelect"), ...BASE_NODES];
const SB = (x: string) => `KHR_node_selectability/behaviour.${x}`;
const HB = (x: string) => `KHR_node_hoverability/behaviour.${x}`;
const IB = (x: string) => `KHR_interactivity/behaviour.${x}`;
const HOVC = [N("event/onHoverIn"), N("event/onHoverOut"), ...BASE_NODES];

const CELLS: EvCell[] = [
  cell("event/onSelect outputs", ["event/onSelect", "node, controller, point"], `${SPECSEL}: outputs selectedNode (the selected glTF node), controllerIndex (0), selectionPoint (global space), selectionRayOrigin (NaN vector when unavailable), event (an event reference)`,
    [...SELC, N("pointer/get"), P("/nodes/{}"), P("/extensions/KHR_interactivity/events/{}"), SB("on-select-outputs")], 0.3, [{ t: 0, kind: "click", at: "center" }], {}, (c, T, g, tile, w) => {
      const ev = onSel(g, T.C);
      c.startAt(ev);
      const ok = g.variable("bool", false, `TestResult_Fired_${c.id}`);
      const node = pget(g, `/nodes/${T.C}`, "ref");
      const evref = pget(g, "/extensions/KHR_interactivity/events/{e}", "ref", { e: g.out(ev, "event") });
      const pt = g.node("math/extract3", { values: { a: g.out(ev, "selectionPoint") } });
      const ro = g.node("math/extract3", { values: { a: g.out(ev, "selectionRayOrigin") } });
      const roNaN = g.and([0, 1, 2].map((k) => g.val("math/isNaN", { a: g.out(ro, String(k)) })));
      const roReal = g.and([0, 1, 2].map((k) => g.not(g.val("math/isNaN", { a: g.out(ro, String(k)) }))));
      const rows = [close(g, "ref", g.out(ev, "selectedNode"), node.v), g.eq(g.out(ev, "controllerIndex"), g.i(0)), evref.ok, g.or2(roNaN, roReal), ...[0, 1, 2].map((k) => floatMatches(g, g.out(pt, String(k)), [tile[0], tile[1], TARGET_Z][k], { rel: 0, absFloor: k < 2 ? 0.02 : 0.004 }))];
      c.step(setVar(g, ok, g.and(rows)));
      return [g.get(ok)];
    }),
  cell("event/onSelect bubbling", ["onSelect bubbling", "child, then parent"], `${SPECSEL}: the lowest node in the tree receives the select event first, then it bubbles up: the handler of the child runs before the handler of the parent; both see the child as selectedNode`,
    [...SELC, N("pointer/get"), SB("on-select-event-bubbling")], 0.3, [{ t: 0, kind: "click", at: "center" }], { parent: {} }, (c, T, g, tile, w) => {
      const log = g.variable("int", 0), sel1 = g.variable("bool", false), sel2 = g.variable("bool", false);
      const hc = onSel(g, T.C), hp = onSel(g, T.P!);
      c.startAt(hc);
      const child = pget(g, `/nodes/${T.C}`, "ref");
      const a = logDigit(g, log, 1); g.link(hc, "out", a);
      const b = setVar(g, sel1, close(g, "ref", g.out(hc, "selectedNode"), child.v)); g.link(a, "out", b);
      const d = logDigit(g, log, 2); g.link(hp, "out", d);
      const e = setVar(g, sel2, close(g, "ref", g.out(hp, "selectedNode"), child.v)); g.link(d, "out", e);
      return [g.eq(g.get(log), g.i(12)), g.get(sel1), g.get(sel2)];
    }),
  cell("event/stopPropagation immediate=false", ["stopPropagation", "stopImmediate false"], `Specification.adoc l.4504-4547 (l.4519-4521: false only prevents transitive activations, i.e. propagation to the parent; a second handler of the same node still runs)`,
    [...SELC, N("event/stopPropagation"), IB("stop-propagation-immediate")], 0.3, [{ t: 0, kind: "click", at: "center" }], { parent: {} }, (c, T, g, tile, w) => {
      const log = g.variable("int", 0);
      const h1 = onSel(g, T.C), h2 = onSel(g, T.C), hp = onSel(g, T.P!);
      c.startAt(h1);
      const d1 = logDigit(g, log, 1); g.link(h1, "out", d1);
      const sp = g.node("event/stopPropagation", { values: { stopImmediate: g.b(false), event: g.out(h1, "event") } }); g.link(d1, "out", sp);
      const d2 = logDigit(g, log, 2); g.link(h2, "out", d2);
      const d3 = logDigit(g, log, 3); g.link(hp, "out", d3);
      return [g.eq(g.get(log), g.i(12))];
    }),
  cell("event/stopPropagation immediate=true", ["stopPropagation", "stopImmediate true"], `Specification.adoc l.4504-4547 (l.4528-4530: true also cancels the not yet activated handlers of the same event: the second handler of the node and the parent's handler never run)`,
    [...SELC, N("event/stopPropagation"), IB("stop-propagation-immediate")], 0.3, [{ t: 0, kind: "click", at: "center" }], { parent: {} }, (c, T, g, tile, w) => {
      const log = g.variable("int", 0);
      const h1 = onSel(g, T.C), h2 = onSel(g, T.C), hp = onSel(g, T.P!);
      c.startAt(h1);
      const d1 = logDigit(g, log, 1); g.link(h1, "out", d1);
      const sp = g.node("event/stopPropagation", { values: { stopImmediate: g.b(true), event: g.out(h1, "event") } }); g.link(d1, "out", sp);
      const d2 = logDigit(g, log, 2); g.link(h2, "out", d2);
      const d3 = logDigit(g, log, 3); g.link(hp, "out", d3);
      return [g.eq(g.get(log), g.i(1))];
    }),
  cell("event/stopPropagation invalid reference", ["stopPropagation", "null event reference"], `Specification.adoc l.4504-4547 (event/stopPropagation with a reference that is not an event reference just activates \`out\`: nothing is stopped, the parent's handler still runs)`,
    [...SELC, N("event/stopPropagation"), IB("stop-propagation-invalid-ref")], 0.3, [{ t: 0, kind: "click", at: "center" }], { parent: {} }, (c, T, g, tile, w) => {
      const after = g.variable("bool", false), parent = g.variable("bool", false);
      const hc = onSel(g, T.C), hp = onSel(g, T.P!);
      c.startAt(hc);
      const sp = g.node("event/stopPropagation", { values: { stopImmediate: g.b(true), event: g.nullRef() } });
      g.link(hc, "out", sp);
      g.link(sp, "out", setVar(g, after, g.b(true)));
      g.link(hp, "out", setVar(g, parent, g.b(true)));
      return [g.get(after), g.get(parent)];
    }),
  cell("event/onSelect same configuration", ["onSelect x2", "same node: JSON order"], `${SPECSEL}: several event/onSelect nodes with the same configuration run in JSON order and have the same output values within one event occurrence`,
    [...SELC, SB("on-select-same-config-ordering")], 0.3, [{ t: 0, kind: "click", at: "center" }], {}, (c, T, g, tile, w) => {
      const log = g.variable("int", 0), same = g.variable("bool", false);
      const h1 = onSel(g, T.C), h2 = onSel(g, T.C);
      c.startAt(h1);
      const d1 = logDigit(g, log, 1); g.link(h1, "out", d1);
      const d2 = logDigit(g, log, 2); g.link(h2, "out", d2);
      const s = setVar(g, same, g.and([close(g, "float3", g.out(h1, "selectionPoint"), g.out(h2, "selectionPoint")), g.eq(g.out(h1, "controllerIndex"), g.out(h2, "controllerIndex"))])); g.link(d2, "out", s);
      return [g.eq(g.get(log), g.i(12)), g.get(same)];
    }),
  cell("event/onSelect invalid nodeIndex", ["onSelect invalid", "nodeIndex out of range"], `${SPECSEL}: a nodeIndex that is negative or not less than the number of nodes selects the default configuration (the node never activates); the valid handler of the same click still runs`,
    [...SELC, SB("on-select-invalid-config-inert")], 0.3, [{ t: 0, kind: "click", at: "center" }], {}, (c, T, g, tile, w) => {
      const bad = g.variable("bool", false), good = g.variable("bool", false);
      const hb = g.node("event/onSelect", { config: { nodeIndex: 99999 } });
      c.startAt(hb);
      const sb = setVar(g, bad, g.b(true)); g.link(hb, "out", sb);
      const hg = onSel(g, T.C);
      const sg = setVar(g, good, g.b(true)); g.link(hg, "out", sg);
      return [g.get(good), g.not(g.get(bad))];
    }),
  cell("selectable=false", ["selectable = false", "blocked, then enabled"], `${SPECSEL} "Selectability": an unselectable node takes no select event; writing selectable = true through the Object Model (/nodes/{}/extensions/KHR_node_selectability/selectable) enables it`,
    [...SELC, N("pointer/set"), N("flow/setDelay"), P("/nodes/{}/extensions/KHR_node_selectability/selectable"), SB("pointer-mutable")], 0.9, [{ t: 0, kind: "click", at: "center" }, { t: 0.45, kind: "click", at: "center" }], { selectable: false }, (c, T, g, tile, w) => {
      const count = g.variable("int", 0), before = g.variable("bool", false);
      const h = onSel(g, T.C);
      c.startAt(h);
      const inc = addOne(g, count); g.link(h, "out", inc);
      // timeline from onStart: at 0.3 s (after the first click) nothing arrived, then enable, the second click (0.45 s) arrives
      const start = g.node("event/onStart");
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(Math.round((w + 0.3) * 1000) / 1000) } }); g.link(start, "out", d1);
      const chk = setVar(g, before, g.eq(g.get(count), g.i(0))); g.link(d1, "done", chk);
      const set = pset(g, `/nodes/${T.C}/extensions/${SEL}/selectable`, "bool", g.b(true)); g.link(chk, "out", set);
      return [g.get(before), g.eq(g.get(count), g.i(1))];
    }),
  cell("selectable=false ancestor", ["selectable = false", "on the parent"], `${SPECSEL} "Extending Nodes": a node is selectable only if no node above it has selectable = false; the child's own true does not override`,
    [...SELC, N("pointer/set"), N("flow/setDelay"), P("/nodes/{}/extensions/KHR_node_selectability/selectable"), SB("ancestor-unselectable-propagates")], 0.9, [{ t: 0, kind: "click", at: "center" }, { t: 0.45, kind: "click", at: "center" }], { selectable: true, parent: { selectable: false } }, (c, T, g, tile, w) => {
      const count = g.variable("int", 0), before = g.variable("bool", false);
      const h = onSel(g, T.C);
      c.startAt(h);
      const inc = addOne(g, count); g.link(h, "out", inc);
      const start = g.node("event/onStart");
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(Math.round((w + 0.3) * 1000) / 1000) } }); g.link(start, "out", d1);
      const chk = setVar(g, before, g.eq(g.get(count), g.i(0))); g.link(d1, "done", chk);
      const set = pset(g, `/nodes/${T.P}/extensions/${SEL}/selectable`, "bool", g.b(true)); g.link(chk, "out", set);
      return [g.get(before), g.eq(g.get(count), g.i(1))];
    }),
  cell("selection skips unselectable", ["selection skips", "unselectable in front"], `${SPECSEL} "Selectability": a selection applies to the first selectable object along the ray; earlier unselectable objects are skipped regardless of what they look like`,
    [...SELC, SB("selection-skips-unselectable")], 0.3, [{ t: 0, kind: "click", at: "center" }], { front: true }, (c, T, g, tile, w) => {
      const ok = g.variable("bool", false), rear = g.variable("bool", false);
      const h = onSel(g, T.C);
      c.startAt(h);
      const node = pget(g, `/nodes/${T.C}`, "ref");
      const s = setVar(g, ok, close(g, "ref", g.out(h, "selectedNode"), node.v)); g.link(h, "out", s);
      void rear;
      return [g.get(ok)];
    }),
  cell("event/onHoverIn onHoverOut", ["onHoverIn / onHoverOut", "order, controllerIndex"], `${SPECHOV}: event/onHoverIn / event/onHoverOut fire when the hover starts / stops on the node or a descendant, bubbling from the lowest node up; hoveredNode is the lowest node, controllerIndex 0`,
    HOVC.concat([N("pointer/get"), HB("on-hover-in-out-events"), HB("hover-event-outputs")]), 0.4, [{ t: 0, kind: "move", at: "center" }, { t: 0.2, kind: "move", at: "gap" }], { parent: {} }, (c, T, g, tile, w) => {
      const logIn = g.variable("int", 0), logOut = g.variable("int", 0), info = g.variable("bool", false);
      const ic = onIn(g, T.C), ip = onIn(g, T.P!), oc = onOut(g, T.C), op = onOut(g, T.P!);
      c.startAt(ic);
      const child = pget(g, `/nodes/${T.C}`, "ref");
      const a = logDigit(g, logIn, 1); g.link(ic, "out", a);
      const i2 = setVar(g, info, g.and([close(g, "ref", g.out(ic, "hoveredNode"), child.v), g.eq(g.out(ic, "controllerIndex"), g.i(0)), close(g, "ref", g.out(ip, "hoveredNode"), child.v)])); g.link(a, "out", i2);
      const b = logDigit(g, logIn, 2); g.link(ip, "out", b);
      const d = logDigit(g, logOut, 1); g.link(oc, "out", d);
      const e = logDigit(g, logOut, 2); g.link(op, "out", e);
      return [g.eq(g.get(logIn), g.i(12)), g.eq(g.get(logOut), g.i(12)), g.get(info)];
    }),
  cell("hoverable=false", ["hoverable = false", "blocked, then enabled"], `${SPECHOV} "Extending Nodes": an unhoverable node takes no hover event; writing hoverable = true (/nodes/{}/extensions/KHR_node_hoverability/hoverable) enables it`,
    [...HOVC, N("pointer/set"), N("flow/setDelay"), P("/nodes/{}/extensions/KHR_node_hoverability/hoverable"), HB("pointer-mutable")], 1.1, [{ t: 0, kind: "move", at: "center" }, { t: 0.3, kind: "move", at: "gap" }, { t: 0.55, kind: "move", at: "center" }], { hoverable: false }, (c, T, g, tile, w) => {
      const count = g.variable("int", 0), before = g.variable("bool", false);
      const h = onIn(g, T.C);
      c.startAt(h);
      const inc = addOne(g, count); g.link(h, "out", inc);
      const start = g.node("event/onStart");
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(Math.round((w + 0.4) * 1000) / 1000) } }); g.link(start, "out", d1);
      const chk = setVar(g, before, g.eq(g.get(count), g.i(0))); g.link(d1, "done", chk);
      const set = pset(g, `/nodes/${T.C}/extensions/${HOV}/hoverable`, "bool", g.b(true)); g.link(chk, "out", set);
      return [g.get(before), g.eq(g.get(count), g.i(1))];
    })
];

/** Cell k's window start (s) on the fake clock. */
const windowStart = (k: number): number => 0.2 + SPACING * k + CELLS.slice(0, k).reduce((a, x) => a + Math.max(0, x.duration - 0.35), 0);
export const eventDuration = (): number => Math.round((windowStart(CELLS.length - 1) + CELLS[CELLS.length - 1].duration + 0.4) * 100) / 100;

export function eventInput(bounds: Box): InputEvent[] {
  const cam = fitCamera(bounds);
  const size = imageSize(cam, PIXEL_WIDTH);
  const out: InputEvent[] = [];
  CELLS.forEach((cl, k) => {
    const [cx, cy] = tileCenter(k, CELLS.length);
    for (const e of cl.events) {
      const [u, v] = projectPoint(cam, size, cx, e.at === "gap" ? cy + 0.47 : cy);
      out.push({ t: Math.round((windowStart(k) + e.t) * 1000) / 1000, kind: e.kind, x: Math.round(u), y: Math.round(v) });
    }
  });
  return out;
}

export function eventCells(): CellDef[] {
  return CELLS.map((cl, k) => ({
    id: cl.id, label: cl.label, spec: cl.spec, covers: cl.covers,
    stage: (st: StageApi) => stageTargets(st, cl.node),
    emit(c: SubCtx, T: Target) {
      c.duration = windowStart(k) + cl.duration;
      const g = c.g;
      const n0 = g.nodes.length;
      const rows = cl.graph(c, T, g, tileCenter(k, CELLS.length), windowStart(k));
      // the verdict is taken after the cell's input window: every handler of this click / move has run by then
      const start = g.node("event/onStart");
      const wait = g.node("flow/setDelay", { values: { duration: g.f(Math.round((windowStart(k) + cl.duration - 0.05) * 1000) / 1000) } });
      g.link(start, "out", wait);
      c.setTails([{ node: wait, socket: "done" }]);
      c.finish(g.and(rows), rows);
      // tag every node of the cell: the event mutants rewrite only their cell
      for (let i = n0; i < g.nodes.length; i++) (g.nodes[i] as { extras?: Record<string, unknown> }).extras = { ...((g.nodes[i] as { extras?: Record<string, unknown> }).extras ?? {}), evCell: k };
    }
  }));
}

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const swapOutErr = (n: J): void => { /* unused */ void n; };
void swapOutErr;
function eventMutants(): Mutant[] {
  const out: Mutant[] = [];
  const ops = (g: J, n: J): string => g.declarations[n.declaration].op;
  const mk = (kind: string, cl: EvCell, k: number, desc: string, covers: string[], rewrite: (g: J, ids: number[], json: J) => void): void => {
    const id = `${kind}@all`;
    let m = out.find((x) => x.id === id);
    if (!m) { m = { id, description: `${desc} (in every applicable cell at once)`, covers: [], mutate: (p: Params) => ({ ...p, mutant: id }), rewrite: () => undefined }; out.push(m); }
    m.covers = [...new Set([...(m.covers ?? []), ...covers])];
    const prev = m.rewrite!;
    m.rewrite = (json: J, p: Params) => { prev(json, p); const g = json.extensions.KHR_interactivity.graphs[0]; rewrite(g, (g.nodes as J[]).map((n, i) => (n.extras?.evCell === k ? i : -1)).filter((i) => i >= 0), json); };
  };
  CELLS.forEach((cl, k) => {
    const handler = (g: J, ids: number[]) => ids.filter((i) => /^event\/on(Select|HoverIn|HoverOut)$/.test(ops(g, g.nodes[i])));
    const cov = cl.covers.filter((x) => x.includes("event/on") || x.includes("stopPropagation") || x.includes("pointer/set"));
    const has0 = (...ids: string[]): string[] => ids.filter((x) => cl.covers.includes(x));
    mk("handler-inert", cl, k, "every event handler of the cell has an invalid nodeIndex (never activated)", [...cov, ...has0(SB("on-select-outputs"), HB("on-hover-in-out-events"), HB("hover-event-outputs"))], (g, ids) => { for (const i of handler(g, ids)) g.nodes[i].configuration.nodeIndex.value[0] = 99999; });
    if (cl.covers.includes(N("event/stopPropagation"))) {
      mk("stop-ignored", cl, k, "event/stopPropagation does nothing (null event reference)", [...cov, ...has0(IB("stop-propagation-immediate"))], (g, ids) => { for (const i of ids) if (ops(g, g.nodes[i]) === "event/stopPropagation") g.nodes[i].values.event = { type: g.types.findIndex((t: J) => t.signature === "ref") }; });
      mk("stop-inverted", cl, k, "event/stopPropagation inverts stopImmediate", [...cov, ...has0(IB("stop-propagation-immediate"))], (g, ids) => { for (const i of ids) if (ops(g, g.nodes[i]) === "event/stopPropagation") g.nodes[i].values.stopImmediate.value[0] = !g.nodes[i].values.stopImmediate.value[0]; });
    }
    if (cl.id === "event/stopPropagation invalid reference")
      mk("stop-invalid-ref-no-out", cl, k, "event/stopPropagation with a null event reference does not activate out (treated as an error)", [...cov, IB("stop-propagation-invalid-ref")], (g, ids) => { for (const i of ids) if (ops(g, g.nodes[i]) === "event/stopPropagation") delete g.nodes[i].flows; });
    if (cl.id === "event/onSelect bubbling") mk("bubbling-reversed", cl, k, "the parent's handler runs before the child's (nodeIndex of the two handlers swapped)", [...cov, SB("on-select-event-bubbling")], (g, ids) => { const h = handler(g, ids); const a = g.nodes[h[0]].configuration.nodeIndex.value, b = g.nodes[h[1]].configuration.nodeIndex.value; [a[0], b[0]] = [b[0], a[0]]; });
    if (cl.covers.includes(N("event/onHoverIn"))) mk("hover-in-out-swapped", cl, k, "the child's onHoverIn and onHoverOut handlers are delivered the other way round", [...cov, HB("on-hover-in-out-events")], (g, ids) => { const di = g.declarations.findIndex((d: J) => d.op === "event/onHoverIn"), dout = g.declarations.findIndex((d: J) => d.op === "event/onHoverOut"); const hs = handler(g, ids); const lowest = Math.min(...hs.map((i) => g.nodes[i].configuration.nodeIndex.value[0])); for (const i of hs) { const n = g.nodes[i]; if (n.configuration.nodeIndex.value[0] !== lowest) continue; if (n.declaration === di && dout >= 0) n.declaration = dout; else if (n.declaration === dout && di >= 0) n.declaration = di; } });
    if (cl.covers.includes(N("pointer/set"))) mk("enable-ignored", cl, k, "the pointer/set that enables selectable / hoverable does nothing", [...cov, ...has0(SB("pointer-mutable"), HB("pointer-mutable"))], (g, ids) => { for (const i of ids) if (ops(g, g.nodes[i]) === "pointer/set") g.nodes[i].configuration.pointer.value[0] = "/myProperty"; });
    // behaviour claims (KHR_node_selectability / KHR_node_hoverability READMEs): each mutant only claims the behaviours its rewrite isolates
    const has = (...ids: string[]): string[] => ids.filter((x) => cl.covers.includes(x));
    if (cl.covers.includes(N("event/onSelect")) || cl.covers.includes(N("event/onHoverIn")))
      mk("controllerIndex-wrong", cl, k, "the event nodes' controllerIndex output is 1 instead of 0", [...cov, ...has(SB("on-select-outputs"), HB("hover-event-outputs"))], (g, ids) => {
        editGraph(g, (n, i, e) => {
          if (!ids.includes(i) || !/^event\/on(Select|HoverIn|HoverOut)$/.test(e.opOf(n))) return undefined;
          const keep = e.keep(n);
          e.redirect(i, "controllerIndex", e.lit("int", 1));
          return keep;
        });
      });
    if (cl.id === "event/onSelect outputs")
      mk("selectionPoint-nan", cl, k, "event/onSelect reports selectionPoint NaN (the engine does not provide the hit position)", [...cov, ...has(SB("on-select-outputs"))], (g, ids) => {
        editGraph(g, (n, i, e) => {
          if (!ids.includes(i) || e.opOf(n) !== "event/onSelect") return undefined;
          const keep = e.keep(n);
          e.redirect(i, "selectionPoint", e.out(e.op("math/combine3", { a: e.out(e.add({ declaration: e.decl("math/NaN") })), b: e.out(e.add({ declaration: e.decl("math/NaN") })), c: e.out(e.add({ declaration: e.decl("math/NaN") })) })));
          return keep;
        });
      });
    if (cl.id === "event/onSelect same configuration")
      mk("same-config-reversed", cl, k, "handlers with the same configuration run in reverse JSON order (their out flows are swapped)", [...cov, ...has(SB("on-select-same-config-ordering"))], (g, ids) => {
        const h = handler(g, ids);
        const a = g.nodes[h[0]].flows, b = g.nodes[h[1]].flows;
        g.nodes[h[0]].flows = b; g.nodes[h[1]].flows = a;
      });
    if (cl.id === "event/onSelect invalid nodeIndex")
      mk("invalid-config-active", cl, k, "an event/onSelect with an invalid nodeIndex is treated as listening to the selected node", [...cov, ...has(SB("on-select-invalid-config-inert"))], (g, ids) => {
        const h = handler(g, ids);
        const good = h.map((i) => g.nodes[i].configuration.nodeIndex.value[0]).find((v: number) => v < 99999);
        for (const i of h) g.nodes[i].configuration.nodeIndex.value[0] = good;
      });
    if (cl.covers.includes(SB("selection-skips-unselectable")) || cl.covers.includes(SB("ancestor-unselectable-propagates")))
      mk("unselectable-ignored", cl, k, "the engine ignores selectable = false (the authored flag is removed from the cell's target, parent and front plate)", [...cov, ...has(SB("selection-skips-unselectable"), SB("ancestor-unselectable-propagates"))], (_g, _ids, json) => {
        for (const n of json.nodes as J[]) {
          if (!new RegExp(`^(target|parent|front)\\.${k}$`).test(n.name ?? "") || !n.extensions) continue;
          delete n.extensions.KHR_node_selectability;
          if (!Object.keys(n.extensions).length) delete n.extensions;
        }
      });
  });
  return out;
}

export const interactivityEvents = defineGridModule({
  id: "interactivity.event", group: "Interactivity_Event",
  summary: "event/onSelect, event/onHoverIn, event/onHoverOut (KHR_node_selectability / KHR_node_hoverability) driven by scripted pointer input: outputs, bubbling order, event/stopPropagation (stopImmediate false / true), handlers with the same configuration, invalid nodeIndex, selectable / hoverable = false on the node, on an ancestor and in front of a selectable node, toggled at run time through the Object Model.",
  cells: eventCells,
  extraExtensions: [SEL, HOV],
  input: eventInput,
  duration: eventDuration(),
  mutants: () => eventMutants()
});
void ({} as Sig);
