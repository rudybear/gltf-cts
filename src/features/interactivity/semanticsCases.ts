/**
 * `interactivity.semantics`: cross-cutting behaviours of KHR_interactivity that no single node owns (lifecycle ordering, socket and entry
 * rules, custom event loops, delay references, interpolation restarts and argument checks, unsupported operations). Hand-built graphs (the
 * owner's transpiler cannot yet express bogus flow sockets, extra `values` / `flows` entries, unknown configuration keys or a flow that is
 * linked from two places), written with GraphBuilder like the flow cells.
 *
 * Every cell folds what happened into int / bool variables (order log: log = log * 10 + digit) and compares inside the graph; the graph moves
 * the green check over the red X only when everything held (RED MEANS FAIL). Each cell has graph-rewrite mutants (`SEM_MUTS`) that turn the
 * graph into what a broken engine would execute; `tests/interactivity.test.ts` requires a cell of every claimed id to flip.
 */
import { matches } from "./check";
import type { CellDef, StageApi, SubCtx } from "./asset";
import { GraphBuilder, SIG_LEN, type Sig, type Src } from "./graph";
import { alsoRunAfter, editGraph, graphOf } from "./mutants";
import { TABLE_MUTANT_IDS } from "./mutantsTable";
import type { Mutant, Params } from "../types";
import { N, P, pget, pset } from "./ptr/kit";

type G = GraphBuilder;
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const B = (slug: string) => `KHR_interactivity/behaviour.${slug}`;
const G = (x: string) => `KHR_interactivity/${x}`;
const SPEC = (l: string) => `Specification.adoc ${l}`;

const setVar = (g: G, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });
const logSet = (g: G, v: number, digit: number): number => setVar(g, v, g.val("math/add", { a: g.val("math/mul", { a: g.get(v), b: g.i(10) }), b: g.i(digit) }));
const addOne = (g: G, v: number): number => setVar(g, v, g.val("math/add", { a: g.get(v), b: g.i(1) }));
const eqI = (g: G, v: number, x: number): Src => g.eq(g.get(v), g.i(x));
const refNull = (g: G, r: Src): Src => g.val("ref/eq", { a: r, b: g.nullRef() });
const approx = (g: G, a: Src, b: number, tol: number): Src => g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a, b: g.f(b) }) }), b: g.f(tol) });

interface SemCell extends CellDef {
  covers: string[];
}
/** A cell whose result is `rows` (AND), built by `build`; `duration` seconds on the fake clock. */
function sem(id: string, label: string[], spec: string, covers: string[], duration: number, build: (ctx: SubCtx, g: G, S: any) => Src[], stage?: (st: StageApi) => unknown): SemCell { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    id, label, spec, covers: covers.map((x) => (x.startsWith("KHR_") ? x : N(x))),
    ...(stage ? { stage } : {}),
    emit(ctx, S) {
      if (duration) ctx.duration = duration;
      const rows = build(ctx, ctx.g, S);
      ctx.finish(ctx.g.and(rows), rows);
    }
  };
}

export const SEM_IDS = {
  startRef: "event/onStart event references",
  startFirst: "event/onStart before event/onTick",
  unconnected: "unconnected and unknown flow sockets",
  extras: "extra flows / values, unknown configuration",
  eventLoop: "custom event loop",
  delayRefs: "delay references are unique",
  interpInvalid: "variable/interpolate invalid inputs",
  interpEase: "variable/interpolate easing",
  interpRestart: "variable/interpolate restart",
  ptrInterpRestart: "pointer/interpolate restart",
  ptrSetCancels: "pointer/set cancels an interpolation",
  unsupported: "unsupported operation is a no-op",
  scopes: "socket id scopes",
  branchEach: "flow/branch each activation",
  tickOrder: "event/onTick handlers in JSON order",
  tickSame: "event/onTick same values in a tick",
  tickElapsed: "event/onTick time passes between ticks",
  lengthZero: "length pointers of absent arrays",
  matrixNode: "node with a static matrix",
  escapes: "pointer template escapes in socket ids"
} as const;

/** One value (and a different one) per type signature, for the variable cells. */
const TYPE_SAMPLES: { sig: Sig; init: (number | boolean | string)[]; other: (number | boolean | string)[] }[] = [
  { sig: "bool", init: [true], other: [false] }, { sig: "int", init: [-7], other: [123456] }, { sig: "float", init: [2.5], other: [-0.125] },
  { sig: "float2", init: [1.5, -2], other: [0.25, 8] }, { sig: "float3", init: [1, 2, 3], other: [-4, 5, 6] }, { sig: "float4", init: [1, 2, 3, 4], other: [4, 3, 2, 1] },
  { sig: "float2x2", init: [1, 2, 3, 4], other: [4, 3, 2, 1] }, { sig: "float3x3", init: [1, 2, 3, 4, 5, 6, 7, 8, 9], other: [9, 8, 7, 6, 5, 4, 3, 2, 1] },
  { sig: "float4x4", init: Array.from({ length: 16 }, (_, k) => k + 1), other: Array.from({ length: 16 }, (_, k) => 16 - k) }, { sig: "ref", init: ["/nodes/0"], other: [] }
];
const typeCellId = (sig: string): string => `variable of type ${sig}`;

const BASE = ["event/onStart", "variable/set", "variable/get", "flow/branch"];

/** Cells that some engines refuse to load at all (a graph they reject as a whole): kept in their own asset so that the other cells are still judged. */
export const EDGE_CELLS: string[] = [SEM_IDS.escapes];

