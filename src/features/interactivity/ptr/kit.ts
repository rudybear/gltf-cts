/**
 * Toolkit of the Object Model pointer cells (spec Specification.adoc "Object Model Access", l.3861-4276): graph-building helpers shared by
 * the pointer modules. Every helper builds ordinary core nodes (pointer/get, pointer/set, math/*, flow/branch, variable/*), so a cell passes
 * only when the engine's Object Model implementation agrees with the spec.
 *
 * Conventions
 *  - authored values the graph compares exactly are dyadic rationals (exact in binary32), tolerance 1e-6 otherwise (`close`);
 *  - a write that changes what is rendered is gated by everything checkable BEFORE it (`pre`, captured in a variable first, because a value
 *    node may be re-evaluated after the write) and verified AFTER it by a read-back; a failed read-back undoes the write, so the red X
 *    stays visible whenever any step fails (RED MEANS FAIL);
 *  - a read-only pointer is tested with get (authored value) and a set that MUST activate `err` and not change the value (l.4129-4131).
 */
import type { CellDef, StageApi, SubCtx } from "../asset";
import { components, matches } from "../check";
import { GraphBuilder, type Sig, type Src } from "../graph";

export type V = number | boolean | number[];
export const N = (id: string) => `KHR_interactivity/node:${id}`;
export const P = (template: string) => `KHR_interactivity/pointer:${template}`;
/** Coverage ids every pointer cell claims for the node kinds it uses. */
export const PTR_NODES = [N("pointer/get"), N("pointer/get.config:pointer"), N("pointer/get.config:type"), N("event/onStart"), N("flow/branch"), N("variable/set"), N("variable/get")];
export const PTR_SET = [N("pointer/set"), N("pointer/set.config:pointer"), N("pointer/set.config:type")];

export interface PGet {
  v: Src;
  ok: Src;
  node: number;
}
/** A pointer/get node; the pointer template (named parameters `[i]` / `{r}`) with its value sockets. */
export function pget(g: GraphBuilder, pointer: string, sig: Sig, params: Record<string, Src> = {}): PGet {
  const node = g.node("pointer/get", { config: { pointer, type: g.type(sig) }, values: params });
  return { v: g.out(node, "value"), ok: g.out(node, "isValid"), node };
}
/** pointer/set node (not wired). Value type `sig`. */
export function pset(g: GraphBuilder, pointer: string, sig: Sig, value: Src, params: Record<string, Src> = {}): number {
  return g.node("pointer/set", { config: { pointer, type: g.type(sig) }, values: { ...params, value } });
}

/** True when `a` equals `b` (a constant or another socket): per component within 1e-6 (relative, absolute floor 1e-6) for floats, exact for int / bool, ref/eq for refs; NaN expected -> math/isNaN. */
export function close(g: GraphBuilder, sig: Sig, a: Src, b: V | Src, tol = 1e-6): Src {
  const isSrc = typeof b === "object" && !Array.isArray(b);
  if (sig === "bool" || sig === "int") return g.eq(a, isSrc ? (b as Src) : g.konst(sig, b as number | boolean));
  if (sig === "ref") return g.val("ref/eq", { a, b: isSrc ? (b as Src) : g.nullRef() });
  if (isSrc) {
    // two sockets: |a - b| <= tol per component
    return g.and(components(g, sig, g.val("math/sub", { a, b: b as Src })).map((d) => g.val("math/le", { a: g.val("math/abs", { a: d }), b: g.f(tol) })));
  }
  return matches(g, sig, a, b as number | number[], { rel: tol, absFloor: tol });
}

/** Evaluate `expr` NOW (flow time) into a fresh bool variable; returns the variable reader. */
export function capture(c: SubCtx, name: string, expr: Src): Src {
  const g = c.g;
  const v = g.variable("bool", false, name);
  c.step(g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: expr } }));
  return g.get(v);
}

/**
 * The write-and-verify flow of a mutable property whose write is visible: pre-checks (`pre`, captured), write `pass`, read back, undo to `rest`
 * when the read-back fails. Returns the pass expression (pre && read-back); call `c.finish(pass, rows, null)` (the reveal is the write itself).
 * `value`: the socket the write takes its value from (default: the constant `pass`; the read-back always compares with `pass`).
 */
