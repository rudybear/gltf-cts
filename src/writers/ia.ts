/**
 * KHR_interactivity writers: `ia.set`, `ia.interpolate`, `ia.animStart`, `ia.variable`. Every probe is authored with the decoy W; the sheet's behaviour graph (iaSheet.ts)
 * puts V into the property when the sheet's TRIGGER fires, and the RENDERED probe is the oracle: the graph never "reveals" anything the engine did not do itself, except where a
 * cell's own checks failed (then the property is put back to the decoy, RED MEANS FAIL). Cells use the check idiom of the pointer gates (ptr/kit.ts `writeFlow`: read W back,
 * write, read the written value back, undo on a failed read-back), so a viewer that ignores the write, writes another property, or never runs the graph shows W.
 *
 *  ia.set          pointer/set V. Triggers onStart / onTick (3rd tick) / receive (custom event, V is the payload) / delay (30 ticks counted on onTick) / select (event/onSelect of the
 *                  cell's button, scripted click). Values: typical, boundary (an edge value that is also green: BOUNDARY), invalid (see below).
 *  ia.interpolate  pointer/interpolate W -> V (linear easing, 0.5 s) for float / floatN / quaternion probes (the spec rejects bool / int / ref, l.4194-4196). Judged on the graph's own
 *                  onTick clock (timeSinceStart, NEVER flow/setDelay: the Sample Renderer's delay is wall-clock, see ptr/interp.ts): half way through the property is on the straight
 *                  line between W and V (within 0.2 of the step per component: a halved duration is 0.5 off, a stalled one stays), `done` comes at the duration, and after the
 *                  duration + 0.3 s the property reads V. A failed check writes W back. Triggers onStart / onTick. Value invalid: duration NaN is answered with `err` (l.4241-4242).
 *  ia.animStart    animation/start of a KHR_animation_pointer clip (one per cell) that writes V: STEP keys 0: W, 0.1: V, 0.4: W, 0.5: W; the capture is 0.25 s after the trigger fires, V
 *                  holds from 0.1 to 0.4. An engine that autoplays the clip from t = 0 shows W after the `delay` trigger (0.5 s), so that trigger proves the graph owns the clip.
 *                  Triggers onStart / delay. The two extensions together.
 *  ia.variable     the value is computed: W + (V - W) * 1 from variables that hold W and V - W (bool: W or V) -> variable/set -> variable/get -> pointer/set. Triggers onStart / receive.
 *
 * INVALID class (ia.set; ia.interpolate with a NaN duration): the cell attempts a write the spec says must be rejected (src/probes/invalid.ts: a wrong TYPE on the probe's
 * own property, a read-only property, an out-of-range / negative index) and requires `err` (not `out`) and the property unchanged; only then it makes the probe green with a
 * valid write of V. The brief asked for "unchanged is green, an accepted write is red"; a static green plate would also be green in an engine that does not run the graph at all,
 * so the plate is authored with the decoy and the cell reveals V after the rejection was proven (an accepted write, no answer, or no graph leave the decoy). A NaN / out-of-range
 * VALUE is not an error (l.4135: the property becomes implementation-defined), so no cell requires its rejection.
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { components } from "../features/interactivity/check";
import type { GraphBuilder, Sig, Src } from "../features/interactivity/graph";
import { N, capture, close, pget, pset, writeFlow } from "../features/interactivity/ptr/kit";
import { omEntry, type Probe, type ProbeStage, type V } from "../probes";
import { stageProbe, type Staged } from "../probes/stage";
import { addChannel, drivable, siblingPointer, animStep } from "./anim";
import { CLICK_AT, fireAt, FIRE_AT, finishSheet, sheetOf, type CellCtx } from "./iaSheet";
import type { CellRecord, IaTiming, Json, Trigger, ValueClass, Writer, WriterAxes, WriterMutant } from "./types";
import { flat, POINTER_EXT as POINTER } from "./util";

export const INTERP_DUR = 0.5;
/** Seconds the interpolation cell waits after the end of the interpolation before it takes its verdict. */
const SETTLE = 0.3;
/** Key times of the animStart clip: V holds on [0.1, 0.4); the capture is CAPTURE_AFTER seconds after the trigger. */
const CLIP = { times: [0, 0.1, 0.4, 0.5], capture: 0.25 };
const WRONG_TYPE_VALUE = 0;
const UNRESOLVABLE = "/myProperty";

