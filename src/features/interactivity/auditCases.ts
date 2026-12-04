/**
 * `interactivity.audit`: the P1 / P2 rows of docs/gap-audit.md section B11 (the #301 lenses applied to KHR_interactivity): invalid and omitted
 * configuration, evaluation order inside one node (variable/set, flow/for, flow/doN), flow/throttle state, delay ordering and overflow, custom
 * event queues, variable/interpolate types / zero duration / overshoot, effective-pointer identity and the dynamic delay limit.
 *
 * Hand-built graphs (GraphBuilder), judged inside the graph like the semantics cells; every cell has graph-rewrite mutants (`AUDIT_MUTS`) that
 * turn the graph into what a broken engine would execute, and `tests/interactivity.test.ts` requires a cell of every claimed id to flip.
 */
import { matches } from "./check";
import type { CellDef, StageApi, SubCtx } from "./asset";
import { GraphBuilder, type Src } from "./graph";
import { editGraph, graphOf } from "./mutants";
import { TABLE_MUTANT_IDS } from "./mutantsTable";
import type { Mutant, Params } from "../types";
import { N, P, pget, pset } from "./ptr/kit";

type G = GraphBuilder;
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const B = (slug: string) => `KHR_interactivity/behaviour.${slug}`;
const SPEC = (l: string) => `Specification.adoc ${l}`;

const setVar = (g: G, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });
const logWith = (g: G, v: number, digit: Src): number => setVar(g, v, g.val("math/add", { a: g.val("math/mul", { a: g.get(v), b: g.i(10) }), b: digit }));
const logSet = (g: G, v: number, digit: number): number => logWith(g, v, g.i(digit));
const addOne = (g: G, v: number): number => setVar(g, v, g.val("math/add", { a: g.get(v), b: g.i(1) }));
const eqI = (g: G, v: number, x: number): Src => g.eq(g.get(v), g.i(x));
const flagOf = (g: G, node: number, socket: string): Src => {
  const v = g.variable("bool", false);
  g.link(node, socket, setVar(g, v, g.b(true)));
  return g.get(v);
};
const lt = (g: G, a: Src, b: Src): Src => g.val("math/lt", { a, b });
const between = (g: G, x: Src, lo: number, hi: number): Src => g.and([lt(g, g.f(lo), x), lt(g, x, g.f(hi))]);
const near = (g: G, a: Src, b: Src, tol = 1e-6): Src => g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a, b }) }), b: g.f(tol) });
const comp = (g: G, sig: IvSig, v: Src, k: number): Src => g.out(g.node({ float2: "math/extract2", float3: "math/extract3", float4: "math/extract4", float2x2: "math/extract2x2", float3x3: "math/extract3x3", float4x4: "math/extract4x4" }[sig], { values: { a: v } }), String(k));
const linEase = (g: G) => ({ p1: g.vec("float2", [1 / 3, 1 / 3]), p2: g.vec("float2", [2 / 3, 2 / 3]) });
/** After `seconds` on the fake clock (a flow/setDelay on the chain). */
const wait = (c: SubCtx, seconds: number): void => {
  c.step(c.g.node("flow/setDelay", { values: { duration: c.g.f(seconds) } }), "in", "done");
  c.duration = Math.max(c.duration, seconds + 0.3);
};

type IvSig = "float2" | "float3" | "float4" | "float2x2" | "float3x3" | "float4x4";
const IV_TYPES: { sig: IvSig; from: number[]; to: number[]; k: number }[] = [
  { sig: "float2", from: [0, 0], to: [10, 20], k: 1 },
  { sig: "float3", from: [0, 0, 0], to: [10, 20, 30], k: 0 },
  { sig: "float4", from: [0, 0, 0, 1], to: [0, 0, 0, 3], k: 3 },
  { sig: "float2x2", from: [0, 0, 0, 0], to: [1, 2, 3, 4], k: 3 },
  { sig: "float3x3", from: [0, 0, 0, 0, 0, 0, 0, 0, 0], to: [1, 2, 3, 4, 5, 6, 7, 8, 9], k: 8 },
  { sig: "float4x4", from: Array.from({ length: 16 }, () => 0), to: Array.from({ length: 16 }, (_, k) => k + 1), k: 15 }
];
const BASE = ["event/onStart", "variable/set", "variable/get", "flow/branch"];

