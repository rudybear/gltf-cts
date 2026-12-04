/**
 * Hand-built flow / variable / event / delay / debug cells (graph built with GraphBuilder because they need exact node, socket and
 * configuration forms: output-socket ids, `cases`, `inputFlows`, `isLoop`, event payloads ...). Each cell folds what happened into int
 * variables (an order log: log = log * 10 + digit) and compares with the spec-derived expectation inside the graph.
 */
import { matches } from "./check";
import type { CellDef, SubCtx } from "./asset";
import { GraphBuilder, type Src } from "./graph";

const N = (id: string) => `KHR_interactivity/node:${id}`;
type G = GraphBuilder;

const setVar = (g: G, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });
/** log = log * 10 + digit (int arithmetic; digit may be a socket). */
const logSet = (g: G, v: number, digit: Src | number): number =>
  setVar(g, v, g.val("math/add", { a: g.val("math/mul", { a: g.get(v), b: g.i(10) }), b: typeof digit === "number" ? g.i(digit) : digit }));
const addSet = (g: G, v: number, e: Src): number => setVar(g, v, g.val("math/add", { a: g.get(v), b: e }));
/** Link nodes[i].out -> nodes[i+1].in in order. */
const chain = (g: G, nodes: number[]): number => {
  for (let i = 0; i + 1 < nodes.length; i++) g.link(nodes[i], "out", nodes[i + 1]);
  return nodes[nodes.length - 1];
};
const eqI = (g: G, v: number, x: number): Src => g.eq(g.get(v), g.i(x));

/** Run `build`, then finish the cell with `pass(g)`. */
function flowCell(def: Omit<CellDef, "emit" | "covers"> & { covers: string[]; duration?: number; build(ctx: SubCtx, g: G): Src | Src[] }): CellDef {
  return {
    ...def,
    covers: def.covers.map((x) => (x.startsWith("KHR_") ? x : N(x))),
    emit(ctx) {
      if (def.duration) ctx.duration = def.duration;
      const first = ctx.g.nodes.length;
      const r = def.build(ctx, ctx.g);
      // tag the nodes under test: operations this cell claims in `covers` (helpers such as flow/for drivers or variable/set loggers are not)
      const ops = new Set(def.covers.map((x) => (x.startsWith("KHR_") ? x.slice(N("").length) : x)).filter((x) => !x.includes(".config:")));
      ctx.g.nodes.forEach((n, i) => { if (i >= first && ops.has(ctx.g.decls[n.declaration].op)) ctx.g.tag(i, def.id); });
      const rows = Array.isArray(r) ? r : [r];
      ctx.finish(ctx.g.and(rows), rows);
    }
  };
}