/** Edge values that are also GREEN (legal limits of the property): the `boundary` value class. Absent probes have no binary design at an edge. */
export const BOUNDARY: Record<string, V> = {
  "/materials/{}/pbrMetallicRoughness/baseColorFactor": [0, 1, 0, 1], // every channel at its limit: matte green
  "/materials/{}/emissiveFactor": [0, 1, 0], // emission at the limit of the factor range
  "/materials/{}/alphaCutoff": 0 // lowest legal cutoff: alpha 0.5 >= 0 keeps the plate
};
/** The probes of the select trigger (a scripted click per cell is slow): one of each value signature of the furnace staging. */
export const SELECT_SUBSET = new Set<string>([
  "/materials/{}/pbrMetallicRoughness/baseColorFactor", "/materials/{}/emissiveFactor", "/materials/{}/alphaCutoff", "/materials/{}/pbrMetallicRoughness/metallicFactor",
  "/nodes/{}/translation", "/nodes/{}/extensions/KHR_node_visibility/visible"
]);

const sigOf = (p: Probe): Sig => p.sig as Sig;
export const targetOf = (p: Probe, a: WriterAxes): V => (a.value === "boundary" ? BOUNDARY[p.id] : p.V);

/** The selectable button of a cell (select trigger): a small blue quad above the plate's top right corner, outside the plate and its marker. */
export const BUTTON = { dx: 0.47, dy: 0.42, size: 0.14 };
function addButton(st: ProbeStage): number {
  const [cx, cy] = st.center;
  const node = addMaterialQuad(st.cell, { name: `button.${st.index}`, center: [cx + BUTTON.dx, cy + BUTTON.dy], size: [BUTTON.size, BUTTON.size], layer: 3, material: { name: `button.${st.index}`, baseColorFactor: [0.1, 0.2, 0.8, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0.1, 0.2, 0.8] } });
  st.doc.json.nodes[node].extensions = { KHR_node_selectability: { selectable: true } };
  st.uses("KHR_node_selectability");
  return node;
}

// ---------------------------------------------------------------------------------------------------------------------
// Validity

const ia = (w: string, triggers: Trigger[], values: ValueClass[]) => (p: Probe, a: WriterAxes): true | string => {
  if (!triggers.includes(a.trigger)) return `${w}: trigger ${a.trigger} not supported`;
  if (!values.includes(a.value)) return `${w}: value ${a.value} not supported`;
  if (a.value !== "typical" && a.trigger !== "onStart") return "value classes other than typical run on the onStart trigger only (cost)";
  if (p.solo && w !== "ia.set") return "solo probes (cameras: a render each) run ia.set only";
  if (p.invalid) return a.value === "invalid" && w === "ia.set" ? true : "invalid-write targets: ia.set value invalid only";
  if (a.value === "invalid" && w === "ia.animStart") return "no invalid class";
  if (p.sig === "float[]") return w === "ia.animStart" ? drivable(p) : "KHR_interactivity has no array type: the write of a float[] property would only answer err (l.4157-4160)";
  const om = omEntry(p.tmpl);
  if (!om) return "not an Object Model template";
  if (p.readOnly || om.readOnly) return "read-only property";
  if (a.trigger === "select" && !SELECT_SUBSET.has(p.id)) return "select trigger: small probe subset only (a scripted click per cell)";
  if (a.value === "boundary" && !(p.id in BOUNDARY)) return "no binary design at an edge value";
  return true;
};
const interpolatable = (p: Probe): boolean => ["float", "float2", "float3", "float4"].includes(p.sig as string);

// ---------------------------------------------------------------------------------------------------------------------
// Cell bodies

/** Probe staging shared by every ia writer: the probe authored with W, the button of the select trigger, the sheet graph. */
function prepare(st: ProbeStage, probe: Probe, axes: WriterAxes) {
  const staged = stageProbe(st, probe, probe.W);
  const button = axes.trigger === "select" ? addButton(st) : undefined;
  return { staged, sheet: sheetOf(st.doc, axes.trigger), button };
}
const tagNode = (g: GraphBuilder, node: number, sem: string): number => g.role(node, sem);