interface AuditCell extends CellDef {
  covers: string[];
}
function cell(id: string, label: string[], spec: string, covers: string[], duration: number, build: (ctx: SubCtx, g: G, S: any) => Src[], stage?: (st: StageApi) => unknown): AuditCell { // eslint-disable-line @typescript-eslint/no-explicit-any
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

export const AUDIT_IDS = {
  switchCfg: "flow/switch invalid cases",
  forCfg: "flow/for invalid initialIndex",
  waitAllCfg: "flow/waitAll invalid inputFlows",
  multiGateCfg: "flow/multiGate invalid booleans",
  varSwap: "variable/set simultaneous assignment",
  forReeval: "flow/for re-evaluates endIndex",
  doNPer: "flow/doN n per activation",
  throttle: "flow/throttle lastRemainingTime",
  delayOrder: "flow/setDelay done is deferred",
  delayHuge: "flow/setDelay huge duration",
  evQueue: "custom events queue",
  evReceivers: "custom event receivers",
  ivTypes: "variable/interpolate vector types",
  ivZero: "variable/interpolate duration 0",
  ivOvershoot: "variable/interpolate overshoot",
  ptrIdentity: "pointer/set cancels via other template",
  limits: "flow/setDelay dynamic limit"
} as const;

const LIMIT_PTR = "/extensions/KHR_interactivity/limits/maxActiveDelays";

export function auditCells(): CellDef[] {
  const cells: AuditCell[] = [];

  // ---- configuration fallbacks (lenses 4, 5) ------------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.switchCfg, ["flow/switch", "invalid cases"], SPEC("l.3328-3356 (a cases array with a non-integer / non-int32 element is ignored: default configuration, only `default`); duplicates are one socket; no configuration at all = default"),
    [...BASE, "flow/switch", "flow/switch.config:cases", B("config-invalid-switch-cases"), B("config-omitted-defaults")], 0, (c, g) => {
      const log = g.variable("int", 0);
      const variants: { cfg?: number[]; bad: boolean }[] = [{ cfg: [0.5, 1], bad: true }, { cfg: [1, 2147483648], bad: true }, { cfg: [1, 1], bad: false }, { bad: true }, { cfg: [3, 1.5], bad: true }];
      let prev: number[] = [];
      let first = -1;
      for (const v of variants) {
        const sw = g.node("flow/switch", { ...(v.cfg ? { config: { cases: v.cfg } } : {}), values: { selection: g.i(1) } });
        if (v.bad) g.role(sw, "sw-invalid");
        if (first < 0) first = sw;
        for (const p of prev) g.link(p, "out", sw);
        // `1` exists only when the cases array was valid; with the default configuration only `default` is a socket (the `1` flow is an extra entry)
        const one = logSet(g, log, 1), def = logSet(g, log, 2);
        g.link(sw, "1", one);
        g.link(sw, "default", def);
        prev = [one, def];
      }
      c.step(first, "in", null);
      c.setTails(prev.map((node) => ({ node, socket: "out" })));
      // selection 1: default for every invalid configuration, `1` exactly once for the valid duplicate
      return [eqI(g, log, 22122)];
    }));

  cells.push(cell(AUDIT_IDS.forCfg, ["flow/for", "invalid initialIndex"], SPEC("l.3411-3416 (initialIndex that is absent, not a literal number or not an int32 -> default configuration, zero); the index output of a never activated node is initialIndex"),
    [...BASE, "flow/for", B("config-invalid-for-initial-index"), B("config-omitted-defaults")], 0, (c, g) => {
      const rows: Src[] = [];
      const variants: { cfg?: number; want: number; bad: boolean }[] = [{ want: 0, bad: true }, { cfg: 3.7, want: 0, bad: true }, { cfg: 2147483648, want: 0, bad: true }, { cfg: 5, want: 5, bad: false }];
      variants.forEach((v) => {
        const f = g.node("flow/for", { ...(v.cfg !== undefined ? { config: { initialIndex: v.cfg } } : {}), values: { startIndex: g.i(0), endIndex: g.i(0) } });
        if (v.bad) g.role(f, "for-invalid");
        const rec = g.variable("int", -1);
        c.step(setVar(g, rec, g.out(f, "index")));
        rows.push(eqI(g, rec, v.want));
      });
      return rows;
    }));

  cells.push(cell(AUDIT_IDS.waitAllCfg, ["flow/waitAll", "invalid inputFlows"], SPEC("l.3538-3552 (inputFlows negative, above 64 or not an integer -> default configuration: no input flows, remainingInputs 0); 64 and 3 are valid and remainingInputs starts at them"),
    [...BASE, "flow/waitAll", "flow/waitAll.config:inputFlows", B("config-invalid-waitall-inputflows"), B("config-omitted-defaults")], 0, (c, g) => {
      const rows: Src[] = [];
      const variants: { cfg?: number; want: number; bad: boolean }[] = [{ cfg: 65, want: 0, bad: true }, { cfg: -1, want: 0, bad: true }, { cfg: 1.5, want: 0, bad: true }, { cfg: 64, want: 64, bad: false }, { want: 0, bad: true }, { cfg: 3, want: 3, bad: false }];
      variants.forEach((v) => {
        const w = g.node("flow/waitAll", { ...(v.cfg !== undefined ? { config: { inputFlows: v.cfg } } : {}) });
        if (v.bad) g.role(w, "wa-invalid");
        const rec = g.variable("int", -1);
        c.step(setVar(g, rec, g.out(w, "remainingInputs")));
        rows.push(eqI(g, rec, v.want));
      });
      return rows;
    }));

  cells.push(cell(AUDIT_IDS.multiGateCfg, ["flow/multiGate", "isLoop not a bool"], SPEC("l.3477-3480 (if either isRandom or isLoop is not a literal boolean the default configuration is used for BOTH: sequential, no loop); omitted configuration is the same"),
    [...BASE, "flow/for", "flow/multiGate", B("config-invalid-multigate-bools"), B("config-omitted-defaults")], 0, (c, g) => {
      const logs: number[] = [];
      let prevLoop = -1;
      const mk = (cfg: Record<string, boolean | string> | undefined) => {
        const lv = g.variable("int", 0);
        logs.push(lv);
        // 7 activations of a 5-output gate: sequential without loop gives 1 2 3 4 5, a loop would continue 1 2, a random order is no 12345 (1 in 120)
        const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(7) } });
        const mg = g.node("flow/multiGate", cfg ? { config: cfg } : {});
        g.role(mg, "mg-invalid");
        g.link(loop, "loopBody", mg);
        ["0", "1", "2", "3", "4"].forEach((id, k) => g.link(mg, id, logSet(g, lv, k + 1)));
        if (prevLoop < 0) c.step(loop, "in", null);
        else g.link(prevLoop, "completed", loop);
        prevLoop = loop;
      };
      mk({ isRandom: true, isLoop: "yes" });
      mk({ isRandom: "yes", isLoop: true });
      mk(undefined);
      c.setTails([{ node: prevLoop, socket: "completed" }]);
      return logs.map((v) => eqI(g, v, 12345));
    }));

  // ---- evaluation order inside one node (lens 3) --------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.varSwap, ["variable/set", "swap in one node"], SPEC("l.3754-3760 (evaluate ALL input values, then assign each unique variable): a = b, b = a in one node swaps; a variable listed twice is a single socket; works for mixed types in one node"),
    [...BASE, B("variable-set-evaluates-all-first")], 0, (c, g) => {
      const a = g.variable("int", 1), b = g.variable("int", 2), p = g.variable("float3", [1, 2, 3]), q = g.variable("float3", [4, 5, 6]);
      const sw = g.node("variable/set", { config: { variables: [a, b, b, p, q] }, values: { [String(a)]: g.get(b), [String(b)]: g.get(a), [String(p)]: g.get(q), [String(q)]: g.get(p) } });
      g.role(sw, "swap");
      c.step(sw);
      return [eqI(g, a, 2), eqI(g, b, 1), matches(g, "float3", g.get(p), [4, 5, 6]), matches(g, "float3", g.get(q), [1, 2, 3])];
    }));

  cells.push(cell(AUDIT_IDS.forReeval, ["flow/for", "endIndex re-read, start once"], SPEC("l.3417-3436 (step 1-2 once per activation, then `goto step 3`: endIndex is evaluated before every iteration; startIndex is not): the body lowers the end to 3 at index 1 and raises the start variable to 100 at index 0"),
    [...BASE, "flow/for", "flow/sequence", "math/eq", B("flow-for-end-reevaluated")], 0, (c, g) => {
      const lim = g.variable("int", 5), st = g.variable("int", 0), cnt = g.variable("int", 0), after = g.variable("int", -1);
      const loop = g.node("flow/for", { values: { startIndex: g.get(st), endIndex: g.get(lim) } });
      g.role(loop, "for-end");
      c.step(loop, "in", null);
      const seq = g.node("flow/sequence");
      g.link(loop, "loopBody", seq);
      g.link(seq, "00", addOne(g, cnt));
      const b1 = g.node("flow/branch", { values: { condition: g.eq(g.out(loop, "index"), g.i(1)) } });
      g.link(b1, "true", setVar(g, lim, g.i(3)));
      g.link(seq, "01", b1);
      const b0 = g.node("flow/branch", { values: { condition: g.eq(g.out(loop, "index"), g.i(0)) } });
      g.link(b0, "true", setVar(g, st, g.i(100)));
      g.link(seq, "02", b0);
      const rec = setVar(g, after, g.out(loop, "index"));
      g.link(loop, "completed", rec);
      c.setTails([{ node: rec, socket: "out" }]);
      return [eqI(g, cnt, 3), eqI(g, after, 3)];
    }));

  cells.push(cell(AUDIT_IDS.doNPer, ["flow/doN", "n read per activation"], SPEC("l.3451-3460 (n is evaluated on every activation of in): a larger n later lets more activations through; n = 0 and n < 0 never activate out"),
    [...BASE, "flow/doN", "flow/for", "flow/sequence", B("flow-donce-n-per-activation")], 0, (c, g) => {
      const nv = g.variable("int", 2), cnt = g.variable("int", 0);
      const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.i(6) } });
      c.step(loop, "in", null);
      const seq = g.node("flow/sequence");
      g.link(loop, "loopBody", seq);
      const b = g.node("flow/branch", { values: { condition: g.eq(g.out(loop, "index"), g.i(3)) } });
      g.link(b, "true", setVar(g, nv, g.i(4)));
      g.link(seq, "00", b);
      const d = g.node("flow/doN", { values: { n: g.get(nv) } });
      g.role(d, "donce-main");
      g.link(seq, "01", d);
      g.link(d, "out", addOne(g, cnt));
      const after = g.node("flow/sequence");
      g.link(loop, "completed", after);
      const z = g.node("flow/doN", { values: { n: g.i(0) } });
      const ng = g.node("flow/doN", { values: { n: g.i(-1) } });
      const zf = flagOf(g, z, "out"), nf = flagOf(g, ng, "out");
      g.link(after, "00", z);
      g.link(after, "01", ng);
      c.setTails([{ node: after, socket: "02" }]);
      return [eqI(g, cnt, 4), g.eq(g.out(d, "currentCount"), g.i(4)), g.not(zf), g.not(nf)];
    }));

  cells.push(cell(AUDIT_IDS.throttle, ["flow/throttle", "lastRemainingTime"], SPEC("l.3586-3607 (NaN until the first valid activation; 0 after an activation that passed; the positive remaining time when throttled; reset -> NaN; an invalid duration goes to err and keeps the value)"),
    [...BASE, "flow/throttle", "flow/sequence", "math/isNaN", B("flow-throttle-last-remaining")], 0, (c, g) => {
      const r = [0, 1, 2, 3, 4].map(() => g.variable("bool", false));
      const s = g.node("flow/sequence");
      c.step(s, "in", null);
      const t = g.node("flow/throttle", { values: { duration: g.f(1000) } });
      const te = g.node("flow/throttle", { values: { duration: g.f(-1) } });
      const lrt = g.out(t, "lastRemainingTime");
      const steps: (number | [number, string])[] = [
        setVar(g, r[0], g.val("math/isNaN", { a: lrt })), t, setVar(g, r[1], g.eq(lrt, g.f(0))), t,
        setVar(g, r[2], g.and([lt(g, g.f(999), lrt), g.val("math/le", { a: lrt, b: g.f(1000) })])), [t, "reset"], setVar(g, r[3], g.val("math/isNaN", { a: lrt })),
        te, setVar(g, r[4], g.val("math/isNaN", { a: g.out(te, "lastRemainingTime") }))
      ];
      steps.forEach((x, k) => {
        const id = String(k).padStart(2, "0");
        if (Array.isArray(x)) g.link(s, id, x[0], x[1]);
        else g.link(s, id, x);
      });
      c.setTails([{ node: s, socket: String(steps.length).padStart(2, "0") }]);
      g.role(t, "throttle");
      return r.map((v) => g.get(v));
    }));

  // ---- delays (lenses 3, 5) -------------------------------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.delayOrder, ["flow/setDelay", "done deferred, time order"], SPEC("l.3640-3652 (done is scheduled for activationTime and out follows at once, also for duration 0; delays complete in time order): d(0) out first, then its done, then the 0.1 s delay, last the 0.3 s one scheduled first"),
    [...BASE, "flow/setDelay", "flow/sequence", B("flow-delay-async-order")], 0.6, (c, g) => {
      const log = g.variable("int", 0);
      const s = g.node("flow/sequence");
      c.step(s, "in", null);
      const d2 = g.node("flow/setDelay", { values: { duration: g.f(0.3) } });
      const d3 = g.node("flow/setDelay", { values: { duration: g.f(0.1) } });
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(0) } });
      g.role(d1, "delay-zero");
      g.link(s, "00", d2); g.link(s, "01", d3); g.link(s, "02", d1);
      g.link(d1, "out", logSet(g, log, 1));
      g.link(d1, "done", logSet(g, log, 2));
      g.link(d3, "done", logSet(g, log, 3));
      const last = logSet(g, log, 4);
      g.link(d2, "done", last);
      c.setTails([{ node: last, socket: "out" }]);
      return [eqI(g, log, 1234)];
    }));

  cells.push(cell(AUDIT_IDS.delayHuge, ["flow/setDelay", "duration 1e300"], SPEC("l.3628-3634 (an engine MUST NOT let an out-of-range duration change behaviour, e.g. overflow into an immediate done: exceeding its maximum leads to err); done must never run within the cell"),
    [...BASE, "flow/setDelay", "math/xor", B("flow-delay-huge-duration")], 0.4, (c, g) => {
      const d = g.node("flow/setDelay", { values: { duration: g.f(1e300) } });
      g.role(d, "delay-huge");
      c.step(d, "in", null);
      const ov = g.variable("bool", false), ev = g.variable("bool", false), dv = g.variable("bool", false);
      const oSet = setVar(g, ov, g.b(true)), eSet = setVar(g, ev, g.b(true)), dSet = setVar(g, dv, g.b(true));
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      g.link(d, "out", oSet); g.link(d, "err", eSet); g.link(d, "done", dSet);
      g.link(oSet, "out", w);
      c.setTails([{ node: w, socket: "done" }, { node: eSet, socket: "out" }]);
      // exactly one of out / err; the delayed activation never happens (the delay would last 1e300 s)
      return [g.val("math/xor", { a: g.get(ov), b: g.get(ev) }), g.not(g.get(dv))];
    }));

  // ---- custom events (lens 3: event queues) ---------------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.evQueue, ["custom events", "three sends in a row"], SPEC("l.348-356, l.4633-4640 (each send is its own event occurrence): three sends with payloads 1, 2, 3 reach the receiver as three activations in send order (log 123), none coalesced or overwritten"),
    [...BASE, "event/send", "event/receive", "event/receive.config:event", "event/send.config:event", "flow/setDelay", B("custom-event-queue-fifo"), B("custom-event-send-receive")], 0.5, (c, g) => {
      const ev = g.event("cts.queue", { n: { sig: "int", value: [0] } });
      const log = g.variable("int", 0);
      const recv = g.node("event/receive", { config: { event: ev } });
      c.startAt(recv);
      c.step(logWith(g, log, g.out(recv, "n")));
      const start = g.node("event/onStart");
      const sends = [1, 2, 3].map((n) => g.role(g.node("event/send", { config: { event: ev }, values: { n: g.i(n) } }), `queue-send-${n}`));
      g.link(start, "out", sends[0]);
      g.link(sends[0], "out", sends[1]);
      g.link(sends[1], "out", sends[2]);
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.3) } });
      g.link(sends[2], "out", w);
      c.setTails([{ node: w, socket: "done" }]);
      return [eqI(g, log, 123)];
    }));

  cells.push(cell(AUDIT_IDS.evReceivers, ["custom event", "two receivers, JSON order"], SPEC("l.4591-4592 (all event/receive nodes of one index activate in JSON order with the same output values within one occurrence): sends 4 then 5 -> receiver 1 and 2 each log the payload per occurrence: 4455"),
    [...BASE, "event/send", "event/receive", "event/receive.config:event", "event/send.config:event", "flow/setDelay", B("custom-event-receivers-same-values"), B("custom-event-send-receive")], 0.5, (c, g) => {
      const ev = g.event("cts.recv", { m: { sig: "int", value: [0] } });
      const never = g.event("cts.never", { m: { sig: "int", value: [0] } });
      const log = g.variable("int", 0);
      const r1 = g.node("event/receive", { config: { event: ev } });
      c.startAt(r1);
      c.step(logWith(g, log, g.out(r1, "m")));
      const r2 = g.node("event/receive", { config: { event: ev } });
      g.role(r2, "second-receiver");
      g.link(r2, "out", logWith(g, log, g.out(r2, "m")));
      const start = g.node("event/onStart");
      const s1 = g.node("event/send", { config: { event: ev }, values: { m: g.i(4) } });
      const s2 = g.node("event/send", { config: { event: ev }, values: { m: g.i(5) } });
      g.link(start, "out", s1);
      g.link(s1, "out", s2);
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.3) } });
      g.link(s2, "out", w);
      c.setTails([{ node: w, socket: "done" }]);
      void never;
      return [eqI(g, log, 4455)];
    }));

  // ---- variable/interpolate (lenses 1, 2, 5) --------------------------------------------------------------------------------------
  for (const t of IV_TYPES) {
    cells.push(cell(`${AUDIT_IDS.ivTypes} ${t.sig}`, ["variable/interpolate", t.sig], SPEC(`l.3794-3800, l.3846-3857 (${t.sig} is an allowed variable type; without useSlerp every component interpolates linearly; the end value is the exact target and done fires)`),
      [...BASE, "variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp", "flow/setDelay", B("variable-interpolate-vector-types")], 0.7, (c, g) => {
        const v = g.variable(t.sig, t.from);
        const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.vec(t.sig, t.to), duration: g.f(0.4), ...linEase(g) } });
        g.role(it, "iv-type");
        c.step(it, "in", "out");
        const done = flagOf(g, it, "done");
        wait(c, 0.2);
        const mid = g.variable("bool", false);
        const cs = t.to.map((_, k) => comp(g, t.sig, g.get(v), k));
        // linear: component k moves by the same fraction f of its distance; strictly between start and target at half time
        const frac = g.val("math/div", { a: g.val("math/sub", { a: cs[t.k], b: g.f(t.from[t.k]) }), b: g.f(t.to[t.k] - t.from[t.k]) });
        c.step(setVar(g, mid, g.and([lt(g, g.f(0.1), frac), lt(g, frac, g.f(0.9)), ...cs.map((x, k) => near(g, x, g.val("math/add", { a: g.f(t.from[k]), b: g.val("math/mul", { a: frac, b: g.f(t.to[k] - t.from[k]) }) })))])));
        wait(c, 0.5);
        return [g.get(mid), matches(g, t.sig, g.get(v), t.to), done];
      }));
  }

  cells.push(cell(AUDIT_IDS.ivZero, ["variable/interpolate", "duration 0"], SPEC("l.3841-3857 (duration 0 is valid: nothing happens at activation, the next tick sets the target and activates done): out fires with the variable still 0, 0.2 s later it is 1"),
    [...BASE, "variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp", "flow/setDelay", B("variable-interpolate-zero-duration")], 0.4, (c, g) => {
      const v = g.variable("float", 0);
      const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(0), ...linEase(g) } });
      g.role(it, "iv-zero");
      c.step(it, "in", "out");
      const imm = g.variable("bool", false);
      c.step(setVar(g, imm, g.eq(g.get(v), g.f(0))));
      const dn = flagOf(g, it, "done");
      const er = flagOf(g, it, "err");
      wait(c, 0.2);
      return [g.get(imm), g.eq(g.get(v), g.f(1)), dn, g.not(er)];
    }));

  cells.push(cell(AUDIT_IDS.ivOvershoot, ["variable/interpolate", "control points y = 3"], SPEC("l.3858-3862 (control points whose y leaves [0, 1] are valid and overshoot the target: not an error); the value passes 1.2 around half time and ends exactly on 1"),
    [...BASE, "variable/interpolate", "variable/interpolate.config:variable", "variable/interpolate.config:useSlerp", "flow/setDelay", B("interpolate-easing-overshoot")], 0.7, (c, g) => {
      const v = g.variable("float", 0);
      const it = g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(0.4), p1: g.vec("float2", [1 / 3, 3]), p2: g.vec("float2", [2 / 3, 3]) } });
      g.role(it, "iv-over");
      c.step(it, "in", "out");
      const er = flagOf(g, it, "err"), dn = flagOf(g, it, "done");
      wait(c, 0.2);
      const mid = g.variable("bool", false);
      c.step(setVar(g, mid, g.and([lt(g, g.f(1.2), g.get(v)), lt(g, g.get(v), g.f(3))])));
      wait(c, 0.5);
      return [g.get(mid), g.not(er), g.eq(g.get(v), g.f(1)), dn];
    }));

  // ---- Object Model identity (lens 6) ---------------------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.ptrIdentity, ["pointer/set", "other template form"], SPEC("l.4153-4155, l.4247-4248 (the interpolation entry is matched by the EFFECTIVE pointer): an interpolation of the literal /nodes/K/translation is cancelled by a pointer/set of /nodes/[n]/translation (integer template, n = K) -- done never fires, the written value stays"),
    [...BASE, "pointer/interpolate", "pointer/interpolate.config:pointer", "pointer/interpolate.config:type", "pointer/get", "flow/setDelay", "flow/sequence", P("/nodes/{}/translation"), B("pointer-effective-pointer-identity")], 0.9, (c, g, S) => {
      const d = g.variable("bool", false);
      const seq = g.node("flow/sequence");
      c.step(seq, "in", null);
      const b1 = g.node("pointer/interpolate", { config: { pointer: `/nodes/${S.node}/translation`, type: g.type("float3") }, values: { value: g.vec("float3", [1, 0, 0]), duration: g.f(0.4), ...linEase(g) } });
      g.link(b1, "done", setVar(g, d, g.b(true)));
      const w = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      const bs = pset(g, "/nodes/[n]/translation", "float3", g.vec("float3", [0, 0.25, 0]), { n: g.i(S.node) });
      g.role(bs, "ident-set");
      g.link(w, "done", bs);
      const late = g.node("flow/setDelay", { values: { duration: g.f(0.7) } });
      g.link(seq, "00", b1); g.link(seq, "01", w); g.link(seq, "02", late);
      c.setTails([{ node: late, socket: "done" }]);
      const f = pget(g, `/nodes/${S.node}/translation`, "float3");
      return [g.not(g.get(d)), g.and([f.ok, matches(g, "float3", f.v, [0, 0.25, 0], { rel: 1e-6, absFloor: 1e-6 })])];
    },
    (st: StageApi) => ({ node: st.addNode({ name: `in.a.${st.index}`, translation: [0, 0, 0] }) })));

  // ---- dynamic limits (n/a made testable) --------------------------------------------------------------------------------------------
  cells.push(cell(AUDIT_IDS.limits, ["flow/setDelay", "maxActiveDelays + 1"], SPEC("l.402-411, l.4764-4788 (exceeding the number of simultaneous delays yields err): when the engine discloses a small limit L (<= 16), L + 1 delays give L times out and one err; an undisclosed limit (2147483647) makes the cell pass vacuously"),
    [...BASE, "flow/setDelay", "flow/for", "pointer/get", P("/extensions/KHR_interactivity/limits/maxActiveDelays"), B("dynamic-limits-err-flow")], 0.4, (c, g) => {
      const lim = pget(g, LIMIT_PTR, "int");
      g.role(lim.node, "limit-read");
      const outs = g.variable("int", 0), errs = g.variable("int", 0);
      // a limit that is not exposed (isValid false: ptr.own reports that) or undisclosed (2147483647) leaves nothing to exercise
      const small = g.and([lim.ok, g.val("math/ge", { a: lim.v, b: g.i(1) }), g.val("math/le", { a: lim.v, b: g.i(16) })]);
      const br = g.node("flow/branch", { values: { condition: small } });
      c.step(br, "in", null);
      const loop = g.node("flow/for", { values: { startIndex: g.i(0), endIndex: g.val("math/add", { a: lim.v, b: g.i(1) }) } });
      g.link(br, "true", loop);
      const d = g.node("flow/setDelay", { values: { duration: g.f(3) } });
      g.link(loop, "loopBody", d);
      g.link(d, "out", addOne(g, outs));
      g.link(d, "err", addOne(g, errs));
      const rec = g.variable("bool", false);
      const fin = setVar(g, rec, g.b(true));
      g.link(loop, "completed", fin);
      const noLoop = setVar(g, rec, g.b(true));
      g.link(br, "false", noLoop);
      c.setTails([{ node: fin, socket: "out" }, { node: noLoop, socket: "out" }]);
      return [g.or2(g.not(small), g.and([g.eq(g.get(outs), lim.v), g.eq(g.get(errs), g.i(1))]))];
    }));

  return cells;
}