export function semanticsCells(edge = false): CellDef[] {
  const cells: SemCell[] = [];

  cells.push(sem(SEM_IDS.startRef, ["event/onStart", "same event reference"], SPEC("l.4462-4477 (All interactivity nodes with this operation MUST return the same event reference on activation)"),
    [...BASE, "ref/eq", "event/onStart", B("onstart-same-event-ref")], 0, (c, g) => {
      const a = g.node("event/onStart");
      const b = g.node("event/onStart");
      c.startAt(b);
      const same = g.variable("bool", false), real = g.variable("bool", false);
      // both nodes ran when b's chain starts (JSON order); a has no flow of its own
      c.step(g.role(setVar(g, same, g.val("ref/eq", { a: g.out(a, "event"), b: g.out(b, "event") })), "same"));
      c.step(setVar(g, real, g.not(refNull(g, g.out(a, "event")))));
      return [g.get(same), g.get(real)];
    }));

  cells.push(sem(SEM_IDS.startFirst, ["event/onStart", "runs before onTick"], SPEC("l.4479-4500 (the first activation of event/onTick MUST happen after activating every event/onStart node); the onTick node comes first in JSON"),
    [...BASE, "event/onTick", "event/onStart", B("onstart-before-first-tick")], 0.2, (c, g) => {
      const log = g.variable("int", 0), ticks = g.variable("int", 0);
      const tick = g.node("event/onTick");
      const start = g.node("event/onStart");
      c.startAt(tick);
      const first = g.node("flow/branch", { values: { condition: g.eq(g.get(ticks), g.i(0)) } });
      c.step(first, "in", null);
      const dt = g.role(logSet(g, log, 2), "digit-tick");
      g.link(first, "true", dt);
      const inc = addOne(g, ticks);
      g.link(first, "false", inc); g.link(dt, "out", inc);
      const gate = g.node("flow/branch", { values: { condition: g.eq(g.get(ticks), g.i(3)) } });
      g.link(inc, "out", gate);
      c.setTails([{ node: gate, socket: "true" }]);
      g.link(start, "out", g.role(logSet(g, log, 1), "digit-start"));
      return [eqI(g, log, 12)];
    }));

  cells.push(sem(SEM_IDS.unconnected, ["unconnected flows", "unknown input socket"], SPEC("l.5375-5420, l.225-233 (an unconnected output flow, or one whose target has no such input flow, does nothing when activated)"),
    [...BASE, "flow/sequence", B("flow-unconnected-noop"), "KHR_interactivity/graph.node.flowSocket.socket"], 0, (c, g) => {
      const log = g.variable("int", 0);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      // 00: the target has no input flow named "bogus": activating it has no effect
      const never1 = logSet(g, log, 9);
      g.link(seq, "00", never1, "bogus");
      g.nodes[seq].extras = { sem: "bogus-link" };
      // 01: flow/branch(false) with only `true` connected: the unconnected `false` does nothing
      const br = g.node("flow/branch", { values: { condition: g.b(false) } });
      const never2 = logSet(g, log, 8);
      g.link(br, "true", never2);
      g.link(seq, "01", br);
      g.role(br, "branch-false-unconnected");
      // 02: reference digit
      g.link(seq, "02", logSet(g, log, 1));
      c.setTails([{ node: seq, socket: "03" }]);
      return [eqI(g, log, 1)];
    }));

  cells.push(sem(SEM_IDS.extras, ["extra entries ignored", "flows, values, config"], SPEC("l.5240-5260, l.5375-5400, l.305-321 (flows / values entries that match no socket and unknown configuration properties have no effect)"),
    [...BASE, "math/add", "flow/for", "flow/sequence", B("flow-extra-entries-ignored"), B("config-unknown-ignored")], 0, (c, g) => {
      const log = g.variable("int", 0), sum = g.variable("int", 0), seen = g.variable("int", -1);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      // flows: a `flow/branch` with condition false has `true` and `false`; "extra" is no socket of it and its target must not run
      const br = g.node("flow/branch", { values: { condition: g.b(false) } });
      g.link(br, "true", logSet(g, log, 7));
      g.link(br, "extra", logSet(g, log, 9));
      g.role(br, "extra-flow");
      g.link(seq, "00", br);
      // values: math/add (int) has a and b; "c" is no input socket of it
      const add = g.node("math/add", { values: { a: g.i(1), b: g.i(2), c: g.i(100) } });
      g.role(add, "extra-value");
      const s1 = setVar(g, sum, g.out(add));
      g.link(seq, "01", s1);
      // configuration: flow/for knows `initialIndex`; the case-variant `initialindex` is no configuration of it (its index reads 0 before the first activation)
      const f = g.node("flow/for", { config: { initialindex: 7 }, values: { startIndex: g.i(0), endIndex: g.i(1) } });
      g.role(f, "unknown-config");
      const rec = setVar(g, seen, g.out(f, "index"));
      g.link(seq, "02", rec);
      g.link(seq, "03", f);
      c.setTails([{ node: seq, socket: "04" }]);
      return [eqI(g, log, 0), eqI(g, sum, 3), eqI(g, seen, 0)];
    }));

  cells.push(sem(SEM_IDS.eventLoop, ["custom event loop", "re-sends 5 times"], SPEC("l.348-356 (custom events create asynchronous loops): an event/receive handler sends the same event again until five were received"),
    [...BASE, "event/send", "event/receive", "event/receive.config:event", "event/send.config:event", "math/lt", B("custom-event-loop"), B("custom-event-send-receive")], 0.5, (c, g) => {
      const ev = g.event("cts.loop", { n: { sig: "int", value: [0] } });
      const cnt = g.variable("int", 0);
      const recv = g.node("event/receive", { config: { event: ev } });
      c.startAt(recv);
      c.step(addOne(g, cnt));
      const br = g.node("flow/branch", { values: { condition: g.val("math/lt", { a: g.get(cnt), b: g.i(5) }) } });
      c.step(br, "in", null);
      const resend = g.node("event/send", { config: { event: ev }, values: { n: g.get(cnt) } });
      g.link(br, "true", resend);
      g.role(br, "loop-branch");
      const start = g.node("event/onStart");
      const first = g.node("event/send", { config: { event: ev }, values: { n: g.i(0) } });
      g.link(start, "out", first);
      const wait = g.node("flow/setDelay", { values: { duration: g.f(0.3) } });
      g.link(first, "out", wait);
      c.setTails([{ node: wait, socket: "done" }]);
      return [eqI(g, cnt, 5)];
    }));

  cells.push(sem(SEM_IDS.delayRefs, ["flow/setDelay", "unique delay references"], SPEC("l.3640-3653 (every scheduled delay gets a unique non-null reference)"),
    [...BASE, "flow/setDelay", "flow/sequence", "ref/eq", B("flow-delay-ref-unique")], 0.3, (c, g) => {
      const cnt = g.variable("int", 0), v1 = g.variable("ref"), v2 = g.variable("ref");
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      const d = g.node("flow/setDelay", { values: { duration: g.f(5) } });
      const br = g.node("flow/branch", { values: { condition: g.eq(g.get(cnt), g.i(0)) } });
      g.link(d, "out", br);
      const s1 = g.role(setVar(g, v1, g.out(d, "lastDelay")), "ref1");
      const i1 = addOne(g, cnt);
      const s2 = g.role(setVar(g, v2, g.out(d, "lastDelay")), "ref2");
      const i2 = addOne(g, cnt);
      g.link(br, "true", s1); g.link(s1, "out", i1);
      g.link(br, "false", s2); g.link(s2, "out", i2);
      // the same node is activated twice (a flow input may be linked from several outputs)
      g.link(seq, "00", d); g.link(seq, "01", d);
      c.setTails([{ node: seq, socket: "02" }]);
      return [g.not(refNull(g, g.get(v1))), g.not(refNull(g, g.get(v2))), g.not(g.val("ref/eq", { a: g.get(v1), b: g.get(v2) }))];
    }));

  cells.push(sem(SEM_IDS.interpInvalid, ["variable/interpolate", "invalid inputs: err"], SPEC("l.3830-3845 (NaN, infinite or negative duration; a NaN or infinite control point component or a first component outside [0, 1]: err only)"),
    ["variable/interpolate", "variable/interpolate.config:variable", "event/onStart", "variable/set", "variable/get", B("interpolate-invalid-input-err"), B("variable-interpolate-easing")], 0.3, (c, g) => {
      const v = g.variable("float", 0);
      const errs = g.variable("int", 0), outs = g.variable("int", 0), dones = g.variable("int", 0);
      const ok = { value: g.f(1), duration: g.f(0.1), p1: g.vec("float2", [0.25, 0.1]), p2: g.vec("float2", [0.75, 0.9]) };
      const cases: [string, Record<string, Src>][] = [
        ["duration", { ...ok, duration: g.f(NaN) }], ["duration", { ...ok, duration: g.f(-1) }], ["duration", { ...ok, duration: g.f(Infinity) }],
        ["points", { ...ok, p1: g.vec("float2", [1.5, 0.1]) }], ["points", { ...ok, p2: g.vec("float2", [-0.5, 0.9]) }], ["points", { ...ok, p2: g.vec("float2", [0.75, NaN]) }]
      ];
      let prev: { node: number; socket: string }[] = [];
      cases.forEach(([role, vals], k) => {
        const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: vals });
        g.role(it, `invalid-${role}`);
        if (k === 0) c.step(it, "in", null);
        else for (const t of prev) g.link(t.node, t.socket, it);
        const mk = (socket: string, counter: number): { node: number; socket: string } => { const s = addOne(g, counter); g.link(it, socket, s); return { node: s, socket: "out" }; };
        prev = [mk("err", errs), mk("out", outs), mk("done", dones)];
      });
      c.setTails(prev);
      return [eqI(g, errs, cases.length), eqI(g, outs, 0), eqI(g, dones, 0)];
    }));

  cells.push(sem(SEM_IDS.interpEase, ["variable/interpolate", "ease-in cubic at half time"], SPEC("l.3800-3813 (the cubic Bezier easing: p1 = (0.9, 0), p2 = (1, 0) keeps the variable near 0 for most of the duration: about 0.01 at half time, where the linear ramp is at 0.5)"),
    ["variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp", "flow/setDelay", "flow/sequence", "event/onStart", "variable/set", "variable/get", B("variable-interpolate-easing")], 0.7, (c, g) => {
      const v = g.variable("float", 0), mid = g.variable("float", -1);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(0.4), p1: g.vec("float2", [0.9, 0]), p2: g.vec("float2", [1, 0]) } });
      g.role(it, "ease");
      const half = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      g.link(half, "done", setVar(g, mid, g.get(v)));
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.5) } });
      g.link(seq, "00", it); g.link(seq, "01", half); g.link(seq, "02", late);
      c.setTails([{ node: late, socket: "done" }]);
      // a late-started ease stays below 0.2 at half time even with some timing slack (x = 0.25 .. 0.75 gives y < 0.07); the linear ramp is at 0.25 .. 0.75
      return [g.and([g.val("math/ge", { a: g.get(mid), b: g.f(0) }), g.val("math/le", { a: g.get(mid), b: g.f(0.2) })]), matches(g, "float", g.get(v), 1)];
    }));

  cells.push(sem(SEM_IDS.interpRestart, ["variable/interpolate", "restart replaces, no done"], SPEC("l.3836-3838 (step 5: an entry with the same variable is removed: the replaced interpolation's done flow never fires)"),
    ["variable/interpolate", "variable/interpolate.config:variable", "flow/setDelay", "flow/sequence", "event/onStart", "variable/set", "variable/get", B("variable-interpolate-restart")], 0.8, (c, g) => {
      const v = g.variable("float", 0), d1 = g.variable("bool", false), d2 = g.variable("bool", false);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      const lin = { p1: g.vec("float2", [1 / 3, 1 / 3]), p2: g.vec("float2", [2 / 3, 2 / 3]) };
      const i1 = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(0.4), ...lin } });
      g.link(i1, "done", g.role(setVar(g, d1, g.b(true)), "vi-first-done"));
      const wait = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      const i2 = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(0), duration: g.f(0.2), ...lin } });
      g.role(i2, "vi-second");
      g.link(i2, "done", setVar(g, d2, g.b(true)));
      g.link(wait, "done", i2);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.6) } });
      g.link(seq, "00", i1); g.link(seq, "01", wait); g.link(seq, "02", late);
      c.setTails([{ node: late, socket: "done" }]);
      return [g.not(g.get(d1)), g.get(d2), matches(g, "float", g.get(v), 0)];
    }));

  const ptrStage = (st: StageApi) => ({ ptr: `/nodes/${st.addNode({ name: `in.a.${st.index}`, translation: [0, 0, 0] })}/translation` });
  const linEase = (g: G) => ({ p1: g.vec("float2", [1 / 3, 1 / 3]), p2: g.vec("float2", [2 / 3, 2 / 3]) });
  const ptrCover = [...BASE, "pointer/interpolate", "pointer/interpolate.config:pointer", "pointer/interpolate.config:type", "pointer/get", "flow/setDelay", "flow/sequence", P("/nodes/{}/translation"), B("pointer-interpolate-restart")];
  cells.push(sem(SEM_IDS.ptrInterpRestart, ["pointer/interpolate", "restart replaces, no done"], SPEC("l.4237-4262 (a new pointer/interpolate of the same effective pointer replaces the running one: the replaced interpolation's done flow never fires)"),
    ptrCover, 0.9, (c, g, S) => {
      const d1 = g.variable("bool", false), d2 = g.variable("bool", false);
      const mk = (to: number[], dur: number) => g.node("pointer/interpolate", { config: { pointer: S.ptr, type: g.type("float3") }, values: { value: g.vec("float3", to), duration: g.f(dur), ...linEase(g) } });
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      // the first interpolation heads for x = 1 (0.4 s); after 0.2 s a second one replaces it with a move to z = 0.5 (0.2 s)
      const a1 = mk([1, 0, 0], 0.4);
      g.link(a1, "done", g.role(setVar(g, d1, g.b(true)), "pi-first-done"));
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      const a2 = mk([0, 0, 0.5], 0.2);
      g.role(a2, "pi-second");
      g.link(a2, "done", setVar(g, d2, g.b(true)));
      g.link(w, "done", a2);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.7) } });
      g.link(seq, "00", a1); g.link(seq, "01", w); g.link(seq, "02", late);
      c.setTails([{ node: late, socket: "done" }]);
      const f = pget(g, S.ptr, "float3");
      return [g.not(g.get(d1)), g.get(d2), g.and([f.ok, matches(g, "float3", f.v, [0, 0, 0.5], { rel: 1e-6, absFloor: 1e-6 })])];
    }, ptrStage));
  cells.push(sem(SEM_IDS.ptrSetCancels, ["pointer/set", "cancels an interpolation"], SPEC("l.4128, l.4237 (pointer/set of a property cancels a running pointer/interpolate of it: its done never fires and the written value stays)"),
    [...ptrCover, "pointer/set"], 0.9, (c, g, S) => {
      const d = g.variable("bool", false);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      const b1 = g.node("pointer/interpolate", { config: { pointer: S.ptr, type: g.type("float3") }, values: { value: g.vec("float3", [1, 0, 0]), duration: g.f(0.4), ...linEase(g) } });
      g.link(b1, "done", setVar(g, d, g.b(true)));
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      const bs = pset(g, S.ptr, "float3", g.vec("float3", [0, 0.25, 0]));
      g.role(bs, "cancel-set");
      g.link(w, "done", bs);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.7) } });
      g.link(seq, "00", b1); g.link(seq, "01", w); g.link(seq, "02", late);
      c.setTails([{ node: late, socket: "done" }]);
      const f = pget(g, S.ptr, "float3");
      return [g.not(g.get(d)), g.and([f.ok, matches(g, "float3", f.v, [0, 0.25, 0], { rel: 1e-6, absFloor: 1e-6 })])];
    }, ptrStage));

  cells.push(sem(SEM_IDS.unsupported, ["unsupported operation", "flows ignored, defaults"], SPEC("l.339-346 (an operation of an unsupported extension is a no-op: input flows ignored, output flows never activated, output values type-default)"),
    [...BASE, "flow/sequence", "math/isNaN", B("unsupported-op-noop")], 0, (c, g) => {
      const ran = g.variable("bool", false), nan = g.variable("bool", false);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      // the declaration names an extension that no runtime supports; its output value socket `x` is a float
      const decl = g.decls.push({ op: "cts/unsupported", extension: "CTS_unsupported_extension", outputValueSockets: { x: { type: g.type("float") } } } as never) - 1;
      const un = g.nodes.push({ declaration: decl, extras: { sem: "unsupported" } }) - 1;
      g.link(seq, "00", un);
      g.link(un, "out", g.role(setVar(g, ran, g.b(true)), "never"));
      // the value read does not depend on the node's flows: its output is the type default of float (NaN)
      g.link(seq, "01", setVar(g, nan, g.val("math/isNaN", { a: g.out(un, "x") })));
      c.setTails([{ node: seq, socket: "02" }]);
      return [g.not(g.get(ran)), g.get(nan)];
    }));

  cells.push(sem(SEM_IDS.scopes, ["socket id scopes", "output flow named `in`"], SPEC("l.225-233 (the four socket kinds have separate id scopes: a flow/sequence has an input flow `in` and may have an output flow `in`)"),
    [...BASE, "flow/sequence", B("socket-id-scopes")], 0, (c, g) => {
      const log = g.variable("int", 0);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      g.link(seq, "in", g.role(logSet(g, log, 1), "in-flow"));
      g.link(seq, "out", logSet(g, log, 2));
      c.setTails([{ node: seq, socket: "zz" }]);
      return [eqI(g, log, 12)];
    }));

  cells.push(sem(SEM_IDS.branchEach, ["flow/branch", "condition read each time"], SPEC("l.3283-3300 (the condition input is evaluated on every activation)"),
    ["flow/for", "flow/branch", "math/lt", "event/onStart", "variable/set", "variable/get", B("flow-branch-evaluates-each-time")], 0, (c, g) => {
      const log = g.variable("int", 0);
      const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(4) } });
      c.step(loop, "in", null);
      const br = g.node("flow/branch", { values: { condition: g.val("math/lt", { a: g.out(loop, "index"), b: g.i(2) }) } });
      g.role(br, "each-time");
      g.link(loop, "loopBody", br);
      const t = setVar(g, log, g.val("math/add", { a: g.get(log), b: g.i(1) }));
      const f = setVar(g, log, g.val("math/add", { a: g.get(log), b: g.i(10) }));
      g.link(br, "true", t); g.link(br, "false", f);
      c.setTails([{ node: loop, socket: "completed" }]);
      return [eqI(g, log, 22)];
    }));


  // event/onTick: two handlers; order, shared values and elapsed time are judged by separate cells
  const tickCell = (id: string, label: string[], spec: string, covers: string[], row: "order" | "same" | "elapsed"): void => {
    cells.push(sem(id, label, spec, [...BASE, "event/onTick", ...covers], 0.2, (c, g) => {
      const log = g.variable("int", 0), ticks = g.variable("int", 0), tsA = g.variable("float", -1), ok = g.variable("bool", true);
      const a = g.node("event/onTick");
      const b = g.role(g.node("event/onTick"), `tick-b:${row}`);
      const da = g.role(logSet(g, log, 1), `digit-a:${row}`);
      g.link(a, "out", da);
      const sA = setVar(g, tsA, g.out(a, "timeSinceStart"));
      g.link(da, "out", sA);
      g.link(sA, "out", addOne(g, ticks));
      c.startAt(b);
      c.step(g.role(logSet(g, log, 2), `digit-b:${row}`));
      // row "same": b sees the timeSinceStart a saw in this tick; row "elapsed": from the second tick on time has passed since the previous tick (a second tick within a frame reports 0)
      const first = g.node("flow/branch", { values: { condition: g.val("math/gt", { a: g.get(ticks), b: g.i(1) }) } });
      c.step(first, "in", null);
      const test = row === "same" ? g.eq(g.out(b, "timeSinceStart"), g.get(tsA)) : row === "elapsed" ? g.val("math/gt", { a: g.out(b, "timeSinceLastTick"), b: g.f(0) }) : g.b(true);
      const chk = setVar(g, ok, g.and([g.get(ok), test]));
      const gate = g.node("flow/branch", { values: { condition: g.eq(g.get(ticks), g.i(3)) } });
      if (row === "same") { g.link(first, "true", chk); g.link(first, "false", chk); } else g.link(first, "true", chk);
      g.link(first, "false", gate); g.link(chk, "out", gate);
      c.setTails([{ node: gate, socket: "true" }]);
      return row === "order" ? [eqI(g, log, 121212)] : [g.get(ok)];
    }));
  };
  tickCell(SEM_IDS.tickOrder, ["event/onTick x2", "JSON order each tick"], SPEC("l.4479-4500 (the onTick nodes are activated sequentially in the order they appear in JSON)"), ["math/gt", B("event-activation-order-json")], "order");
  tickCell(SEM_IDS.tickSame, ["event/onTick x2", "same values in a tick"], SPEC("l.4479-4500 (the onTick nodes MUST have the same output values within the same tick)"), ["math/gt", B("tick-at-most-once-per-frame")], "same");
  tickCell(SEM_IDS.tickElapsed, ["event/onTick", "time passes between ticks"], SPEC("l.4479-4500 (at most one tick per rendered frame: two ticks without a frame in between would report no elapsed time)"), ["math/gt", B("tick-at-most-once-per-frame")], "elapsed");

  cells.push(sem(SEM_IDS.lengthZero, ["length pointers", "absent arrays are 0"], "ObjectModel.adoc l.260 (the length of an array the asset does not define is zero): /skins.length and /animations.length in an asset that has neither",
    [...BASE, "pointer/get", "pointer/get.config:pointer", "pointer/get.config:type", P("/skins.length"), P("/animations.length"), B("pointer-length-zero-when-absent")], 0, (c, g) => {
      const sk = pget(g, "/skins.length", "int"), an = pget(g, "/animations.length", "int");
      g.role(sk.node, "len-zero"); g.role(an.node, "len-zero");
      return [sk.ok, g.eq(sk.v, g.i(0)), an.ok, g.eq(an.v, g.i(0))];
    }));

  cells.push(sem(SEM_IDS.matrixNode, ["node with a matrix", "translation is defined"], "ObjectModel.adoc l.198 (a node with a static matrix: translation is always defined, rotation and scale are not): the translation of a matrix-only node is the matrix's last column",
    [...BASE, "pointer/get", "pointer/get.config:pointer", "pointer/get.config:type", P("/nodes/{}/translation"), P("/nodes/{}/matrix"), B("pointer-node-trs-matrix")], 0, (c, g, S) => {
      const t = pget(g, S.ptr, "float3"), m = pget(g, S.mat, "float4x4");
      g.role(t.node, "matrix-translation");
      const e = g.node("math/extract4x4", { values: { a: m.v } });
      return [t.ok, matches(g, "float3", t.v, [0.25, 0.5, 0.75]), m.ok, g.eq(g.out(e, "12"), g.f(0.25)), g.eq(g.out(e, "13"), g.f(0.5)), g.eq(g.out(e, "14"), g.f(0.75))];
    }, (st) => {
      const n = st.addNode({ name: `in.matrix.${st.index}`, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.25, 0.5, 0.75, 1] });
      return { ptr: `/nodes/${n}/translation`, mat: `/nodes/${n}/matrix` };
    }));

  cells.push(sem(SEM_IDS.escapes, ["pointer template", "~1 and ~0 in socket ids"], SPEC("l.3893-4021 (template parameter ids: `~1` stands for `/` and `~0` for `~`; the integer is substituted as decimal digits)"),
    [...BASE, "pointer/get", "pointer/get.config:pointer", "pointer/get.config:type", P("/nodes/{}/translation"), B("pointer-template-escaping"), B("pointer-effective-generation")], 0, (c, g, S) => {
      const direct = pget(g, S.ptr, "float3");
      const viaSlash = g.node("pointer/get", { config: { pointer: S.tmplSlash, type: g.type("float3") }, values: { "my/index": g.i(S.n) } });
      const viaTilde = g.node("pointer/get", { config: { pointer: S.tmplTilde, type: g.type("float3") }, values: { "a~b": g.i(S.n) } });
      g.role(viaSlash, "esc-int"); g.role(viaTilde, "esc-tilde");
      const a = g.out(viaSlash), b = g.out(viaTilde);
      return [direct.ok, g.out(viaSlash, "isValid"), g.out(viaTilde, "isValid"), matches(g, "float3", direct.v, [0.25, 0.5, 0.75]), matches(g, "float3", a, [0.25, 0.5, 0.75]), matches(g, "float3", b, [0.25, 0.5, 0.75])];
    }, (st) => {
      const n = st.addNode({ name: `in.esc.${st.index}`, translation: [0.25, 0.5, 0.75] });
      return { n, ptr: `/nodes/${n}/translation`, tmplSlash: "/nodes/[my~1index]/translation", tmplTilde: "/nodes/[a~0b]/translation" };
    }));

  // a variable of every type signature: the initial value, the type default of a variable without one, a write
  for (const t of TYPE_SAMPLES) {
    cells.push(sem(typeCellId(t.sig), [`variable ${t.sig}`, "initial, default, set"], SPEC("l.357-383, l.4938-5043 (a variable has its declared initial value, else the type default; variable/set replaces it)"),
      ["variable/get", "variable/get.config:variable", "variable/set", "variable/set.config:variables", "event/onStart", "flow/branch", `KHR_interactivity/graph.type.signature=${t.sig}`, "KHR_interactivity/graph.variable.type", "KHR_interactivity/graph.variable.value"], 0, (c, g) => {
        const v = g.variable(t.sig, t.init, `cts.type.${t.sig}`), w = g.variable(t.sig), snap = g.variable(t.sig);
        const refNodes = t.sig === "ref" ? pget(g, "/nodes/0", "ref") : undefined;
        c.step(setVar(g, snap, g.get(v)));
        c.step(setVar(g, v, t.sig === "ref" ? g.nullRef() : g.lit(t.sig, t.other)));
        const dflt = (): Src => {
          if (t.sig === "bool") return g.not(g.get(w));
          if (t.sig === "int") return eqI(g, w, 0);
          if (t.sig === "ref") return refNull(g, g.get(w));
          return matches(g, t.sig, g.get(w), Array(SIG_LEN[t.sig]).fill(NaN));
        };
        const initial = t.sig === "ref" ? g.and([refNodes!.ok, g.val("ref/eq", { a: g.get(snap), b: refNodes!.v }), g.not(refNull(g, g.get(snap)))]) : matches(g, t.sig, g.get(snap), t.sig === "bool" || t.sig === "int" ? (t.init[0] as number | boolean) : (t.init as number[]));
        const after = t.sig === "ref" ? refNull(g, g.get(v)) : matches(g, t.sig, g.get(v), t.sig === "bool" || t.sig === "int" ? (t.other[0] as number | boolean) : (t.other as number[]));
        return [initial, dflt(), after];
      }));
  }
  return cells.filter((c) => EDGE_CELLS.includes(c.id) === edge);
}