function setBody(probe: Probe, ptr: string, axes: WriterAxes) {
  const sig = sigOf(probe), W = probe.W, V = targetOf(probe, axes);
  return ({ c, g, early }: CellCtx, payload?: Src) => {
    if (axes.value === "invalid") {
      const inv = probe.invalid;
      const g0 = pget(g, ptr, sig);
      const pre = capture(c, `TestResult_Pre_${c.id}`, g.and([g0.ok, close(g, sig, g0.v, W), ...(early ? [early] : [])]));
      // the property the rejected write targets: the probe's own (wrong type) or the invalid target of the probe
      const mi = inv ? Number(/^\/materials\/(\d+)\//.exec(ptr)![1]) : -1;
      const target = inv
        ? { pointer: inv.pointer(mi), sig: inv.sig, value: g.konst(inv.sig, inv.value), params: Object.fromEntries(Object.entries(inv.params ?? {}).map(([k, v]) => [k, g.i(v)])) }
        : { pointer: ptr, sig: "int" as Sig, value: g.i(WRONG_TYPE_VALUE), params: {} };
      const br = g.node("flow/branch", { values: { condition: pre } });
      c.step(br, "in", null);
      const errV = g.variable("bool", false, `TestResult_Err_${c.id}`), outV = g.variable("bool", false, `TestResult_Out_${c.id}`);
      const set = tagNode(g, pset(g, target.pointer, target.sig, target.value, target.params), "attempt");
      g.link(br, "true", set);
      const mErr = g.node("variable/set", { config: { variables: [errV] }, values: { [String(errV)]: g.b(true) } });
      const mOut = g.node("variable/set", { config: { variables: [outV] }, values: { [String(outV)]: g.b(true) } });
      g.link(set, "err", mErr);
      g.link(set, "out", mOut);
      c.setTails([{ node: br, socket: "false" }, { node: mErr, socket: "out" }, { node: mOut, socket: "out" }]);
      const after = pget(g, ptr, sig);
      const rows = [pre, g.get(errV), g.not(g.get(outV)), g.and([after.ok, close(g, sig, after.v, W)])];
      if (inv?.read !== undefined) { const r = pget(g, inv.pointer(mi), inv.sig); rows.push(g.and([r.ok, close(g, inv.sig, r.v, inv.read)])); }
      c.finish(g.and(rows), rows, () => pset(g, ptr, sig, g.konst(sig, V)));
      return;
    }
    const w = writeFlow(c, { pointer: ptr, sig, rest: W, pass: V, pre: early ? [early] : [], value: payload });
    c.finish(w.pass, w.rows, null);
  };
}

function interpBody(probe: Probe, ptr: string, axes: WriterAxes) {
  const sig = sigOf(probe), W = probe.W, V = probe.V;
  const trigger = axes.trigger;
  return ({ c, g, index, early, fire }: CellCtx) => {
    const id = c.id;
    const ease = { p1: g.vec("float2", [1 / 3, 1 / 3]), p2: g.vec("float2", [2 / 3, 2 / 3]) };
    if (axes.value === "invalid") {
      // duration NaN: err only (l.4241-4242); the target W would change nothing if an engine accepted it
      const g0 = pget(g, ptr, sig);
      const pre = capture(c, `TestResult_Pre_${id}`, g.and([g0.ok, close(g, sig, g0.v, W), ...(early ? [early] : [])]));
      const br = g.node("flow/branch", { values: { condition: pre } });
      c.step(br, "in", null);
      const it = tagNode(g, g.node("pointer/interpolate", { config: { pointer: ptr, type: g.type(sig) }, values: { value: g.konst(sig, W), duration: g.f(NaN), ...ease } }), "attempt");
      g.link(br, "true", it);
      const errV = g.variable("bool", false, `TestResult_Err_${id}`), outV = g.variable("bool", false, `TestResult_Out_${id}`);
      const mErr = g.node("variable/set", { config: { variables: [errV] }, values: { [String(errV)]: g.b(true) } });
      const mOut = g.node("variable/set", { config: { variables: [outV] }, values: { [String(outV)]: g.b(true) } });
      g.link(it, "err", mErr);
      g.link(it, "out", mOut);
      c.setTails([{ node: br, socket: "false" }, { node: mErr, socket: "out" }, { node: mOut, socket: "out" }]);
      const after = pget(g, ptr, sig);
      const rows = [pre, g.get(errV), g.not(g.get(outV)), g.and([after.ok, close(g, sig, after.v, W)])];
      c.finish(g.and(rows), rows, () => pset(g, ptr, sig, g.konst(sig, V)));
      return;
    }
    const Tf = fireAt(trigger, index);
    const errV = g.variable("bool", false), doneAt = g.variable("float", -1), midOk = g.variable("bool", false), midDone = g.variable("bool", false), judged = g.variable("bool", false), preV = g.variable("bool", false, `TestResult_Pre_${id}`);
    const tick = g.node("event/onTick");
    c.startAt(tick);
    const ts = g.out(tick, "timeSinceStart");
    const sq = g.node("flow/sequence");
    g.link(tick, "out", sq);
    // the start chain: pre-check (the property holds the decoy, nothing wrote it before the trigger), then the interpolation
    const g0 = pget(g, ptr, sig);
    const preSet = g.node("variable/set", { config: { variables: [preV] }, values: { [String(preV)]: g.and([g0.ok, close(g, sig, g0.v, W), ...(early ? [early] : [])]) } });
    const br = g.node("flow/branch", { values: { condition: g.get(preV) } });
    g.link(preSet, "out", br);
    const it = tagNode(g, g.node("pointer/interpolate", { config: { pointer: ptr, type: g.type(sig) }, values: { value: g.konst(sig, V), duration: g.f(INTERP_DUR), ...ease } }), "interp");
    g.link(br, "true", it);
    const set = (v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });
    g.link(it, "err", set(errV, g.b(true)));
    g.link(it, "done", set(doneAt, ts));
    fire(preSet);
    // the judge: half way (the first tick at or after Tf + DUR / 2) the property is on the line W -> V, at Tf + DUR + SETTLE it is judged
    const w = flat(W), v = flat(V);
    const mid = g.node("flow/branch", { values: { condition: g.and([g.not(g.get(midDone)), g.val("math/ge", { a: ts, b: g.f(Tf + INTERP_DUR / 2) })]) } });
    g.link(sq, "00", mid);
    const cur = pget(g, ptr, sig);
    // one tolerance for every component: 0.2 of the largest step (a slerp between two quaternions is off the componentwise midpoint by up to 0.1 of it)
    const tol = 0.2 * Math.max(...v.map((x, k) => Math.abs(x - w[k]))) + 1e-4 * Math.max(1, ...v.map(Math.abs));
    const parts = components(g, sig, cur.v).map((x, k) => g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: x, b: g.f((w[k] + v[k]) / 2) }) }), b: g.f(tol) }));
    const midSet = set(midOk, g.and([cur.ok, ...parts]));
    g.link(mid, "true", midSet);
    g.link(midSet, "out", set(midDone, g.b(true)));
    const late = g.node("flow/branch", { values: { condition: g.and([g.not(g.get(judged)), g.val("math/ge", { a: ts, b: g.f(Tf + INTERP_DUR + SETTLE) })]) } });
    g.link(sq, "01", late);
    const markJudged = set(judged, g.b(true));
    g.link(late, "true", markJudged);
    c.setTails([{ node: markJudged, socket: "out" }]);
    const fin = pget(g, ptr, sig);
    const rows = [
      g.get(preV), g.not(g.get(errV)), g.get(midOk),
      g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: g.get(doneAt), b: g.f(Tf + INTERP_DUR) }) }), b: g.f(0.12) }),
      g.and([fin.ok, close(g, sig, fin.v, V)])
    ];
    // a failed check puts the property back to the decoy: the interpolation itself moves the plate towards green
    c.finish(g.and(rows), rows, null, () => pset(g, ptr, sig, g.konst(sig, W)));
  };
}