export function flowCells(): CellDef[] {
  const cells: CellDef[] = [];
  const spec = (l: string) => `Specification.adoc ${l}`;

  cells.push(flowCell({
    id: "flow/sequence", label: ["flow/sequence", "ids 00,01,02"], spec: spec("l.3266-3281"), covers: ["flow/sequence"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const seq = g.node("flow/sequence");
      ctx.step(seq, "in", null);
      // output sockets are activated in ascending id order; the last one ("zz") starts the check
      for (const [id, d] of [["02", 3], ["00", 1], ["01", 2]] as [string, number][]) g.link(seq, id, logSet(g, log, d));
      ctx.setTails([{ node: seq, socket: "zz" }]);
      return eqI(g, log, 123);
    }
  }));
  cells.push(flowCell({
    id: "flow/sequence#order", label: ["flow/sequence", "ids 1,10,2,9"], spec: spec("l.234-266 (UTF-16 code unit order: 10 < 9)"), covers: ["flow/sequence"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const seq = g.node("flow/sequence");
      ctx.step(seq, "in", null);
      for (const [id, d] of [["9", 4], ["1", 1], ["2", 3], ["10", 2]] as [string, number][]) g.link(seq, id, logSet(g, log, d));
      ctx.setTails([{ node: seq, socket: "z" }]);
      return eqI(g, log, 1234);
    }
  }));
  cells.push(flowCell({
    id: "flow/branch", label: ["flow/branch", "true and false"], spec: spec("l.3283-3299"), covers: ["flow/branch"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const b1 = ctx.step(g.node("flow/branch", { values: { condition: g.b(true) } }), "in", null);
      const t1 = logSet(g, log, 1), f1 = logSet(g, log, 2);
      g.link(b1, "true", t1); g.link(b1, "false", f1);
      const b2 = g.node("flow/branch", { values: { condition: g.b(false) } });
      g.link(t1, "out", b2); g.link(f1, "out", b2);
      const t2 = logSet(g, log, 3), f2 = logSet(g, log, 4);
      g.link(b2, "true", t2); g.link(b2, "false", f2);
      ctx.setTails([{ node: t2, socket: "out" }, { node: f2, socket: "out" }]);
      return eqI(g, log, 14);
    }
  }));
  cells.push(flowCell({
    id: "flow/switch", label: ["flow/switch", "cases 1,5,-1"], spec: spec("l.3301-3363"), covers: ["flow/switch", "flow/switch.config:cases"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      let prev: number[] = [];
      let first = -1;
      for (const sel of [5, 7, -1, 1]) {
        const sw = g.node("flow/switch", { config: { cases: [1, 5, -1] }, values: { selection: g.i(sel) } });
        if (first < 0) first = sw;
        for (const p of prev) g.link(p, "out", sw);
        const outs: [string, number][] = [["1", 1], ["5", 2], ["-1", 3], ["default", 9]];
        prev = outs.map(([id, d]) => { const n = logSet(g, log, d); g.link(sw, id, n); return n; });
      }
      ctx.step(first, "in", null);
      ctx.setTails(prev.map((node) => ({ node, socket: "out" })));
      return eqI(g, log, 2931);
    }
  }));
  cells.push(flowCell({
    id: "flow/while", label: ["flow/while", "3x, then completed"], spec: spec("l.3365-3388"), covers: ["flow/while"],
    build(ctx, g) {
      const i = g.variable("int", 0), log = g.variable("int", 0);
      const w = g.node("flow/while", { values: { condition: g.val("math/lt", { a: g.get(i), b: g.i(3) }) } });
      ctx.step(w, "in", null);
      const inc = addSet(g, i, g.i(1));
      g.link(w, "loopBody", inc);
      const body = logSet(g, log, 1);
      g.link(inc, "out", body);
      const done = logSet(g, log, 9);
      g.link(w, "completed", done);
      ctx.setTails([{ node: done, socket: "out" }]);
      return eqI(g, log, 1119);
    }
  }));
  cells.push(flowCell({
    id: "flow/for", label: ["flow/for", "0..3 and index"], spec: spec("l.3390-3425"), covers: ["flow/for"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const f = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(3) } });
      ctx.step(f, "in", null);
      const body = logSet(g, log, g.val("math/add", { a: g.out(f, "index"), b: g.i(1) }));
      g.link(f, "loopBody", body);
      const done = logSet(g, log, 9);
      g.link(f, "completed", done);
      ctx.setTails([{ node: done, socket: "out" }]);
      return eqI(g, log, 1239);
    }
  }));
  cells.push(flowCell({
    id: "flow/for#negative", label: ["flow/for", "-3..0, empty, initialIndex"], spec: spec("l.3390-3425 (index = startIndex; empty range -> completed; index before activation = initialIndex)"), covers: ["flow/for", "flow/for.config:initialIndex"],
    build(ctx, g) {
      const sum = g.variable("int", 0), seen = g.variable("int", 0), ini = g.variable("int", 0);
      // flow edges only point to later nodes, but a sequence can run the later `rec` BEFORE the earlier `f`
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const f = g.node("flow/for", { config: { initialIndex: 7 }, values: { startIndex: g.i(-3), endIndex: g.i(0) } });
      const rec = setVar(g, ini, g.out(f, "index")); // read before f ever ran: initialIndex
      g.link(s0, "00", rec);
      g.link(s0, "01", f);
      const body = addSet(g, sum, g.out(f, "index"));
      g.link(f, "loopBody", body);
      const f2 = g.node("flow/for", { values: { startIndex: g.i(5), endIndex: g.i(5) } });
      g.link(f, "completed", f2);
      const body2 = addSet(g, seen, g.i(100));
      g.link(f2, "loopBody", body2);
      const done2 = addSet(g, seen, g.i(1));
      g.link(f2, "completed", done2);
      ctx.setTails([{ node: done2, socket: "out" }]);
      return [eqI(g, sum, -6), eqI(g, seen, 1), eqI(g, ini, 7), g.eq(g.out(f2, "index"), g.i(5))];
    }
  }));
  cells.push(flowCell({
    id: "flow/doN", label: ["flow/doN", "N=3 of 5, reset"], spec: spec("l.3427-3454"), covers: ["flow/doN"],
    build(ctx, g) {
      const cnt = g.variable("int", 0), cc = g.variable("int", 0), cnt2 = g.variable("int", -1);
      const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(5) } });
      ctx.step(loop, "in", null);
      const s2 = g.node("flow/sequence");
      g.link(loop, "completed", s2);
      const d = g.node("flow/doN", { values: { n: g.i(3) } });
      g.link(loop, "loopBody", d);
      const inc = addSet(g, cnt, g.i(1));
      g.link(d, "out", inc);
      const rec = setVar(g, cc, g.out(d, "currentCount")); // runs before the reset
      const rec2 = setVar(g, cnt2, g.out(d, "currentCount")); // runs after the reset
      g.link(s2, "00", rec);
      g.link(s2, "01", d, "reset");
      g.link(s2, "02", rec2);
      ctx.setTails([{ node: s2, socket: "03" }]);
      return [eqI(g, cnt, 3), eqI(g, cc, 3), eqI(g, cnt2, 0)];
    }
  }));
  cells.push(flowCell({
    id: "flow/multiGate", label: ["flow/multiGate", "sequential, loop, reset"], spec: spec("l.3456-3508"), covers: ["flow/multiGate", "flow/multiGate.config:isLoop", "flow/multiGate.config:isRandom"],
    build(ctx, g) {
      const log = g.variable("int", 0), logL = g.variable("int", 0), logR = g.variable("int", 0);
      const mk = (cfg: Record<string, boolean>, lv: number, count: number, resetAfter: number, extra?: (loop: number) => void) => {
        const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(count) } });
        const mg = g.node("flow/multiGate", { config: cfg });
        g.link(loop, "loopBody", mg);
        const outs = ["0", "1", "2"].map((id, k) => { const n = logSet(g, lv, k + 1); g.link(mg, id, n); return n; });
        void outs; void resetAfter; void extra;
        return { loop, mg };
      };
      // sequential, no loop: 4 activations -> outputs 0,1,2 then nothing
      const a = mk({ isRandom: false, isLoop: false }, log, 4, 0);
      ctx.step(a.loop, "in", null);
      // looping: 5 activations -> 0,1,2,0,1
      const b = mk({ isRandom: false, isLoop: true }, logL, 5, 0);
      g.link(a.loop, "completed", b.loop);
      // random without loop: every output exactly once in 3 activations (digit 1,2,3 summed)
      const c = mk({ isRandom: true, isLoop: false }, logR, 3, 0);
      g.link(b.loop, "completed", c.loop);
      ctx.setTails([{ node: c.loop, socket: "completed" }]);
      return [eqI(g, log, 123), g.eq(g.out(a.mg, "lastIndex"), g.i(2)), eqI(g, logL, 12312), g.eq(g.out(b.mg, "lastIndex"), g.i(1)), g.eq(g.val("math/rem", { a: g.get(logR), b: g.i(9) }), g.i(6 % 9))];
    }
  }));
  /**
   * isRandom (l.3456-3510): "a random not used output flow each time until all are done". Observable parts: every one of R rounds (reset, then 4 activations of a
   * 3-output gate) fires each output exactly once (the log is a permutation of 123, `lastIndex` is the last fired output, the 4th activation does nothing), and the
   * order is NOT always the sequential 0, 1, 2: a gate that ignores isRandom produces 123 in all R rounds, while a random one does so with probability 6^-R (R = 16: 3.6e-13).
   * This is a statistical oracle: an engine whose "random" order happens to be sequential in every round (not random at all) fails it by design.
   */
  const ROUNDS = 16;
  cells.push(flowCell({
    id: "flow/multiGate#random", label: ["flow/multiGate", "isRandom: 16 rounds"], spec: spec("l.3460-3510 (isRandom: a random not used output each time; the order must not always be sequential)"), covers: ["flow/multiGate", "flow/multiGate.config:isRandom"],
    build(ctx, g) {
      const L = g.variable("int", 0), bad = g.variable("int", 0), seqN = g.variable("int", 0);
      const outer = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(ROUNDS) } });
      ctx.step(outer, "in", null);
      const seq = g.node("flow/sequence");
      g.link(outer, "loopBody", seq);
      const clear = setVar(g, L, g.i(0));
      g.link(seq, "00", clear);
      const inner = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(4) } });
      g.link(seq, "02", inner);
      const mg = g.node("flow/multiGate", { config: { isRandom: true, isLoop: false } });
      g.link(seq, "01", mg, "reset");
      g.link(inner, "loopBody", mg);
      ["0", "1", "2"].forEach((id, k) => g.link(mg, id, logSet(g, L, k + 1)));
      const l = g.get(L);
      const isPerm = [123, 132, 213, 231, 312, 321].map((p) => g.eq(l, g.i(p))).reduce((a, b) => g.or2(a, b));
      const lastOk = g.eq(g.out(mg, "lastIndex"), g.val("math/sub", { a: g.val("math/rem", { a: l, b: g.i(10) }), b: g.i(1) }));
      const sel = (cond: Src, yes: number, no: number): Src => g.val("math/select", { condition: cond, a: g.i(yes), b: g.i(no) });
      const upBad = addSet(g, bad, sel(g.and([isPerm, lastOk]), 0, 1));
      g.link(inner, "completed", upBad);
      const upSeq = addSet(g, seqN, sel(g.eq(l, g.i(123)), 1, 0));
      g.link(upBad, "out", upSeq);
      ctx.setTails([{ node: outer, socket: "completed" }]);
      return [eqI(g, bad, 0), g.val("math/lt", { a: g.get(seqN), b: g.i(ROUNDS) })];
    }
  }));
  return cells;
}