// ---- graph rewrites ---------------------------------------------------------------------------------------------------------------
interface SemMut { id: string; description: string; cell: string; covers: string[]; rewrite(g: J): void }
const idxOf = (g: J, sem: string): number[] => (g.nodes as J[]).map((n, i) => (n.extras?.sem === sem ? i : -1)).filter((i) => i >= 0);
const typeIdx = (g: J, sig: string): number => { let i = g.types.findIndex((t: J) => t.signature === sig); if (i < 0) i = g.types.push({ signature: sig }) - 1; return i; };
const digitNode = (g: J, set: number): J => g.nodes[Object.values<J>(g.nodes[set].values)[0].node];

const SEM_MUTS: SemMut[] = [
  {
    id: "onStart-event-refs-differ", description: "the second event/onStart returns a different (null) event reference", cell: SEM_IDS.startRef, covers: [N("event/onStart"), B("onstart-same-event-ref")],
    rewrite: (g) => {
      const starts = (g.nodes as J[]).map((n, i) => (g.declarations[n.declaration].op === "event/onStart" ? i : -1)).filter((i) => i >= 0);
      const t = typeIdx(g, "ref");
      for (const n of g.nodes as J[]) for (const [k, v] of Object.entries<J>(n.values ?? {})) if (v.node === starts[1] && v.socket === "event") n.values[k] = { type: t };
    }
  },
  {
    id: "onTick-before-onStart", description: "the first onTick activation runs before the event/onStart nodes (the two order digits are swapped)", cell: SEM_IDS.startFirst, covers: [N("event/onTick"), N("event/onStart"), B("onstart-before-first-tick")],
    rewrite: (g) => { const a = digitNode(g, idxOf(g, "digit-tick")[0]), b = digitNode(g, idxOf(g, "digit-start")[0]); [a.values.b.value[0], b.values.b.value[0]] = [b.values.b.value[0], a.values.b.value[0]]; }
  },
  {
    id: "bogus-socket-falls-back-to-in", description: "a flow linked to an input flow the target does not have activates its `in` instead", cell: SEM_IDS.unconnected, covers: [B("flow-unconnected-noop"), G("graph.node.flowSocket.socket")],
    rewrite: (g) => { for (const i of idxOf(g, "bogus-link")) for (const f of Object.values<J>(g.nodes[i].flows)) if (f.socket === "bogus") f.socket = "in"; }
  },
  {
    id: "unconnected-false-runs-true-target", description: "the unconnected `false` output of flow/branch activates the `true` target", cell: SEM_IDS.unconnected, covers: [B("flow-unconnected-noop")],
    rewrite: (g) => { for (const i of idxOf(g, "branch-false-unconnected")) g.nodes[i].flows.false = { ...g.nodes[i].flows.true }; }
  },
  {
    id: "extra-flow-entry-honoured", description: "a flows entry that matches no output socket is run as the `false` flow", cell: SEM_IDS.extras, covers: [N("flow/branch"), B("flow-extra-entries-ignored")],
    rewrite: (g) => { for (const i of idxOf(g, "extra-flow")) { g.nodes[i].flows.false = g.nodes[i].flows.extra; delete g.nodes[i].flows.extra; } }
  },
  {
    id: "extra-value-entry-honoured", description: "an extra `c` entry of values replaces the input `b`", cell: SEM_IDS.extras, covers: [N("math/add"), B("flow-extra-entries-ignored")],
    rewrite: (g) => { for (const i of idxOf(g, "extra-value")) { g.nodes[i].values.b = g.nodes[i].values.c; delete g.nodes[i].values.c; } }
  },
  {
    id: "unknown-config-honoured", description: "the configuration key `initialindex` (case variant) is read as `initialIndex`", cell: SEM_IDS.extras, covers: [N("flow/for"), B("config-unknown-ignored")],
    rewrite: (g) => { for (const i of idxOf(g, "unknown-config")) { g.nodes[i].configuration.initialIndex = g.nodes[i].configuration.initialindex; delete g.nodes[i].configuration.initialindex; } }
  },
  {
    id: "event-loop-resend-dropped", description: "the event/send inside the handler is never activated (the loop stops after the first delivery)", cell: SEM_IDS.eventLoop, covers: [N("event/send"), N("event/receive"), B("custom-event-loop")],
    rewrite: (g) => { for (const i of idxOf(g, "loop-branch")) delete g.nodes[i].flows; }
  },
  {
    id: "delay-reference-reused", description: "every flow/setDelay activation reports the same (first) delay reference", cell: SEM_IDS.delayRefs, covers: [N("flow/setDelay"), B("flow-delay-ref-unique")],
    rewrite: (g) => {
      const s1 = idxOf(g, "ref1")[0], s2 = idxOf(g, "ref2")[0];
      const v1 = g.nodes[s1].configuration.variables.value[0];
      editGraph(g, (n, i, e) => {
        if (i !== s2) return undefined;
        const get = e.add({ declaration: e.decl("variable/get"), configuration: { variable: { value: [v1] } } });
        const k = Object.keys(n.values)[0];
        return e.add({ declaration: n.declaration, configuration: n.configuration, extras: n.extras, values: { [k]: e.out(get) }, flows: n.flows });
      });
    }
  },
  {
    id: "delay-reference-null", description: "flow/setDelay reports a null delay reference", cell: SEM_IDS.delayRefs, covers: [N("flow/setDelay"), B("flow-delay-ref-unique")],
    rewrite: (g) => { for (const i of [...idxOf(g, "ref1"), ...idxOf(g, "ref2")]) { const k = Object.keys(g.nodes[i].values)[0]; g.nodes[i].values[k] = { type: typeIdx(g, "ref") }; } }
  },
  {
    id: "interpolate-duration-unchecked", description: "variable/interpolate accepts a NaN, infinite or negative duration (treated as 0.1 s)", cell: SEM_IDS.interpInvalid, covers: [N("variable/interpolate"), B("interpolate-invalid-input-err")],
    rewrite: (g) => { for (const i of idxOf(g, "invalid-duration")) g.nodes[i].values.duration = { type: typeIdx(g, "float"), value: [0.1] }; }
  },
  {
    id: "interpolate-control-points-unchecked", description: "variable/interpolate accepts control points with a NaN component or a first component outside [0, 1] (clamped to a valid pair)", cell: SEM_IDS.interpInvalid, covers: [N("variable/interpolate"), B("interpolate-invalid-input-err"), B("variable-interpolate-easing")],
    rewrite: (g) => { for (const i of idxOf(g, "invalid-points")) { g.nodes[i].values.p1 = { type: typeIdx(g, "float2"), value: [0.25, 0.1] }; g.nodes[i].values.p2 = { type: typeIdx(g, "float2"), value: [0.75, 0.9] }; } }
  },
  {
    id: "interpolate-easing-ignored", description: "variable/interpolate ignores the control points (linear easing)", cell: SEM_IDS.interpEase, covers: [N("variable/interpolate"), B("variable-interpolate-easing")],
    rewrite: (g) => { for (const i of idxOf(g, "ease")) { g.nodes[i].values.p1 = { type: typeIdx(g, "float2"), value: [1 / 3, 1 / 3] }; g.nodes[i].values.p2 = { type: typeIdx(g, "float2"), value: [2 / 3, 2 / 3] }; } }
  },
  {
    id: "interpolate-restart-fires-first-done", description: "starting a new interpolation of a variable also activates the replaced interpolation's done flow", cell: SEM_IDS.interpRestart, covers: [N("variable/interpolate"), B("variable-interpolate-restart")],
    rewrite: (g) => { const flag = idxOf(g, "vi-first-done")[0]; const at = idxOf(g, "vi-second")[0]; alsoRunAfter(g, flag, (_n, _op, i) => i === at); }
  },
  {
    id: "pointer-interpolate-restart-fires-first-done", description: "starting a new pointer/interpolate also activates the replaced interpolation's done flow", cell: SEM_IDS.ptrInterpRestart, covers: [N("pointer/interpolate"), B("pointer-interpolate-restart")],
    rewrite: (g) => { const flag = idxOf(g, "pi-first-done")[0]; const at = idxOf(g, "pi-second")[0]; alsoRunAfter(g, flag, (_n, _op, i) => i === at); }
  },
  {
    id: "pointer-set-does-not-cancel-interpolation", description: "a pointer/set does not cancel a running pointer/interpolate (the interpolation finishes and overwrites the set value)", cell: SEM_IDS.ptrSetCancels, covers: [N("pointer/set"), N("pointer/interpolate"), B("pointer-interpolate-restart")],
    rewrite: (g) => { for (const i of idxOf(g, "cancel-set")) g.nodes[i].configuration.pointer.value[0] = "/myProperty"; }
  },
  {
    id: "unsupported-op-activates-out", description: "an unsupported operation activates its output flow like a pass-through (the node becomes a flow/sequence whose `out` is connected, its value output reads the type default)", cell: SEM_IDS.unsupported, covers: [B("unsupported-op-noop")],
    rewrite: (g) => {
      const un = idxOf(g, "unsupported")[0];
      let seq = g.declarations.findIndex((d: J) => d.op === "flow/sequence");
      if (seq < 0) seq = g.declarations.push({ op: "flow/sequence" }) - 1;
      g.nodes[un].declaration = seq;
      for (const n of g.nodes as J[]) for (const [k, v] of Object.entries<J>(n.values ?? {})) if (v.node === un && v.socket === "x") n.values[k] = { type: typeIdx(g, "float") };
    }
  },
  {
    id: "output-flow-named-in-dropped", description: "an output flow whose id equals an input flow id (`in`) is never activated", cell: SEM_IDS.scopes, covers: [N("flow/sequence"), B("socket-id-scopes")],
    rewrite: (g) => { for (const n of g.nodes as J[]) if (n.flows?.in && g.declarations[n.declaration].op === "flow/sequence") delete n.flows.in; }
  },
  {
    id: "tick-handlers-reversed", description: "two event/onTick nodes are activated in reverse JSON order (the two order digits are swapped)", cell: SEM_IDS.tickOrder, covers: [N("event/onTick"), B("event-activation-order-json")],
    rewrite: (g) => { const a = digitNode(g, idxOf(g, "digit-a:order")[0]), b = digitNode(g, idxOf(g, "digit-b:order")[0]); [a.values.b.value[0], b.values.b.value[0]] = [b.values.b.value[0], a.values.b.value[0]]; }
  },
  {
    id: "tick-twice-per-frame", description: "a second tick fires within the same frame: it reports no elapsed time (timeSinceLastTick 0)", cell: SEM_IDS.tickElapsed, covers: [N("event/onTick"), B("tick-at-most-once-per-frame")],
    rewrite: (g) => { const b = idxOf(g, "tick-b:elapsed")[0]; editGraph(g, (n, i, e) => { if (i !== b) return undefined; const k = e.keep(n); e.redirect(i, "timeSinceLastTick", e.lit("float", 0)); return k; }); }
  },
  {
    id: "tick-values-differ-between-handlers", description: "the second onTick node sees a later timeSinceStart than the first one in the same tick", cell: SEM_IDS.tickSame, covers: [N("event/onTick"), B("tick-at-most-once-per-frame")],
    rewrite: (g) => { const b = idxOf(g, "tick-b:same")[0]; editGraph(g, (n, i, e) => { if (i !== b) return undefined; const k = e.keep(n); e.redirect(i, "timeSinceStart", e.out(e.op("math/add", { a: e.out(k, "timeSinceStart"), b: e.lit("float", 0.001) }))); return k; }); }
  },
  {
    id: "length-of-absent-array-invalid", description: "/skins.length and /animations.length are invalid for arrays the asset does not define", cell: SEM_IDS.lengthZero, covers: [B("pointer-length-zero-when-absent")],
    rewrite: (g) => { for (const i of idxOf(g, "len-zero")) g.nodes[i].configuration.pointer.value[0] = "/myProperty"; }
  },
  {
    id: "matrix-node-translation-invalid", description: "the translation pointer of a node that only has a matrix is invalid", cell: SEM_IDS.matrixNode, covers: [B("pointer-node-trs-matrix")],
    rewrite: (g) => { for (const i of idxOf(g, "matrix-translation")) g.nodes[i].configuration.pointer.value[0] = "/myProperty"; }
  },
  {
    id: "template-socket-id-not-decoded", description: "the template parameter id is taken verbatim (`my~1index`, `a~0b`) instead of decoding `~1` and `~0`", cell: SEM_IDS.escapes, covers: [B("pointer-template-escaping")],
    rewrite: (g) => { for (const i of idxOf(g, "esc-int")) { g.nodes[i].values["my~1index"] = g.nodes[i].values["my/index"]; delete g.nodes[i].values["my/index"]; } for (const i of idxOf(g, "esc-tilde")) { g.nodes[i].values["a~0b"] = g.nodes[i].values["a~b"]; delete g.nodes[i].values["a~b"]; } }
  },
  {
    id: "template-integer-off-by-one", description: "the integer template parameter is substituted as value + 1", cell: SEM_IDS.escapes, covers: [B("pointer-effective-generation")],
    rewrite: (g) => { for (const i of [...idxOf(g, "esc-int"), ...idxOf(g, "esc-tilde")]) for (const v of Object.values<J>(g.nodes[i].values)) v.value[0] += 1; }
  },
  ...TYPE_SAMPLES.map((t): SemMut => ({
    id: `variable-initial-ignored@${t.sig}`, description: `variables of type ${t.sig} start at the type default: their declared initial value is ignored`, cell: typeCellId(t.sig),
    covers: [N("variable/get"), `KHR_interactivity/graph.type.signature=${t.sig}`, "KHR_interactivity/graph.variable.value"],
    rewrite: (g) => { for (const v of g.variables as J[]) if (v.name === `cts.type.${t.sig}`) delete v.value; }
  })),
  {
    id: "branch-condition-cached", description: "flow/branch evaluates its condition once and reuses the first result", cell: SEM_IDS.branchEach, covers: [N("flow/branch"), B("flow-branch-evaluates-each-time")],
    rewrite: (g) => { for (const i of idxOf(g, "each-time")) g.nodes[i].values.condition = { type: typeIdx(g, "bool"), value: [true] }; }
  }
];
for (const m of SEM_MUTS) TABLE_MUTANT_IDS.add(m.id);

export function semanticsMutants(cells: (p: Params) => CellDef[]): Mutant[] {
  return SEM_MUTS.map((m) => ({
    id: m.id,
    description: m.description,
    covers: m.covers,
    mutate: (p: Params) => ({ ...p, mutant: m.id }),
    appliesTo: (p: Params) => (cells(p) ?? []).some((c) => c.id === m.cell),
    rewrite: (json: J) => m.rewrite(graphOf(json))
  }));
}