/**
 * The clip of an animStart cell: STEP keys 0: W, 0.1: V, 0.4: W, 0.5: W on the cell's own animation, played from 0 to 0.5. The last key repeats W so that an engine which does not apply the
 * sample AT the end time (the three.js adapter and Babylon.js leave the last applied pose) still ends on the decoy when the clip has finished.
 */
function addClip(st: ProbeStage, probe: Probe, pointer: string, animation: number): void {
  addChannel(st, probe, pointer, "STEP", { times: CLIP.times, values: [flat(probe.W), flat(probe.V), flat(probe.W), flat(probe.W)] }, animation);
}

function animBody(probe: Probe, ptr: string, animation: number) {
  return ({ c, g, early }: CellCtx) => {
    const errV = g.variable("bool", false, `TestResult_Err_${c.id}`);
    const ref = pget(g, "/animations/[a]", "ref", { a: g.i(animation) });
    const start = tagNode(g, g.node("animation/start", { values: { animation: ref.v, startTime: g.f(0), endTime: g.f(CLIP.times[CLIP.times.length - 1]), speed: g.f(1) } }), "start");
    c.step(start, "in", "out");
    const mErr = g.node("variable/set", { config: { variables: [errV] }, values: { [String(errV)]: g.b(true) } });
    g.link(start, "err", mErr);
    c.setTails([...c.tails, { node: mErr, socket: "out" }]);
    const rows = [g.not(g.get(errV)), ...(early ? [early] : [])];
    c.finish(g.and(rows), rows, null);
    void probe; void ptr;
  };
}

