/**
 * The behaviour graph of one interactivity SHEET of the matrix (writers ia.*): one graph per asset, one chain per cell (probe), the same TRIGGER for every cell.
 * The cells of a sheet never share state except the trigger (every cell writes its own probe, owns its custom event / selectable button), so one cell's write cannot touch
 * another cell's probe.
 *
 * Triggers (what makes a cell run its writer; `fire(node)` of a cell connects the trigger to the cell's first flow node):
 *  onStart  event/onStart -> flow/sequence -> every cell.
 *  onTick   the 3rd event/onTick (a tick counter, ON_TICK_N) -> flow/sequence -> every cell. One tick earlier (tick 1) every cell captures that its property still holds the
 *           decoy (the `early` row: a write that happens before the trigger is a failure).
 *  receive  onStart -> event/send (custom event `cts.<cell>` carrying the target value V as payload) -> the cell's event/receive. A cell takes V from the payload.
 *  delay    onStart arms a tick counter; the DELAY_TICKS-th event/onTick after it fires the cells (NOT flow/setDelay: the Sample Renderer's delay is a wall-clock timer, see
 *           ptr/interp.ts); the `early` row is captured half way (tick DELAY_TICKS / 2).
 *  select   event/onSelect of the cell's own selectable button quad; the harness clicks the buttons one after the other (scripted input, harness/steps.ts).
 */
import type { Doc } from "../builder/doc";
import { SubCtx } from "../features/interactivity/asset";
import { GraphBuilder, extensionOf, type Sig, type Src } from "../features/interactivity/graph";
import { close, pget } from "../features/interactivity/ptr/kit";
import type { Probe, V } from "../probes";
import type { Trigger } from "./types";

export const ON_TICK_N = 3;
export const DELAY_TICKS = 30;
export const TICK_HZ = 60;
/** Seconds after the start of the graph when a trigger fires the cells (select: the click of cell k). */
export const FIRE_AT: Record<Exclude<Trigger, "none" | "select">, number> = { onStart: 0.05, onTick: ON_TICK_N / TICK_HZ, receive: 0.1, delay: DELAY_TICKS / TICK_HZ };
export const CLICK_AT = (k: number): number => Math.round((0.1 + 0.05 * k) * 1000) / 1000;
export const fireAt = (trigger: Trigger, k: number): number => (trigger === "select" ? CLICK_AT(k) : trigger === "none" ? 0 : FIRE_AT[trigger]);
const pad2 = (i: number) => String(i).padStart(2, "0");

export interface CellOpts {
  probe: Probe;
  /** Object Model pointer of the property in the asset, its value signature (not float[]) and the decoy W: the `early` row reads it back. */
  pointer: string;
  sig: Sig;
  W: V;
  /** The value the receive trigger carries as its event payload (the cell reads the payload instead of a constant). */
  payload?: { sig: Sig; value: V };
  /** The selectable button quad of the cell (select trigger). */
  button?: number;
  /** Skip the early capture (properties the graph cannot read back, float[]). */
  noEarly?: boolean;
}
export interface CellCtx {
  c: SubCtx;
  g: GraphBuilder;
  index: number;
  /** Reader of the `early` capture (tick triggers): the property still held the decoy before the trigger fired. */
  early?: Src;
  /** The payload value (receive trigger with `payload`). */
  payload?: Src;
  /** Connect the trigger to `node` (its `in`): the cell owns its entry instead of using the chain of `c`. */
  fire(node: number): void;
}

export class IaSheet {
  readonly g = new GraphBuilder();
  private cells = 0;
  private seq = -1; // flow/sequence that fires the cells (onStart / onTick / delay) or sends the events (receive)
  private early = -1; // flow/sequence of the early captures (tick triggers)
  constructor(readonly trigger: Trigger) {
    const g = this.g;
    g.type("ref");
    const tag = (n: number, sem?: string): number => { g.nodes[n].extras = { cts: "trigger", ...(sem ? { sem } : {}) }; return n; };
    if (trigger === "onStart" || trigger === "receive") {
      const start = tag(g.node("event/onStart"));
      this.seq = tag(g.node("flow/sequence"));
      g.link(start, "out", this.seq);
    } else if (trigger === "onTick" || trigger === "delay") {
      const delay = trigger === "delay";
      const F = delay ? DELAY_TICKS : ON_TICK_N;
      const E = Math.floor(F / 2);
      const n = g.variable("int", 0, "ticks");
      let from: { node: number; socket: string };
      let armed = -1;
      if (delay) {
        armed = g.variable("bool", false, "armed");
        const start = tag(g.node("event/onStart"));
        const arm = tag(g.node("variable/set", { config: { variables: [armed] }, values: { [String(armed)]: g.b(true) } }));
        g.link(start, "out", arm);
      }
      const tick = tag(g.node("event/onTick"));
      from = { node: tick, socket: "out" };
      if (delay) {
        const brA = tag(g.node("flow/branch", { values: { condition: g.get(armed) } }));
        g.link(tick, "out", brA);
        from = { node: brA, socket: "true" };
      }
      const inc = tag(g.node("variable/set", { config: { variables: [n] }, values: { [String(n)]: g.val("math/add", { a: g.get(n), b: g.i(1) }) } }));
      g.link(from.node, from.socket, inc);
      const sq = tag(g.node("flow/sequence"));
      g.link(inc, "out", sq);
      const eqE = g.val("math/eq", { a: g.get(n), b: g.i(E) });
      const brE = tag(g.node("flow/branch", { values: { condition: eqE } }));
      tag(eqE.node, "early");
      g.link(sq, "00", brE);
      this.early = tag(g.node("flow/sequence"));
      g.link(brE, "true", this.early);
      const eqF = g.val("math/eq", { a: g.get(n), b: g.i(F) });
      const brF = tag(g.node("flow/branch", { values: { condition: eqF } }));
      tag(eqF.node, "fire");
      g.link(sq, "01", brF);
      this.seq = tag(g.node("flow/sequence"));
      g.link(brF, "true", this.seq);
    }
  }