export function writeFlow(c: SubCtx, o: { pointer: string; sig: Sig; rest: V; pass: V; params?: Record<string, Src>; pre?: Src[]; checkRest?: boolean; value?: Src }): { pass: Src; rows: Src[] } {
  const g = c.g;
  const params = o.params ?? {};
  const g0 = pget(g, o.pointer, o.sig, params);
  const preRows = [g0.ok, ...(o.checkRest === false ? [] : [close(g, o.sig, g0.v, o.rest)]), ...(o.pre ?? [])];
  const preV = capture(c, `TestResult_Pre_${c.id}`, g.and(preRows));
  const br = g.node("flow/branch", { values: { condition: preV } });
  c.step(br, "in", null);
  const set = pset(g, o.pointer, o.sig, o.value ?? g.konst(o.sig, o.pass), params);
  g.link(br, "true", set);
  const g1 = pget(g, o.pointer, o.sig, params);
  const post = g.and([g1.ok, close(g, o.sig, g1.v, o.pass)]);
  const br2 = g.node("flow/branch", { values: { condition: post } });
  g.link(set, "out", br2);
  const undo = pset(g, o.pointer, o.sig, g.konst(o.sig, o.rest), params);
  g.link(br2, "false", undo);
  c.setTails([{ node: br, socket: "false" }, { node: set, socket: "err" }, { node: br2, socket: "true" }, { node: undo, socket: "out" }, { node: undo, socket: "err" }]);
  return { pass: g.and([preV, post]), rows: [preV, post] };
}

/**
 * Write-and-verify of a property whose write has NO visible effect of its own (selectable / hoverable, ...): write `val`, read back, restore
 * `rest`. Returns the pass expression.
 */
export function roundTrip(c: SubCtx, o: { pointer: string; sig: Sig; rest: V; val: V; params?: Record<string, Src>; pre?: Src[] }): { pass: Src; rows: Src[] } {
  const g = c.g;
  const params = o.params ?? {};
  const g0 = pget(g, o.pointer, o.sig, params);
  const preV = capture(c, `TestResult_Pre_${c.id}`, g.and([g0.ok, close(g, o.sig, g0.v, o.rest), ...(o.pre ?? [])]));
  const set = pset(g, o.pointer, o.sig, g.konst(o.sig, o.val), params);
  c.step(set);
  const g1 = pget(g, o.pointer, o.sig, params);
  const postV = capture(c, `TestResult_Post_${c.id}`, g.and([g1.ok, close(g, o.sig, g1.v, o.val)]));
  const restore = pset(g, o.pointer, o.sig, g.konst(o.sig, o.rest), params);
  c.step(restore);
  c.setTails([...c.tails, { node: set, socket: "err" }, { node: restore, socket: "err" }]);
  return { pass: g.and([preV, postV]), rows: [preV, postV] };
}

/** Read-only pointer: set MUST activate `err` (and not `out`), the property keeps its value. Returns the rows (err fired, out did not). */
export function mustErr(c: SubCtx, o: { pointer: string; sig: Sig; value: Src; params?: Record<string, Src> }): Src[] {
  const g = c.g;
  const errV = g.variable("bool", false, `TestResult_Err_${c.id}`);
  const outV = g.variable("bool", false, `TestResult_Out_${c.id}`);
  const set = pset(g, o.pointer, o.sig, o.value, o.params ?? {});
  c.step(set, "in", null);
  const mErr = g.node("variable/set", { config: { variables: [errV] }, values: { [String(errV)]: g.b(true) } });
  const mOut = g.node("variable/set", { config: { variables: [outV] }, values: { [String(outV)]: g.b(true) } });
  g.link(set, "err", mErr);
  g.link(set, "out", mOut);
  c.setTails([{ node: mErr, socket: "out" }, { node: mOut, socket: "out" }]);
  return [g.get(errV), g.not(g.get(outV))];
}

/** Stage helper: a carrier node (never visible: behind the backplate) with the given json. */
export function carrier(st: StageApi, json: Record<string, unknown>, z = -0.2): number {
  return st.addNode({ name: `in.${st.index}`, translation: [st.center[0], st.center[1], z], ...json });
}

export type Cells = CellDef[];

/**
 * A read-only pointer cell body: the pre-checks `pre` (values read with pointer/get BEFORE the write attempt) are captured, then a pointer/set of
 * `value` must activate `err` only (l.4129-4131), then the property is read again and must still equal `want` (null: skipped). Returns the rows.
 */
export function roFlow(c: SubCtx, o: { pointer: string; sig: Sig; value: Src; pre: Src[]; want?: V | Src; params?: Record<string, Src> }): Src[] {
  const g = c.g;
  const preV = capture(c, `TestResult_Pre_${c.id}`, g.and(o.pre));
  const errs = mustErr(c, { pointer: o.pointer, sig: o.sig, value: o.value, params: o.params });
  const rows = [preV, ...errs];
  if (o.want !== undefined) {
    const after = pget(g, o.pointer, o.sig, o.params ?? {});
    rows.push(g.and([after.ok, close(g, o.sig, after.v, o.want)]));
  }
  return rows;
}