function variableBody(probe: Probe, ptr: string, axes: WriterAxes) {
  const sig = sigOf(probe), W = probe.W, V = probe.V;
  void axes;
  return ({ c, g, early }: CellCtx) => {
    const wv = flat(W), vv = flat(V);
    let acc: number, expr: Src;
    if (sig === "bool") {
      const base = g.variable("bool", W as boolean), delta = g.variable("bool", V as boolean);
      acc = g.variable("bool", W as boolean, `Acc_${c.id}`);
      expr = g.val("math/or", { a: g.get(base), b: g.get(delta) });
    } else {
      const base = g.variable(sig, wv), delta = g.variable(sig, vv.map((x, k) => x - wv[k]));
      acc = g.variable(sig, wv, `Acc_${c.id}`);
      expr = g.val("math/add", { a: g.get(base), b: g.val("math/mul", { a: g.get(delta), b: g.konst(sig, wv.map(() => 1)) }) });
    }
    c.step(tagNode(g, g.node("variable/set", { config: { variables: [acc] }, values: { [String(acc)]: expr } }), "acc"));
    const w = writeFlow(c, { pointer: ptr, sig, rest: W, pass: V, pre: early ? [early] : [], value: g.get(acc) });
    c.finish(w.pass, w.rows, null);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Mutants (the asset JSON as a broken viewer reads it; nodes of a cell carry `extras.cts` = the cell index, the trigger's `cts: "trigger"`)

const graphOf = (json: Json): Json => json.extensions.KHR_interactivity.graphs[0];
const opOf = (g: Json, n: Json): string => g.declarations[n.declaration].op;
const typeOf = (g: Json, sig: string): number => { let i = g.types.findIndex((t: Json) => t.signature === sig); if (i < 0) i = g.types.push({ signature: sig }) - 1; return i; };
const litOf = (g: Json, sig: Sig, v: V): Json => ({ type: typeOf(g, sig), value: sig === "bool" ? [v as boolean] : flat(v) });
const nodesOf = (g: Json, cell: CellRecord): Json[] => (g.nodes as Json[]).filter((n) => n.extras?.cts === String(cell.index));
const triggerNodes = (g: Json): Json[] => (g.nodes as Json[]).filter((n) => n.extras?.cts === "trigger");
const cfgPointer = (n: Json): string | undefined => n.configuration?.pointer?.value?.[0];
const eachCell = (json: Json, cells: CellRecord[], fn: (g: Json, cell: CellRecord, nodes: Json[]) => void): void => { const g = graphOf(json); for (const c of cells) fn(g, c, nodesOf(g, c)); };
const SETTERS = ["pointer/set", "pointer/interpolate"];

/** znear <-> zfar: a camera's depth range swapped moves the clip planes without changing what the front view shows (the sibling is no visible wrong property). */
const DEPTH_RANGE = /\/(znear|zfar)$/;
const notInvalid = (_p: Probe, c: CellRecord): boolean => c.value !== "invalid";

/** Trigger mutants: the trigger event never reaches the cells. */
const triggerMutants: WriterMutant[] = [
  {
    id: "start-never", description: "Viewer never fires event/onStart: the graph's start events are lost, nothing triggered by them runs", covers: [N("event/onStart")],
    applies: (_p, c) => c.trigger === "onStart" || c.trigger === "delay",
    rewrite: (json) => { for (const n of triggerNodes(graphOf(json))) if (opOf(graphOf(json), n) === "event/onStart") delete n.flows; }
  },
  {
    id: "tick-never", description: "Viewer never fires event/onTick: no tick counter advances, so the tick / delay trigger never fires", covers: [N("event/onTick")],
    applies: (_p, c) => c.trigger === "onTick" || c.trigger === "delay",
    rewrite: (json) => { for (const n of triggerNodes(graphOf(json))) if (opOf(graphOf(json), n) === "event/onTick") delete n.flows; }
  },
  {
    id: "delay-early", description: "Viewer fires the delay trigger at the first tick instead of after the delay: the cells' early check (still the decoy before the trigger) fails", covers: [N("event/onTick")],
    applies: (_p, c) => c.trigger === "delay",
    rewrite: (json) => { const g = graphOf(json); for (const n of triggerNodes(g)) if (n.extras.sem === "fire") n.values.b.value = [1]; }
  },
  {
    id: "receive-never", description: "Viewer never delivers a custom event: event/send does nothing, so event/receive never fires", covers: [N("event/send"), N("event/receive")],
    applies: (_p, c) => c.trigger === "receive",
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => {
      let d = g.declarations.findIndex((x: Json) => x.op === "flow/sequence");
      if (d < 0) d = g.declarations.push({ op: "flow/sequence" }) - 1;
      for (const n of nodes) if (opOf(g, n) === "event/send") { n.declaration = d; delete n.flows; delete n.values; delete n.configuration; }
    })
  },
  {
    id: "select-never", description: "Viewer never delivers the selection to event/onSelect (the click reaches another node)", covers: [N("event/onSelect")],
    applies: (_p, c) => c.trigger === "select",
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => {
      const label = (json.nodes as Json[]).findIndex((n) => n.name === `label.${c.index}`);
      for (const n of nodes) if (opOf(g, n) === "event/onSelect") n.configuration.nodeIndex.value = [label];
    })
  }
];

const setMutants: WriterMutant[] = [
  {
    id: "set-ignored", description: "Viewer does not apply pointer writes (the property is unresolvable: every write answers err)", covers: [N("pointer/set")],
    applies: () => true,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (SETTERS.includes(opOf(g, n))) n.configuration.pointer.value[0] = UNRESOLVABLE; })
  },
  {
    id: "set-wrong-property", description: "Viewer writes the neighbouring property (the slot one over) instead of the addressed one", covers: [N("pointer/set")],
    applies: (_p, c) => c.value !== "invalid" && !!siblingPointer(c.pointer) && !DEPTH_RANGE.test(c.pointer),
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => { for (const n of nodes) if (SETTERS.includes(opOf(g, n)) && cfgPointer(n) === c.pointer) n.configuration.pointer.value[0] = siblingPointer(c.pointer)!; })
  },
  {
    id: "set-writes-decoy", description: "Viewer's pointer/set stores the previous value (the decoy) instead of the new one: the value path of the write is broken", covers: [N("pointer/set")],
    applies: notInvalid,
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => { for (const n of nodes) if (opOf(g, n) === "pointer/set" && cfgPointer(n) === c.pointer) n.values.value = litOf(g, c.sig as Sig, c.W); })
  },
  {
    id: "invalid-accepted", description: "Viewer accepts the invalid write (a wrong type, a read-only property, a bad index): the attempt answers out instead of err", covers: [N("pointer/set")],
    applies: (_p, c) => c.value === "invalid",
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => acceptAttempt(g, c, nodes))
  }
];
function acceptAttempt(g: Json, c: CellRecord, nodes: Json[]): void {
  for (const n of nodes)
    if (n.extras?.sem === "attempt") {
      if (opOf(g, n) === "pointer/set") {
        n.configuration.pointer.value[0] = c.pointer;
        n.configuration.type.value[0] = typeOf(g, c.sig as string);
        n.values = { value: litOf(g, c.sig as Sig, c.W) };
      } else n.values.duration = { type: typeOf(g, "float"), value: [0.1] };
    }
}