  /** Build the cell `body` and connect it to the trigger. `body` builds the cell's chain with `ctx.c` (an own entry: `ctx.fire`). */
  cell(o: CellOpts, body: (ctx: CellCtx) => void): number {
    const g = this.g;
    const i = this.cells++;
    const first = g.nodes.length;
    const id = o.probe.id;
    const c = new SubCtx(g, id, finishCell(g, id));
    let early: Src | undefined;
    if (this.early >= 0 && !o.noEarly) {
      const v = g.variable("bool", false, `Early_${id}`);
      const cur = pget(g, o.pointer, o.sig);
      const set = g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: g.and([cur.ok, close(g, o.sig, cur.v, o.W)]) } });
      g.link(this.early, pad2(i), set);
      early = g.get(v);
    }
    let recv = -1, sel = -1, payload: Src | undefined;
    if (this.trigger === "receive") {
      const ev = g.event(`cts.${i}`, o.payload ? { v: { sig: o.payload.sig } } : undefined);
      const send = g.node("event/send", { config: { event: ev }, values: o.payload ? { v: g.konst(o.payload.sig, o.payload.value) } : {} });
      g.link(this.seq, pad2(i), send);
      recv = g.node("event/receive", { config: { event: ev } });
      if (o.payload) payload = g.out(recv, "v");
    } else if (this.trigger === "select") {
      if (o.button === undefined) throw new Error(`${id}: the select trigger needs the cell's button`);
      sel = g.node("event/onSelect", { config: { nodeIndex: o.button } });
    }
    const fire = (node: number): void => {
      if (recv >= 0) g.link(recv, "out", node);
      else if (sel >= 0) g.link(sel, "out", node);
      else g.link(this.seq, pad2(i), node);
    };
    body({ c, g, index: i, early, payload, fire });
    if (!c.done) throw new Error(`cell ${id} did not finish`);
    if (!c.ownEntry) fire(c.entry);
    for (let k = first; k < g.nodes.length; k++) g.nodes[k].extras = { ...(g.nodes[k].extras ?? {}), cts: String(i) };
    return i;
  }

  /** Add the graph to the asset. */
  attach(doc: Doc): void {
    doc.json.extensions = { ...(doc.json.extensions ?? {}), KHR_interactivity: extensionOf(this.g) };
  }
}

/** `finish` of a matrix cell: the rows go to variables (the reference interpreter and the tests read them), HasPassed follows the branch on `pass`, `reveal` (optional) is the write that makes the probe green. */
function finishCell(g: GraphBuilder, id: string) {
  const passVar = g.variable("bool", false, `TestResult_HasPassed_${id}`);
  return (c: SubCtx, pass: Src, rows: Src[], reveal?: (() => number) | null, onFail?: () => number): void => {
    const vars = rows.map((r, k) => ({ v: g.variable("bool", false, `TestResult_Row_${id}#${k}`), r }));
    if (vars.length) c.step(g.node("variable/set", { config: { variables: vars.map((x) => x.v) }, values: Object.fromEntries(vars.map((x) => [String(x.v), x.r])) }));
    const branch = g.node("flow/branch", { values: { condition: pass } });
    c.step(branch);
    const set = reveal ? reveal() : -1;
    const mark = g.node("variable/set", { config: { variables: [passVar] }, values: { [String(passVar)]: g.b(true) } });
    if (onFail) g.link(branch, "false", onFail());
    if (set >= 0) { g.link(branch, "true", set); g.link(set, "out", mark); } else g.link(branch, "true", mark);
  };
}

const sheets = new WeakMap<Doc, IaSheet>();
/** The sheet graph of `doc` (created with the first cell). */
export function sheetOf(doc: Doc, trigger: Trigger): IaSheet {
  let s = sheets.get(doc);
  if (!s) sheets.set(doc, (s = new IaSheet(trigger)));
  return s;
}
export const finishSheet = (doc: Doc): void => { const s = sheets.get(doc); if (s) { s.attach(doc); sheets.delete(doc); } };