export function flowCells2(): CellDef[] {
  const cells: CellDef[] = [];
  const spec = (l: string) => `Specification.adoc ${l}`;
  const loopOver = (g: G, ctx: SubCtx, n: number, first: boolean, prev?: { node: number; socket: string }): { loop: number } => {
    const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(n) } });
    if (first) ctx.step(loop, "in", null);
    else g.link(prev!.node, prev!.socket, loop);
    return { loop };
  };
  cells.push(flowCell({
    id: "flow/waitAll", label: ["flow/waitAll", "3 inputs, reset"], spec: spec("l.3510-3561"), covers: ["flow/waitAll", "flow/waitAll.config:inputFlows"],
    build(ctx, g) {
      const log = g.variable("int", 0), rem = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const w = g.node("flow/waitAll", { config: { inputFlows: 3 } });
      const outN = logSet(g, log, 1), doneN = logSet(g, log, 2);
      g.link(w, "out", outN); g.link(w, "completed", doneN);
      const recRem = setVar(g, rem, g.out(w, "remainingInputs"));
      // activations: 0, 1, 1 (again), 2  -> out, out, out, completed
      ["00", "01", "02", "03"].forEach((id, k) => g.link(s0, id, w, ["0", "1", "1", "2"][k]));
      g.link(s0, "04", recRem);
      ctx.setTails([{ node: recRem, socket: "out" }]);
      return [eqI(g, log, 1112), eqI(g, rem, 0)];
    }
  }));
  cells.push(flowCell({
    id: "flow/throttle", label: ["flow/throttle", "out, throttled, err, reset"], spec: spec("l.3563-3602"), covers: ["flow/throttle"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const t = g.node("flow/throttle", { values: { duration: g.f(1000) } });
      const o = logSet(g, log, 1), er = logSet(g, log, 2);
      g.link(t, "out", o); g.link(t, "err", er);
      const tn = g.node("flow/throttle", { values: { duration: g.f(-1) } });
      const o2 = logSet(g, log, 3), er2 = logSet(g, log, 4);
      g.link(tn, "out", o2); g.link(tn, "err", er2);
      // in, in (throttled: nothing), reset, in (out again); then an invalid (negative) duration -> err
      ["00", "01"].forEach((id) => g.link(s0, id, t));
      g.link(s0, "02", t, "reset");
      g.link(s0, "03", t);
      g.link(s0, "04", tn);
      ctx.setTails([{ node: s0, socket: "05" }]);
      return eqI(g, log, 114);
    }
  }));
  cells.push(flowCell({
    id: "flow/setDelay", label: ["flow/setDelay", "done after 0.2 s, err"], spec: spec("l.3606-3652"), covers: ["flow/setDelay", "flow/cancelDelay"], duration: 0.5,
    build(ctx, g) {
      const log = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      const done1 = logSet(g, log, 1);
      g.link(d1, "done", done1);
      const bad = g.node("flow/setDelay", { values: { duration: g.f(-1) } });
      const err = logSet(g, log, 7);
      g.link(bad, "err", err);
      const d2 = g.node("flow/setDelay", { values: { duration: g.f(0.4) } });
      g.link(s0, "00", d1); g.link(s0, "01", bad); g.link(s0, "02", d2);
      // d2 done: the check (log = 7 from the err flow, then 71 from d1.done)
      ctx.setTails([{ node: d2, socket: "done" }]);
      return eqI(g, log, 71);
    }
  }));
  cells.push(flowCell({
    id: "flow/cancelDelay", label: ["flow/cancelDelay", "cancelled never fires"], spec: spec("l.3654-3676"), covers: ["flow/cancelDelay", "flow/setDelay"], duration: 0.6,
    build(ctx, g) {
      const log = g.variable("int", 0);
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      ctx.step(d1, "in", "out");
      const never = logSet(g, log, 1);
      g.link(d1, "done", never);
      const c = g.node("flow/cancelDelay", { values: { delay: g.out(d1, "lastDelay") } });
      ctx.step(c);
      const d2 = g.node("flow/setDelay", { values: { duration: g.f(0.4) } });
      ctx.step(d2);
      ctx.setTails([{ node: d2, socket: "done" }]);
      return eqI(g, log, 0);
    }
  }));
  cells.push(flowCell({
    id: "variable/get+set", label: ["variable/*", "initial values, set"], spec: spec("l.357-382, 3682-3758"), covers: ["variable/get", "variable/get.config:variable", "variable/set", "KHR_interactivity/node:variable/set.config:variables"],
    build(ctx, g) {
      const vb = g.variable("bool", true), vi = g.variable("int", -5), vf = g.variable("float", 2.5), v3 = g.variable("float3", [1, 2, 3]);
      const dn = g.variable("float"), di = g.variable("int"), db = g.variable("bool"), d3 = g.variable("float3");
      const rows: Src[] = [
        matches(g, "bool", g.get(vb), true), matches(g, "int", g.get(vi), -5), matches(g, "float", g.get(vf), 2.5), matches(g, "float3", g.get(v3), [1, 2, 3]),
        g.val("math/isNaN", { a: g.get(dn) }), matches(g, "int", g.get(di), 0), matches(g, "bool", g.get(db), false),
        g.val("math/isNaN", { a: g.out(g.node("math/extract3", { values: { a: g.get(d3) } }), "1") })
      ];
      // one variable/set writing two variables
      const wi = g.variable("int", 0), wf = g.variable("float", 1);
      const set = g.node("variable/set", { config: { variables: [wi, wf] }, values: { [String(wi)]: g.i(42), [String(wf)]: g.f(-0.25) } });
      ctx.step(set);
      return [...rows, matches(g, "int", g.get(wi), 42), matches(g, "float", g.get(wf), -0.25)];
    }
  }));
  cells.push(flowCell({
    id: "variable/interpolate", label: ["variable/interpolate", "linear 0.2 s, err"], spec: spec("l.3760-3859"), covers: ["variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp"], duration: 0.6,
    build(ctx, g) {
      const v = g.variable("float", 0), mid = g.variable("float", -1), fin = g.variable("bool", false), err = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(0.2), p1: g.vec("float2", [0, 0]), p2: g.vec("float2", [1, 1]) } });
      const done = setVar(g, fin, g.b(true));
      g.link(it, "done", done);
      const bad = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(-1), p1: g.vec("float2", [0, 0]), p2: g.vec("float2", [1, 1]) } });
      const be = setVar(g, err, g.i(1));
      g.link(bad, "err", be);
      const half = g.node("flow/setDelay", { values: { duration: g.f(0.1) } });
      const rec = setVar(g, mid, g.get(v));
      g.link(half, "done", rec);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.4) } });
      g.link(s0, "00", it); g.link(s0, "01", bad); g.link(s0, "02", half); g.link(s0, "03", late);
      ctx.setTails([{ node: late, socket: "done" }]);
      return [matches(g, "float", g.get(v), 1), matches(g, "bool", g.get(fin), true), matches(g, "int", g.get(err), 1), g.and([g.val("math/gt", { a: g.get(mid), b: g.f(0) }), g.val("math/lt", { a: g.get(mid), b: g.f(1) })])];
    }
  }));
  cells.push(flowCell({
    id: "variable/interpolate#slerp", label: ["variable/interpolate", "useSlerp float4"], spec: spec("l.3760-3859 (useSlerp: spherical interpolation of a quaternion variable: unit length at every step)"),
    covers: ["variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp"], duration: 0.6,
    build(ctx, g) {
      const v = g.variable("float4", [0, 0, 0, 1]), mid = g.variable("float4", [0, 0, 0, 0]);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: true }, values: { value: g.vec("float4", [1, 0, 0, 0]), duration: g.f(0.2), p1: g.vec("float2", [0, 0]), p2: g.vec("float2", [1, 1]) } });
      const half = g.node("flow/setDelay", { values: { duration: g.f(0.1) } });
      const rec = setVar(g, mid, g.get(v));
      g.link(half, "done", rec);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.4) } });
      g.link(s0, "00", it); g.link(s0, "01", half); g.link(s0, "02", late);
      ctx.setTails([{ node: late, socket: "done" }]);
      const m = g.get(mid);
      const len2 = g.val("math/dot", { a: m, b: m });
      const x = g.out(g.node("math/extract4", { values: { a: m } }), "0");
      return [
        matches(g, "float4", g.get(v), [1, 0, 0, 0]),
        g.and([g.val("math/gt", { a: len2, b: g.f(0.999999) }), g.val("math/lt", { a: len2, b: g.f(1.000001) })]),
        g.and([g.val("math/gt", { a: x, b: g.f(0) }), g.val("math/lt", { a: x, b: g.f(1) })])
      ];
    }
  }));
  cells.push(flowCell({
    id: "event/onTick", label: ["event/onTick", "first tick: 0 and NaN"], spec: spec("l.4479-4500"), covers: ["event/onTick"], duration: 0.2,
    build(ctx, g) {
      const n = g.variable("int", 0), first = g.variable("bool", false), second = g.variable("bool", false);
      const tick = g.node("event/onTick");
      ctx.startAt(tick);
      const b0 = g.node("flow/branch", { values: { condition: g.eq(g.get(n), g.i(0)) } });
      ctx.step(b0, "in", null);
      const f = setVar(g, first, g.and([g.eq(g.out(tick, "timeSinceStart"), g.f(0)), g.val("math/isNaN", { a: g.out(tick, "timeSinceLastTick") })]));
      g.link(b0, "true", f);
      const b1 = g.node("flow/branch", { values: { condition: g.eq(g.get(n), g.i(1)) } });
      g.link(b0, "false", b1);
      g.link(f, "out", b1);
      const s = setVar(g, second, g.and([g.val("math/gt", { a: g.out(tick, "timeSinceStart"), b: g.f(0) }), g.val("math/gt", { a: g.out(tick, "timeSinceLastTick"), b: g.f(0) })]));
      g.link(b1, "true", s);
      const inc = addSet(g, n, g.i(1));
      g.link(b1, "false", inc); g.link(s, "out", inc);
      const gate = g.node("flow/branch", { values: { condition: g.eq(g.get(n), g.i(3)) } });
      g.link(inc, "out", gate);
      ctx.setTails([{ node: gate, socket: "true" }]);
      return [matches(g, "bool", g.get(first), true), matches(g, "bool", g.get(second), true)];
    }
  }));
  cells.push(flowCell({
    id: "event/onStart#order", label: ["event/onStart", "JSON order"], spec: spec("l.4462-4477 (several onStart nodes run in the order they appear in JSON)"), covers: ["event/onStart"],
    build(ctx, g) {
      const log = g.variable("int", 0);
      const a = g.node("event/onStart");
      ctx.startAt(a);
      ctx.step(logSet(g, log, 1));
      const b = g.node("event/onStart");
      ctx.startAt(b);
      ctx.step(logSet(g, log, 2));
      return eqI(g, log, 12);
    }
  }));
  cells.push(flowCell({
    id: "event/send+receive", label: ["event/send, receive", "int + float3 payload"], spec: spec("l.4550-4634"), covers: ["event/send", "event/receive", "event/receive.config:event", "event/send.config:event"], duration: 0.4,
    build(ctx, g) {
      const ev = g.event(undefined, { n: { sig: "int", value: [-1] }, v: { sig: "float3" } });
      const got = g.variable("int", 0), gv = g.variable("float3", [0, 0, 0]);
      const recv = g.node("event/receive", { config: { event: ev } });
      ctx.startAt(recv);
      const s1 = setVar(g, got, g.out(recv, "n"));
      ctx.step(s1);
      const s2 = setVar(g, gv, g.out(recv, "v"));
      ctx.step(s2);
      // sender (after the receiver in JSON order): start -> send -> later check
      const start = g.node("event/onStart");
      const send = g.node("event/send", { config: { event: ev }, values: { n: g.i(5), v: g.vec("float3", [1, 2, 3]) } });
      g.link(start, "out", send);
      const wait = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      g.link(send, "out", wait);
      ctx.tails = [{ node: wait, socket: "done" }];
      return [matches(g, "int", g.get(got), 5), matches(g, "float3", g.get(gv), [1, 2, 3])];
    }
  }));
  cells.push(flowCell({
    id: "debug/log", label: ["debug/log", "flow continues"], spec: spec("l.4640-4730"), covers: ["debug/log", "debug/log.config:severity", "debug/log.config:message"],
    build(ctx, g) {
      const ok = g.variable("bool", false);
      const x = g.variable("float", 1.5);
      const lg = g.node("debug/log", { config: { severity: 1, message: "value {x} and {{braces}}" }, values: { x: g.get(x) } });
      ctx.step(lg);
      ctx.step(setVar(g, ok, g.b(true)));
      return matches(g, "bool", g.get(ok), true);
    }
  }));
  /**
   * Invalid debug/log configuration (l.4670-4690): a severity that is not an int32 and a message that is not syntactically valid MUST fall back to the default configuration
   * (severity 0, empty message, NO input value sockets): the node still works and activates `out`; an extra value (x) matches no socket and is ignored. The text and the
   * severity of a log are "output to the user in an implementation-defined manner" (l.4660): nothing of it can be observed from the graph, only that the flow continues.
   */
  cells.push(flowCell({
    id: "debug/log#invalid-config", label: ["debug/log", "bad config: default"], spec: spec("l.4670-4690 (invalid severity / message: the default configuration MUST be used)"), covers: ["debug/log", "debug/log.config:severity", "debug/log.config:message", "KHR_interactivity/behaviour.config-defaults-fallback"],
    build(ctx, g) {
      const n = g.variable("int", 0);
      const x = g.variable("float", 1.5);
      const cfgs: Record<string, unknown>[] = [
        { severity: 1.5, message: "ok {x}" }, { severity: 3000000000, message: "ok" }, { severity: 1, message: "bad {x" }, { severity: 1, message: "bad }x" }
      ];
      cfgs.forEach((config, k) => {
        const lg = g.node("debug/log", { config: config as never, values: { x: g.get(x) } });
        if (k === 0) ctx.step(lg, "in", "out"); else ctx.step(lg);
        ctx.step(addSet(g, n, g.i(1)));
      });
      return eqI(g, n, cfgs.length);
    }
  }));
  void loopOver;
  return cells;
}