const interpMutants: WriterMutant[] = [
  {
    id: "interp-ignored", description: "Viewer does not interpolate properties (the property is unresolvable: err)", covers: [N("pointer/interpolate")],
    applies: notInvalid,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (SETTERS.includes(opOf(g, n))) n.configuration.pointer.value[0] = UNRESOLVABLE; })
  },
  {
    id: "interp-wrong-property", description: "Viewer interpolates the neighbouring property instead of the addressed one", covers: [N("pointer/interpolate")],
    applies: (_p, c) => c.value !== "invalid" && !!siblingPointer(c.pointer) && !DEPTH_RANGE.test(c.pointer),
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => { for (const n of nodes) if (opOf(g, n) === "pointer/interpolate" && cfgPointer(n) === c.pointer) n.configuration.pointer.value[0] = siblingPointer(c.pointer)!; })
  },
  {
    id: "duration-halved", description: "Viewer runs the interpolation in half the requested duration (the half-way check sees the target already)", covers: [N("pointer/interpolate")],
    applies: notInvalid,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (n.extras?.sem === "interp") n.values.duration.value[0] /= 2; })
  },
  {
    id: "never-reaches-end", description: "Viewer's interpolation stops half way (the target value is never reached)", covers: [N("pointer/interpolate")],
    applies: notInvalid,
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => {
      const w = flat(c.W), v = flat(c.V);
      for (const n of nodes) if (n.extras?.sem === "interp") n.values.value = litOf(g, c.sig as Sig, v.map((x, k) => (x + w[k]) / 2));
    })
  },
  {
    id: "never-done", description: "Viewer's pointer/interpolate never activates `done`", covers: [N("pointer/interpolate")],
    applies: notInvalid,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (n.extras?.sem === "interp" && n.flows) delete n.flows.done; })
  },
  {
    id: "invalid-accepted", description: "Viewer accepts a NaN duration: the interpolation starts and answers out instead of err", covers: [N("pointer/interpolate")],
    applies: (_p, c) => c.value === "invalid",
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => acceptAttempt(g, c, nodes))
  }
];