// ---- graph rewrites -----------------------------------------------------------------------------------------------------------------
interface AuditMut { id: string; description: string; cell: string; covers: string[]; rewrite(g: J): void }
const idxOf = (g: J, role: string): number[] => (g.nodes as J[]).map((n, i) => (n.extras?.sem === role ? i : -1)).filter((i) => i >= 0);
const typeIdx = (g: J, sig: string): number => { let i = g.types.findIndex((t: J) => t.signature === sig); if (i < 0) i = g.types.push({ signature: sig }) - 1; return i; };
const lit = (g: J, sig: string, v: number[]): J => ({ type: typeIdx(g, sig), value: v });
const setCfg = (n: J, key: string, v: (number | boolean | string)[]): void => { (n.configuration ??= {})[key] = { value: v }; };

const AUDIT_MUTS: AuditMut[] = [
  { id: "switch-invalid-cases-honoured", description: "a flow/switch with an invalid cases array keeps its valid elements (cases [0.5, 1] -> [1]) instead of using the default configuration", cell: AUDIT_IDS.switchCfg, covers: [B("config-invalid-switch-cases"), B("config-omitted-defaults")],
    rewrite: (g) => { for (const i of idxOf(g, "sw-invalid")) setCfg(g.nodes[i], "cases", [1]); } },
  { id: "for-invalid-initial-honoured", description: "an invalid or absent flow/for initialIndex is not the default 0 (3.7 truncated, 2147483648 wrapped, absent treated as 9)", cell: AUDIT_IDS.forCfg, covers: [B("config-invalid-for-initial-index")],
    rewrite: (g) => { for (const i of idxOf(g, "for-invalid")) setCfg(g.nodes[i], "initialIndex", [9]); } },
  { id: "waitall-invalid-inputflows-honoured", description: "an invalid or absent flow/waitAll inputFlows is clamped / truncated into a usable count (7) instead of the default 0", cell: AUDIT_IDS.waitAllCfg, covers: [B("config-invalid-waitall-inputflows")],
    rewrite: (g) => { for (const i of idxOf(g, "wa-invalid")) setCfg(g.nodes[i], "inputFlows", [7]); } },
  { id: "multigate-invalid-bool-ignored", description: "a flow/multiGate whose isRandom / isLoop is not a boolean still honours the valid property (isLoop true) or reads the invalid one as true", cell: AUDIT_IDS.multiGateCfg, covers: [B("config-invalid-multigate-bools")],
    rewrite: (g) => { for (const i of idxOf(g, "mg-invalid")) { setCfg(g.nodes[i], "isRandom", [false]); setCfg(g.nodes[i], "isLoop", [true]); } } },
  { id: "variable-set-sequential", description: "variable/set assigns the variables one after the other, so the second input already sees the first assignment (a swap collapses)", cell: AUDIT_IDS.varSwap, covers: [B("variable-set-evaluates-all-first")],
    rewrite: (g) => {
      for (const i of idxOf(g, "swap")) {
        const n = g.nodes[i];
        const keys = Object.keys(n.values);
        // a := b; b := a (reads the NEW a, i.e. the old b): both read the first input's source; same for the float3 pair
        n.values[keys[1]] = n.values[keys[0]];
        n.values[keys[3]] = n.values[keys[2]];
      }
    } },
  { id: "for-end-latched", description: "flow/for evaluates endIndex once at the start of the loop instead of before every iteration", cell: AUDIT_IDS.forReeval, covers: [B("flow-for-end-reevaluated")],
    rewrite: (g) => { for (const i of idxOf(g, "for-end")) g.nodes[i].values.endIndex = lit(g, "int", [5]); } },
  { id: "donce-n-latched", description: "flow/doN reads n only once (its first activation)", cell: AUDIT_IDS.doNPer, covers: [B("flow-donce-n-per-activation")],
    rewrite: (g) => { for (const i of idxOf(g, "donce-main")) g.nodes[i].values.n = lit(g, "int", [2]); } },
  { id: "throttle-reset-ignored", description: "flow/throttle ignores its reset input flow (lastRemainingTime keeps its value)", cell: AUDIT_IDS.throttle, covers: [B("flow-throttle-last-remaining")],
    rewrite: (g) => { for (const n of g.nodes as J[]) for (const [k, f] of Object.entries<J>(n.flows ?? {})) if (f.socket === "reset") delete n.flows[k]; } },
  { id: "throttle-last-remaining-zero", description: "flow/throttle reports lastRemainingTime 0 at all times (never NaN, never the remaining time)", cell: AUDIT_IDS.throttle, covers: [B("flow-throttle-last-remaining")],
    rewrite: (g) => editGraph(g, (n, i, e) => { for (const t of idxOf(g, "throttle")) if (i === t) e.redirect(i, "lastRemainingTime", e.lit("float", 0)); return undefined; }) },
  { id: "delay-done-synchronous", description: "flow/setDelay with duration 0 activates done synchronously, before out", cell: AUDIT_IDS.delayOrder, covers: [B("flow-delay-async-order")],
    rewrite: (g) => editGraph(g, (n, i, e) => {
      if (n.extras?.sem !== "delay-zero") return undefined;
      return e.add({ declaration: e.decl("flow/sequence"), flows: { "00": n.flows.done, "01": n.flows.out } });
    }) },
  { id: "delay-overflow-immediate", description: "a flow/setDelay duration beyond the engine's range overflows into a short / immediate delay instead of err", cell: AUDIT_IDS.delayHuge, covers: [B("flow-delay-huge-duration")],
    rewrite: (g) => { for (const i of idxOf(g, "delay-huge")) g.nodes[i].values.duration = lit(g, "float", [0.05]); } },
  { id: "event-payload-overwritten", description: "events sent in a row overwrite each other's payload: every delivery sees the last one (3)", cell: AUDIT_IDS.evQueue, covers: [B("custom-event-queue-fifo")],
    rewrite: (g) => { for (const r of ["queue-send-1", "queue-send-2"]) for (const i of idxOf(g, r)) g.nodes[i].values.n = lit(g, "int", [3]); } },
  { id: "event-second-receiver-skipped", description: "only the first event/receive node of an event index is activated", cell: AUDIT_IDS.evReceivers, covers: [B("custom-event-receivers-same-values")],
    rewrite: (g) => { for (const i of idxOf(g, "second-receiver")) setCfg(g.nodes[i], "event", [g.events.findIndex((e: J) => e.id === "cts.never")]); } },
  { id: "interpolate-vector-jump", description: "variable/interpolate of float3 / float2x2 / float4 variables jumps to the target (no intermediate values)", cell: AUDIT_IDS.ivTypes, covers: [B("variable-interpolate-vector-types")],
    rewrite: (g) => { for (const i of idxOf(g, "iv-type")) g.nodes[i].values.duration = lit(g, "float", [0]); } },
  { id: "interpolate-zero-duration-immediate", description: "variable/interpolate with duration 0 assigns the target at activation (before out) and never activates done", cell: AUDIT_IDS.ivZero, covers: [B("variable-interpolate-zero-duration")],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (n.extras?.sem !== "iv-zero") return undefined;
      const v = n.configuration.variable.value[0];
      return e.add({ declaration: e.decl("variable/set"), configuration: { variables: { value: [v] } }, values: { [String(v)]: e.lit("float", 1) }, flows: { out: n.flows.out } });
    }) },
  { id: "interpolate-overshoot-clamped", description: "variable/interpolate clamps the eased progress to [0, 1] (no overshoot)", cell: AUDIT_IDS.ivOvershoot, covers: [B("interpolate-easing-overshoot")],
    rewrite: (g) => { for (const i of idxOf(g, "iv-over")) { g.nodes[i].values.p1 = lit(g, "float2", [1 / 3, 1]); g.nodes[i].values.p2 = lit(g, "float2", [2 / 3, 1]); } } },
  { id: "interpolate-overshoot-rejected", description: "variable/interpolate rejects control points with y outside [0, 1] (activates err)", cell: AUDIT_IDS.ivOvershoot, covers: [B("interpolate-easing-overshoot")],
    rewrite: (g) => { for (const i of idxOf(g, "iv-over")) g.nodes[i].values.p1 = lit(g, "float2", [2, 3]); } },
  { id: "set-cancels-only-same-template", description: "a pointer/set cancels only interpolations started with the same template text (the interpolation keeps running)", cell: AUDIT_IDS.ptrIdentity, covers: [B("pointer-effective-pointer-identity")],
    rewrite: (g) => { for (const i of idxOf(g, "ident-set")) g.nodes[i].configuration.pointer.value[0] = "/nodes/[n]/scale"; } },
  { id: "delay-limit-ignored", description: "the engine reports a small maxActiveDelays (3) but accepts more delays", cell: AUDIT_IDS.limits, covers: [B("dynamic-limits-err-flow")],
    rewrite: (g) => editGraph(g, (n, i, e) => { for (const t of idxOf(g, "limit-read")) if (i === t) e.redirect(i, "value", e.lit("int", 3)); return undefined; }) }
];
for (const m of AUDIT_MUTS) TABLE_MUTANT_IDS.add(m.id);

export function auditMutants(cells: (p: Params) => CellDef[]): Mutant[] {
  return AUDIT_MUTS.map((m) => ({
    id: m.id,
    description: m.description,
    covers: m.covers,
    mutate: (p: Params) => ({ ...p, mutant: m.id }),
    appliesTo: (p: Params) => (cells(p) ?? []).some((c) => c.id.startsWith(m.cell)),
    rewrite: (json: J) => m.rewrite(graphOf(json))
  }));
}