/** Cells that write the default sockets as omitted (spec l.5309: output socket defaults to "value"; l.5398: flow target socket defaults to "in"). */
export function defaultSocketCells(): CellDef[] {
  const wrap = (id: string, label: string[], specLine: string, build: (ctx: SubCtx, g: G) => Src | Src[]): CellDef => flowCell({
    id, label, spec: specLine, covers: [],
    build(ctx, g) { g.omitDefaults = true; try { return build(ctx, g); } finally { g.omitDefaults = false; } }
  });
  return [
    wrap("default output value socket", ["default sockets", "omitted 'value'"], "Specification.adoc l.5309", (ctx, g) => {
      const x = g.val("math/add", { a: g.f(1), b: g.f(2) });
      return [matches(g, "float", x, 3)];
    }),
    wrap("default input flow socket", ["default sockets", "omitted 'in'"], "Specification.adoc l.5398", (ctx, g) => {
      const log = g.variable("int", 0);
      const f = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(2) } });
      ctx.step(f, "in", null);
      const body = logSet(g, log, 1);
      g.link(f, "loopBody", body);
      const seq = g.node("flow/sequence");
      g.link(f, "completed", seq);
      const after = logSet(g, log, 2);
      g.link(seq, "00", after);
      ctx.setTails([{ node: seq, socket: "01" }]);
      return eqI(g, log, 112);
    })
  ];
}