const animMutants: WriterMutant[] = [
  {
    id: "start-refused", description: "Viewer's animation/start refuses the animation (a null reference: err): the clip never plays", covers: [N("animation/start")],
    applies: () => true,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (n.extras?.sem === "start") n.values.animation = { type: typeOf(g, "ref") }; })
  },
  ...animStep.mutants.filter((m) => m.id === "channel-dropped" || m.id === "sibling-slot")
];

const varMutants: WriterMutant[] = [
  {
    id: "variable-stale", description: "Viewer's variable/set does not store the computed value: variable/get keeps returning the initial value (the decoy)", covers: [N("variable/set"), N("variable/get")],
    applies: () => true,
    rewrite: (json, cells) => eachCell(json, cells, (g, c, nodes) => { for (const n of nodes) if (n.extras?.sem === "acc") n.values = { [Object.keys(n.values)[0]]: litOf(g, c.sig as Sig, c.W) }; })
  },
  {
    id: "set-ignored", description: "Viewer does not apply pointer writes (the property is unresolvable: every write answers err)", covers: [N("pointer/set")],
    applies: () => true,
    rewrite: (json, cells) => eachCell(json, cells, (g, _c, nodes) => { for (const n of nodes) if (opOf(g, n) === "pointer/set") n.configuration.pointer.value[0] = UNRESOLVABLE; })
  }
];

// ---------------------------------------------------------------------------------------------------------------------
// Writers

const GRAPH = ["KHR_interactivity"];
type Kind = "set" | "interpolate" | "animStart" | "variable";
const KINDS: Record<Kind, { triggers: Trigger[]; values: ValueClass[]; label: string; summary: string; after: (a: WriterAxes) => number; mutants: WriterMutant[]; extensions: string[] }> = {
  set: {
    triggers: ["onStart", "onTick", "receive", "delay", "select"], values: ["typical", "boundary", "invalid"], label: "interactivity pointer/set", after: () => 0.35, extensions: [],
    summary: "KHR_interactivity pointer/set of V (read W back, write, read V back; a failed check puts W back) on the trigger onStart / onTick / receive / delay / select; value classes typical, boundary, invalid (a write that must be rejected)",
    mutants: setMutants
  },
  interpolate: {
    triggers: ["onStart", "onTick"], values: ["typical", "invalid"], label: "interactivity pointer/interpolate", after: (a) => (a.value === "invalid" ? 0.35 : INTERP_DUR + SETTLE + 0.25), extensions: [],
    summary: "KHR_interactivity pointer/interpolate W -> V over 0.5 s (linear), judged on the graph's own onTick clock: on the line half way, `done` at the duration, V afterwards; invalid: a NaN duration must answer err",
    mutants: interpMutants
  },
  animStart: {
    triggers: ["onStart", "delay"], values: ["typical"], label: "interactivity animation/start", after: () => CLIP.capture, extensions: [POINTER],
    summary: "KHR_interactivity animation/start of a KHR_animation_pointer STEP clip (0: W, 0.1: V, 0.4: W, 0.5: W) on the trigger onStart / delay, captured 0.25 s later: the two extensions together",
    mutants: animMutants
  },
  variable: {
    triggers: ["onStart", "receive"], values: ["typical"], label: "interactivity variable path", after: () => 0.35, extensions: [],
    summary: "KHR_interactivity value path: V computed as W + (V - W) * 1 from variables, variable/set -> variable/get -> pointer/set, on the trigger onStart / receive",
    mutants: varMutants
  }
};

function iaWriter(kind: Kind): Writer {
  const k = KINDS[kind];
  const id = `ia.${kind}`;
  const accepts = ia(id, k.triggers, k.values);
  return {
    id, label: k.label, summary: k.summary, triggers: k.triggers, values: k.values, extensions: [...GRAPH, ...k.extensions],
    time: undefined,
    valid(p, a = { trigger: k.triggers[0], value: "typical" }) {
      const v = accepts(p, a);
      if (v !== true) return v;
      if (kind === "interpolate" && !p.invalid && !interpolatable(p)) return "pointer/interpolate takes float / floatN / quaternion values only (bool, int and ref graphs are rejected, l.4194-4196)";
      if (kind === "animStart" && !p.invalid) { const d = drivable(p); if (d !== true) return d; }
      return true;
    },
    build(st, probe, axes = { trigger: k.triggers[0], value: "typical" }): Staged {
      const { staged, sheet, button } = prepare(st, probe, axes);
      const ptr = staged.pointer;
      const sig = probe.sig === "float[]" ? ("float" as Sig) : sigOf(probe);
      const payload = axes.trigger === "receive" && kind === "set" && axes.value !== "invalid" ? { sig, value: targetOf(probe, axes) } : undefined;
      let body: (ctx: CellCtx) => void;
      if (kind === "set") { const b = setBody(probe, ptr, axes); body = (ctx) => b(ctx, ctx.payload); }
      else if (kind === "interpolate") body = interpBody(probe, ptr, axes);
      else if (kind === "variable") body = variableBody(probe, ptr, axes);
      else {
        const animation = st.doc.json.animations?.length ?? 0;
        addClip(st, probe, ptr, animation);
        body = animBody(probe, ptr, animation);
      }
      sheet.cell({ probe, pointer: ptr, sig, W: probe.W, payload, button, noEarly: probe.sig === "float[]" }, body);
      return staged;
    },
    endSheet: (doc) => finishSheet(doc),
    timing(a, n): IaTiming {
      const last = a.trigger === "select" ? CLICK_AT(n - 1) : FIRE_AT[a.trigger as Exclude<Trigger, "none" | "select">];
      return {
        duration: Math.round((last + k.after(a)) * 1000) / 1000,
        ...(a.trigger === "select" ? { clicks: Array.from({ length: n }, (_, c) => ({ t: CLICK_AT(c), cell: c })) } : {})
      };
    },
    mutants: [...k.mutants, ...triggerMutants]
  };
}

export const iaSet = iaWriter("set");
export const iaInterpolate = iaWriter("interpolate");
export const iaAnimStart = iaWriter("animStart");
export const iaVariable = iaWriter("variable");

