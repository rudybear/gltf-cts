/**
 * Graph-rewrite mutants: each rewrites the asset's behaviour graph the way a buggy implementation would evaluate it. The render harness
 * renders the rewritten asset in every engine, and tests/interactivity.test.ts runs it through the reference interpreter; at least one
 * cell must stay red. (An engine bug cannot be injected, but an equivalent graph can be built: e.g. a floor-dividing int division is
 * the original node followed by a correction built from core nodes.)
 */
import type { Mutant, Params } from "../types";
import type { CellDef } from "./asset";
import { GraphBuilder, type Src } from "./graph";
import { tableMutants } from "./mutantsTable";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const graphOf = (json: J): J => json.extensions.KHR_interactivity.graphs[0];

/** Builder passed to `visit`: add nodes in the NEW index space, `ref` an old node's output, `keep` copies the node. */
export interface Editor {
  add(node: J): number;
  /** Source object for an old node's output socket, in the new index space. */
  ref(old: number, socket?: string): J;
  /** Add a node of operation `op` (declaration created on demand). */
  op(op: string, values: Record<string, J>, configuration?: J): number;
  /** Source object of a node added with `op` / `add`. */
  out(idx: number, socket?: string): J;
  /** Constant source. */
  lit(sig: string, v: number | boolean | number[]): J;
  type(sig: string): number;
  decl(op: string): number;
  opOf(node: J): string;
  keep(node: J): number;
  /** From now on every reference to output `socket` of the OLD node `old` reads `src` (a source object in the new index space) instead. */
  redirect(old: number, socket: string, src: J): void;
}

/** Rebuild the graph's node list: `visit(node, oldIndex, editor)` returns the new index that replaces the old node (default: keep it). */
export function editGraph(g: J, visit: (n: J, i: number, e: Editor) => number | undefined): void {
  const old: J[] = g.nodes;
  const out: J[] = [];
  const map: number[] = [];
  const declIdx = (op: string): number => {
    let i = (g.declarations ??= []).findIndex((d: J) => d.op === op);
    if (i < 0) i = g.declarations.push({ op }) - 1;
    return i;
  };
  const typeIdx = (sig: string): number => {
    let i = (g.types ??= []).findIndex((t: J) => t.signature === sig);
    if (i < 0) i = g.types.push({ signature: sig }) - 1;
    return i;
  };
  const redirects = new Map<string, J>();
  const remapValues = (vals: J | undefined): J | undefined => {
    if (!vals) return vals;
    const r: J = {};
    for (const [k, v] of Object.entries<J>(vals)) {
      const red = v.node !== undefined && v._new !== true ? redirects.get(`${v.node}:${v.socket ?? "value"}`) : undefined;
      r[k] = red ?? (v.node !== undefined && v._new !== true ? { ...v, node: map[v.node] } : v);
    }
    return r;
  };
  const e: Editor = {
    add: (n) => out.push(n) - 1,
    ref: (o, socket = "value") => redirects.get(`${o}:${socket}`) ?? { node: map[o], socket, _new: true },
    redirect: (o, socket, src) => void redirects.set(`${o}:${socket}`, src),
    out: (i, socket = "value") => ({ node: i, socket, _new: true }),
    op: (op, values, configuration) => out.push({ declaration: declIdx(op), values, ...(configuration ? { configuration } : {}) }) - 1,
    lit: (sig, v) => ({ type: typeIdx(sig), value: Array.isArray(v) ? v : [v] }),
    type: typeIdx,
    decl: declIdx,
    opOf: (n) => g.declarations[n.declaration].op,
    keep: (n) => out.push({ ...n, ...(n.values ? { values: remapValues(n.values) } : {}) }) - 1
  };
  old.forEach((n, i) => {
    const r = visit(n, i, e);
    map[i] = r ?? e.keep(n);
  });
  // flows of kept nodes point at old indices: remap; strip the helper marker from inserted references
  const fixed = out.map((n) => {
    const c: J = { ...n };
    if (c.values) c.values = Object.fromEntries(Object.entries<J>(c.values).map(([k, v]) => [k, v._new ? { node: v.node, socket: v.socket } : v]));
    if (c.flows) c.flows = Object.fromEntries(Object.entries<J>(c.flows).map(([k, f]) => [k, { node: f._new ? f.node : map[f.node], ...(f.socket !== undefined ? { socket: f.socket } : {}) }]));
    return c;
  });
  g.nodes = fixed;
}

/**
 * Run a copy of the flag-setting node `flag` (old index; no flows, literal inputs) right after the node(s) picked by `pick`: a `flow/sequence`
 * activates the node first and the copy second. It models an engine that additionally activates some flow (a `done` of a replaced / stopped
 * animation or interpolation, an `out` of an unsupported operation) at that point.
 */
export function alsoRunAfter(g: J, flag: number, pick: (n: J, op: string, i: number) => boolean): void {
  const proto: J = JSON.parse(JSON.stringify(g.nodes[flag]));
  delete proto.flows;
  editGraph(g, (n, i, e) => {
    if (!pick(n, e.opOf(n), i)) return undefined;
    const seq: J = { declaration: e.decl("flow/sequence") };
    const s = e.add(seq);
    const kept = e.keep(n);
    const copy = e.add(proto);
    seq.flows = { "00": { node: kept, socket: "in", _new: true }, "01": { node: copy, socket: "in", _new: true } };
    return s;
  });
}

/** A scalar float operand: an inline float literal, or a node output (whose type is not recorded; the modules only mix it with float cells). */
const floatScalar = (g: J, v: J): boolean => {
  const t = sigOfSrc(g, v);
  if (t !== undefined) return t === "float";
  // a node output: only the combine nodes build vectors / matrices out of constants; everything else a cell feeds in is a scalar
  const prod = v?.node !== undefined ? g.nodes[v.node] : undefined;
  return !prod || !String(g.declarations[prod.declaration].op).startsWith("math/combine");
};
/** Operand that is certainly a scalar float: a float literal, or the output of a float constant node / component extraction. */
const floatyOperand = (g: J, v: J): boolean => {
  const t = sigOfSrc(g, v);
  if (t !== undefined) return t === "float";
  const prod = v?.node !== undefined ? g.nodes[v.node] : undefined;
  return !!prod && ["math/NaN", "math/Inf", "math/neg"].includes(g.declarations[prod.declaration].op) || (!!prod && /^math\/extract/.test(g.declarations[prod.declaration].op));
};
const sigOfSrc = (g: J, v: J): string | undefined => (v?.type !== undefined ? g.types[v.type].signature : undefined);

// ---- the mutants -----------------------------------------------------------------------------
const SWAPPABLE = new Set(["math/sub", "math/div", "math/rem", "math/atan2", "math/pow", "math/lt", "math/le", "math/gt", "math/ge", "math/asr", "math/lsl", "math/matMul", "math/quatMul", "math/cross"]);

interface MutDef {
  id: string;
  description: string;
  /** Coverage node ids (without the KHR_interactivity/node: prefix) that must be in the set for the mutant to apply. */
  needs: string[];
  /** Behaviour slugs (ext-behaviours-interactivity.ts) the rewrite isolates; a cell that carries the behaviour must flip. */
  behaviours?: string[];
  rewrite(g: J): void;
}

const swapOperands = (g: J): void => {
  for (const n of g.nodes as J[]) {
    const op = g.declarations[n.declaration].op;
    if (!SWAPPABLE.has(op) || !n.values) continue;
    [n.values.a, n.values.b] = [n.values.b, n.values.a];
  }
};

const MUTS: MutDef[] = [
  { id: "wrong-operand-order", description: "Binary operations evaluate with a and b swapped (sub, div, rem, atan2, pow, comparisons, shifts, matMul, quatMul, cross)", needs: ["math/sub", "math/div", "math/lt", "math/atan2", "math/pow", "math/matMul", "math/quatMul", "math/asr"], rewrite: swapOperands },
  { id: "select-swapped", description: "math/select returns the negative option when the condition is true", needs: ["math/select"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "math/select") [n.values.a, n.values.b] = [n.values.b, n.values.a]; } },
  {
    id: "int-div-floors", behaviours: ["int-division-by-zero"], description: "Integer division floors (rounds toward negative infinity) instead of truncating toward zero", needs: ["math/div#int"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/div" || sigOfSrc(g, n.values?.a) !== "int") return undefined;
      const q = e.keep(n);
      const rem = e.op("math/rem", { a: remapSrc(n.values.a, e), b: remapSrc(n.values.b, e) });
      const rneg = e.op("math/lt", { a: e.out(rem), b: e.lit("int", 0) });
      const bneg = e.op("math/lt", { a: remapSrc(n.values.b, e), b: e.lit("int", 0) });
      const diff = e.op("math/xor", { a: e.out(rneg), b: e.out(bneg) });
      const nz = e.op("math/eq", { a: e.out(rem), b: e.lit("int", 0) });
      const nnz = e.op("math/not", { a: e.out(nz) });
      const adj = e.op("math/and", { a: e.out(diff), b: e.out(nnz) });
      const minus = e.op("math/sub", { a: e.out(q), b: e.lit("int", 1) });
      return e.op("math/select", { condition: e.out(adj), a: e.out(minus), b: e.out(q) });
    })
  },
  {
    id: "float-to-int-saturates", behaviours: ["float-to-int-wrap"], description: "type/floatToInt saturates to the int32 range instead of wrapping modulo 2^32", needs: ["type/floatToInt"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "type/floatToInt") return undefined;
      const a = remapSrc(n.values.a, e);
      const clamped = e.op("math/clamp", { a, b: e.lit("float", -2147483648), c: e.lit("float", 2147483647) });
      return e.add({ declaration: e.decl("type/floatToInt"), values: { a: e.out(clamped) } });
    })
  },
  {
    id: "min-max-ignore-nan", behaviours: ["nan-inf-propagation"], description: "math/min and math/max return the other operand when one is NaN", needs: ["math/min#float", "math/max#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      const op = e.opOf(n);
      if ((op !== "math/min" && op !== "math/max") || !floatScalar(g, n.values?.a)) return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e);
      const real = e.keep({ ...n, values: { a: n.values.a, b: n.values.b } });
      const an = e.op("math/isNaN", { a });
      const bn = e.op("math/isNaN", { a: b });
      const inner = e.op("math/select", { condition: e.out(bn), a, b: e.out(real) });
      return e.op("math/select", { condition: e.out(an), a: b, b: e.out(inner) });
    })
  },
  {
    id: "clamp-assumes-ordered-bounds", description: "math/clamp is max(b, min(c, a)): wrong when b > c (reference interpreter's formula)", needs: ["math/clamp"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/clamp") return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e), c = remapSrc(n.values.c, e);
      const lo = e.op("math/min", { a: c, b: a });
      return e.op("math/max", { a: b, b: e.out(lo) });
    })
  },
  {
    id: "mix-offset-form", description: "math/mix is a + (b - a) * c instead of (1 - c) * a + c * b", needs: ["math/mix#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/mix" || !floatScalar(g, n.values?.a)) return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e), c = remapSrc(n.values.c, e);
      const d = e.op("math/sub", { a: b, b: a });
      const m = e.op("math/mul", { a: e.out(d), b: c });
      return e.op("math/add", { a, b: e.out(m) });
    })
  },
  {
    id: "round-half-up", behaviours: ["round-half-away"], description: "math/round rounds half-way cases up (Math.round) instead of away from zero, and loses the -0", needs: ["math/round#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/round" || !floatScalar(g, n.values?.a)) return undefined;
      const s = e.op("math/add", { a: remapSrc(n.values.a, e), b: e.lit("float", 0.5) });
      return e.op("math/floor", { a: e.out(s) });
    })
  },
  {
    id: "neg-zero-lost", description: "math/neg computes 0 - a, so neg(+0) is +0", needs: ["math/neg#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => (e.opOf(n) === "math/neg" && floatScalar(g, n.values?.a) ? e.op("math/sub", { a: e.lit("float", 0), b: remapSrc(n.values.a, e) }) : undefined))
  },
  {
    id: "rem-floored", description: "math/rem takes the sign of the divisor (floored modulo) instead of the dividend", needs: ["math/rem#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/rem" || !floatScalar(g, n.values?.a)) return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e);
      const dv = e.op("math/div", { a, b });
      const q = e.op("math/floor", { a: e.out(dv) });
      const m = e.op("math/mul", { a: b, b: e.out(q) });
      return e.op("math/sub", { a, b: e.out(m) });
    })
  },
  {
    id: "shift-count-unmasked", behaviours: ["int-shift-masking"], description: "Shifts by 32 or more produce 0 (or the sign) instead of using only the low 5 bits of the count", needs: ["math/lsl", "math/asr"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      const op = e.opOf(n);
      if (op !== "math/lsl" && op !== "math/asr") return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e);
      const real = e.keep(n);
      const big = e.op("math/ge", { a: b, b: e.lit("int", 32) });
      let fill: J = e.lit("int", 0);
      if (op === "math/asr") {
        const neg = e.op("math/lt", { a, b: e.lit("int", 0) });
        fill = e.out(e.op("math/select", { condition: e.out(neg), a: e.lit("int", -1), b: e.lit("int", 0) }));
      }
      return e.op("math/select", { condition: e.out(big), a: fill, b: e.out(real) });
    })
  },
  {
    id: "float-compare-nan-true", behaviours: ["nan-inf-propagation"], description: "float comparisons with NaN return true (not (a < b) and not (a > b))", needs: ["math/eq#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      if (e.opOf(n) !== "math/eq" || !floatyOperand(g, n.values?.a) || !floatyOperand(g, n.values?.b)) return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e);
      const lt = e.op("math/lt", { a, b });
      const gt = e.op("math/gt", { a, b });
      const or = e.op("math/or", { a: e.out(lt), b: e.out(gt) });
      return e.op("math/not", { a: e.out(or) });
    })
  },
  {
    id: "min-max-signed-zero-unordered", behaviours: ["negative-zero-ordering"], description: "math/min and math/max treat -0 and +0 as equal and return the first operand", needs: ["math/min#float", "math/max#float"],
    rewrite: (g) => editGraph(g, (n, _i, e) => {
      const op = e.opOf(n);
      if ((op !== "math/min" && op !== "math/max") || !floatScalar(g, n.values?.a)) return undefined;
      const a = remapSrc(n.values.a, e), b = remapSrc(n.values.b, e);
      const real = e.keep(n);
      const same = e.op("math/eq", { a, b });
      return e.op("math/select", { condition: e.out(same), a, b: e.out(real) });
    })
  },
  {
    id: "random-reevaluated-per-read", behaviours: ["random-stable-between-flows", "output-values-retained"], description: "math/random computes a new value on every read instead of retaining it until a flow node runs (each consumer gets its own draw)", needs: ["math/random"],
    rewrite: (g) => {
      const rnd = new Set<number>((g.nodes as J[]).map((n, i) => (g.declarations[n.declaration].op === "math/random" ? i : -1)).filter((i) => i >= 0));
      editGraph(g, (n, _i, e) => {
        const refs = Object.entries<J>(n.values ?? {}).filter(([, v]) => v.node !== undefined && rnd.has(v.node));
        if (!refs.length) return undefined;
        const over: Record<string, J> = {};
        for (const [k] of refs) over[k] = e.out(e.add({ declaration: e.decl("math/random") }));
        return e.keep({ ...n, values: { ...n.values, ...over } });
      });
    }
  },
  { id: "matmul-per-element", behaviours: ["matrix-mul-vs-matmul"], description: "math/matMul multiplies per element (math/mul) instead of the matrix product", needs: ["math/matMul"], rewrite: (g) => { const d = ensureDecl(g, "math/mul"); for (const n of g.nodes) if (g.declarations[n.declaration].op === "math/matMul") n.declaration = d; } },
  { id: "transform-row-vector", description: "math/transform uses the transposed matrix (row-vector convention)", needs: ["math/transform"], rewrite: (g) => editGraph(g, (n, _i, e) => (e.opOf(n) === "math/transform" ? e.add({ declaration: n.declaration, values: { a: remapSrc(n.values.a, e), b: e.out(e.op("math/transpose", { a: remapSrc(n.values.b, e) })) } }) : undefined)) }
];

function ensureDecl(g: J, op: string): number {
  let i = g.declarations.findIndex((d: J) => d.op === op);
  if (i < 0) i = g.declarations.push({ op }) - 1;
  return i;
}
/** A value source of an OLD node, expressed in the new index space (inline literals are copied). */
export function remapSrc(v: J, e: Editor): J {
  return v.node !== undefined ? e.ref(v.node, v.socket ?? "value") : v;
}
void GraphBuilder;
export type { Src };

/** The math mutants as framework mutants; `cells(p)` lists the asset's cells so a mutant only applies where its operations occur. */
export function graphMutants(cells: (p: Params) => CellDef[], ids?: string[]): Mutant[] {
  return [...baseGraphMutants(cells, ids), ...tableMutants(cells, false)];
}
function baseGraphMutants(cells: (p: Params) => CellDef[], ids?: string[]): Mutant[] {
  return MUTS.filter((m) => !ids || ids.includes(m.id)).map((m) => ({
    id: m.id,
    description: m.description,
    covers: [...m.needs.map((x) => `KHR_interactivity/node:${x}`), ...(m.behaviours ?? []).map((x) => `KHR_interactivity/behaviour.${x}`)],
    mutate: (p: Params) => ({ ...p, mutant: m.id }),
    appliesTo: (p: Params) => m.needs.some((need) => cells(p).some((c) => c.covers.includes(`KHR_interactivity/node:${need}`))),
    rewrite: (json: J) => m.rewrite(graphOf(json))
  }));
}

// ---- mutants of the compiled (scenario) graphs ----------------------------------------------------------
const opsOf = (g: J) => (g.nodes as J[]).map((n) => g.declarations[n.declaration].op as string);
interface SMut { id: string; description: string; covers: string[]; needs: string[]; behaviours?: string[]; rewrite(g: J): void; rewriteJson?(json: J): void }
const SCENARIO_MUTS: SMut[] = [
  { id: "wrong-operand-order", description: "math/sub evaluates b - a", covers: ["math/sub"], needs: ["math/sub"], rewrite: swapOperands },
  { id: "pointer-writes-wrong-property", description: "pointer/set of /nodes/{}/translation is applied to /scale instead (wrong Object Model mapping)", covers: ["pointer/set"], needs: ["pointer/set"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "pointer/set") { const p = n.configuration?.pointer?.value?.[0] as string | undefined; if (p?.endsWith("/translation")) n.configuration.pointer.value[0] = p.replace(/\/translation$/, "/scale"); } } },
  { id: "pointer-get-wrong-property", description: "pointer/get of /nodes/{}/scale reads /translation instead", covers: ["pointer/get"], needs: ["pointer/get"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "pointer/get") { const p = n.configuration?.pointer?.value?.[0] as string | undefined; if (p?.endsWith("/scale")) n.configuration.pointer.value[0] = p.replace(/\/scale$/, "/translation"); } } },
  { id: "not-is-identity", description: "math/not (bool) returns its input", covers: ["math/not"], needs: ["math/not"], rewrite: (g) => editGraph(g, (n, _i, e) => (e.opOf(n) === "math/not" ? e.op("math/and", { a: remapSrc(n.values.a, e), b: remapSrc(n.values.a, e) }) : undefined)) },
  { id: "branch-flows-swapped", description: "flow/branch activates the false flow when the condition is true and vice versa", covers: ["flow/branch"], needs: ["flow/branch"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/branch" && n.flows) { const { true: t, false: f } = n.flows; delete n.flows.true; delete n.flows.false; if (f) n.flows.true = f; if (t) n.flows.false = t; } } },
  { id: "switch-selects-default", behaviours: ["flow-switch-cases"], description: "flow/switch always activates the default flow", covers: ["flow/switch"], needs: ["flow/switch"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/switch" && n.flows) { const d = n.flows.default; const first = Object.keys(n.flows).find((k) => k !== "default"); if (first && d) { const keep = n.flows[first]; n.flows[first] = d; n.flows.default = keep; } } } },
  { id: "while-off-by-one", behaviours: ["flow-loops-self-activate"], description: "flow/while runs while a <= b instead of a < b", covers: ["flow/while"], needs: ["flow/while"], rewrite: (g) => { const le = ensureDecl(g, "math/le"); for (const n of g.nodes) if (g.declarations[n.declaration].op === "math/lt" && opsOf(g).includes("flow/while")) n.declaration = le; } },
  { id: "doN-extra-run", behaviours: ["flow-donce-reset"], description: "flow/doN runs N + 1 times", covers: ["flow/doN"], needs: ["flow/doN"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/doN" && n.values?.n?.value) n.values.n.value[0] += 1; } },
  { id: "sequence-reversed", behaviours: ["flow-sequence-order"], description: "flow/sequence activates its outputs in descending id order", covers: ["flow/sequence"], needs: ["flow/sequence"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/sequence" && n.flows) { const keys = Object.keys(n.flows).sort(); const vals = keys.map((k) => n.flows[k]).reverse(); keys.forEach((k, i) => (n.flows[k] = vals[i])); } } },
  { id: "for-off-by-one", behaviours: ["flow-loops-self-activate", "flow-for-index-semantics"], description: "flow/for stops one iteration early (end index - 1)", covers: ["flow/for"], needs: ["flow/for"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/for" && n.values?.endIndex?.value) n.values.endIndex.value[0] -= 1; } },
  { id: "multiGate-no-loop", behaviours: ["flow-multigate-modes"], description: "flow/multiGate ignores isLoop", covers: ["flow/multiGate", "flow/multiGate.config:isLoop"], needs: ["flow/multiGate"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/multiGate" && n.configuration?.isLoop) n.configuration.isLoop.value[0] = false; } },
  { id: "multiGate-random-ignored", behaviours: ["flow-multigate-modes"], description: "flow/multiGate ignores isRandom (always sequential 0, 1, 2)", covers: ["flow/multiGate", "flow/multiGate.config:isRandom"], needs: ["flow/multiGate"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/multiGate" && n.configuration?.isRandom) n.configuration.isRandom.value[0] = false; } },
  { id: "multiGate-random-repeats", behaviours: ["flow-multigate-modes"], description: "flow/multiGate in random mode picks an output that was already used (output 1 activates the flow of output 0: with replacement)", covers: ["flow/multiGate", "flow/multiGate.config:isRandom"], needs: ["flow/multiGate"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/multiGate" && n.configuration?.isRandom?.value?.[0] === true && n.flows?.["0"] && n.flows["1"]) n.flows["1"] = n.flows["0"]; } },
  { id: "debug-log-invalid-config-aborts", behaviours: ["config-defaults-fallback"], description: "debug/log with an invalid severity or message configuration does not continue the flow (an engine that treats the invalid configuration as an error instead of using the default)", covers: ["debug/log", "debug/log.config:severity", "debug/log.config:message"], needs: ["cell:debug/log#invalid-config"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "debug/log" && n.extras?.cts === "debug/log#invalid-config" && n.flows) { delete n.flows.out; if (!Object.keys(n.flows).length) delete n.flows; } } },
  { id: "waitAll-one-input-short", behaviours: ["flow-waitall-limits"], description: "flow/waitAll completes after one input fewer", covers: ["flow/waitAll", "flow/waitAll.config:inputFlows"], needs: ["flow/waitAll"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/waitAll" && n.configuration?.inputFlows) n.configuration.inputFlows.value[0] -= 1; } },
  { id: "throttle-never-throttles", behaviours: ["flow-throttle-time"], description: "flow/throttle lets every activation through (duration treated as 0)", covers: ["flow/throttle"], needs: ["flow/throttle"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/throttle" && n.values?.duration?.value && n.values.duration.value[0] > 0) n.values.duration.value[0] = 0; } },
  { id: "delay-ten-times-too-long", behaviours: ["flow-delay-schedule"], description: "flow/setDelay waits ten times the duration", covers: ["flow/setDelay"], needs: ["flow/setDelay"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "flow/setDelay" && n.values?.duration?.value && n.values.duration.value[0] === 0.2) n.values.duration.value[0] = 2; } },
  { id: "cancelDelay-ignored", behaviours: ["flow-delay-cancel"], description: "flow/cancelDelay does nothing (null delay reference)", covers: ["flow/cancelDelay"], needs: ["flow/cancelDelay"], rewrite: (g) => editGraph(g, (n, _i, e) => (e.opOf(n) === "flow/cancelDelay" ? e.add({ ...n, values: { delay: { type: e.type("ref") } } }) : undefined)) },
  { id: "onStart-order-reversed", behaviours: ["event-activation-order-json"], description: "event/onStart nodes run in reverse JSON order (emulated on the two order-logging handlers: they append their digits 2 then 1)", covers: ["event/onStart"], needs: ["cell:event/onStart#order"], rewrite: (g) => { const sets = (g.nodes as J[]).filter((n) => g.declarations[n.declaration].op === "event/onStart" && n.flows?.out).map((n) => g.nodes[n.flows.out.node]).filter((t: J) => g.declarations[t.declaration].op === "variable/set"); if (sets.length >= 2) { const adds = sets.slice(-2).map((t: J) => g.nodes[Object.values<J>(t.values)[0].node]); [adds[0].values.b, adds[1].values.b] = [adds[1].values.b, adds[0].values.b]; } } },
  { id: "doN-reset-ignored", behaviours: ["flow-donce-reset"], description: "flow/doN ignores its reset flow", covers: ["flow/doN"], needs: ["cell:flow/doN"], rewrite: (g) => { for (const n of g.nodes as J[]) if (g.declarations[n.declaration].op === "flow/sequence" && n.flows) for (const [k, f] of Object.entries<J>(n.flows)) if (f.socket === "reset") delete n.flows[k]; } },
  {
    id: "sequence-numeric-order", behaviours: ["socket-order-utf16"], description: "flow/sequence orders numeric socket ids by value (1, 2, 9, 10) instead of by UTF-16 code units (1, 10, 2, 9)", covers: ["flow/sequence"], needs: ["cell:flow/sequence#order"],
    rewrite: (g) => {
      for (const n of g.nodes as J[]) {
        if (g.declarations[n.declaration].op !== "flow/sequence" || !n.flows) continue;
        const numeric = Object.keys(n.flows).filter((k) => /^\d+$/.test(k) && k.length <= 2 && !/^0\d$/.test(k));
        if (numeric.length < 3) continue;
        const sorted = [...numeric].sort((a, b) => Number(a) - Number(b));
        const flows: J = {};
        sorted.forEach((k, r) => (flows[String(r).padStart(2, "0")] = n.flows[k]));
        for (const [k, f] of Object.entries<J>(n.flows)) if (!numeric.includes(k)) flows[k] = f;
        n.flows = flows;
      }
    }
  },
  {
    id: "variable-defaults-zero", behaviours: ["type-default-values"], description: "variables without an initial value start at zero instead of the type default (NaN for floats and vectors)", covers: ["variable/get"], needs: ["cell:variable/get+set"],
    rewrite: (g) => { const len: Record<string, number> = { float: 1, float2: 2, float3: 3, float4: 4 }; for (const v of g.variables ?? []) if (v.value === undefined && len[g.types[v.type].signature]) v.value = Array(len[g.types[v.type].signature]).fill(0); }
  },
  {
    id: "onstart-before-resources-ready", behaviours: ["onstart-after-load"], description: "event/onStart runs before the asset's initial KHR_node_visibility state is applied: a hidden node still reads visible = true", covers: ["event/onStart"], needs: ["math/not"],
    rewrite: () => undefined,
    rewriteJson: (json) => { for (const n of json.nodes as J[]) if (String(n.name ?? "").startsWith("in.") && n.extensions?.KHR_node_visibility) n.extensions.KHR_node_visibility.visible = true; }
  },
  {
    id: "pointer-get-outside-scene-invalid", behaviours: ["pointer-scene-independent"], description: "pointer/get of a node that is not in the current scene is invalid (the engine only knows the scene's nodes)", covers: ["pointer/get"], needs: ["math/add#float3"],
    rewrite: () => undefined,
    rewriteJson: (json) => {
      const inScene = new Set<number>();
      const visit = (i: number): void => { inScene.add(i); for (const c of json.nodes[i].children ?? []) visit(c); };
      for (const r of json.scenes[json.scene ?? 0].nodes) visit(r);
      const g = graphOf(json);
      for (const n of g.nodes as J[]) {
        if (g.declarations[n.declaration].op !== "pointer/get") continue;
        const m = /^\/nodes\/(\d+)\//.exec(n.configuration?.pointer?.value?.[0] ?? "");
        if (m && !inScene.has(Number(m[1]))) n.configuration.pointer.value[0] = "/myProperty";
      }
    }
  },
  { id: "variable-initial-values-ignored", behaviours: ["variable-initial-value"], description: "Variable initial values are ignored (type defaults are used)", covers: ["variable/get"], needs: ["cell:variable/get+set"], rewrite: (g) => { for (const v of g.variables ?? []) delete v.value; } },
  { id: "event-payload-lost", behaviours: ["custom-event-send-receive"], description: "event/send delivers type-default payload values", covers: ["event/send"], needs: ["event/send"], rewrite: (g) => { for (const n of g.nodes) if (g.declarations[n.declaration].op === "event/send" && n.values) for (const k of Object.keys(n.values)) n.values[k] = { type: n.values[k].type }; } },
];
/** Mutants for a scenario module; `ids` are the cell ids' covers of the module. */
export function scenarioMutants(covers: string[], cellIds: string[] = [], cells?: (p: Params) => CellDef[]): Mutant[] {
  return [...baseScenarioMutants(covers, cellIds), ...(cells ? tableMutants(cells, true) : [])];
}
function baseScenarioMutants(covers: string[], cellIds: string[]): Mutant[] {
  return SCENARIO_MUTS.filter((m) => m.needs.some((x) => (x.startsWith("cell:") ? cellIds.includes(x.slice(5)) : covers.includes(`KHR_interactivity/node:${x}`)))).map((m) => ({
    id: m.id, description: m.description, covers: [...m.covers.map((x) => `KHR_interactivity/node:${x}`), ...(m.behaviours ?? []).map((x) => `KHR_interactivity/behaviour.${x}`)],
    mutate: (p: Params) => ({ ...p, mutant: m.id }), rewrite: (json: J) => { if (m.rewriteJson) m.rewriteJson(json); else m.rewrite(graphOf(json)); }
  }));
}

/** Mutants of interactivity.defaults: an engine that does not apply the default socket ids of the JSON syntax (spec l.5309, l.5398). */
export function defaultSocketMutants(): Mutant[] {
  const mk = (id: string, description: string, behaviour: string, rewrite: (g: J) => void): Mutant => ({
    id, description, covers: [`KHR_interactivity/behaviour.${behaviour}`], mutate: (p: Params) => ({ ...p, mutant: id }), rewrite: (json: J) => rewrite(graphOf(json))
  });
  return [
    mk("default-output-socket-not-applied", "a value reference without `socket` does not read the `value` output: the input keeps the type default of the output (what an engine that finds no socket reads)", "default-socket-value", (g) => {
      const typeOf = (v: J): number => {
        const prod = g.nodes[v.node];
        if (g.declarations[prod.declaration].op === "variable/get") return g.variables[prod.configuration.variable.value[0]].type;
        const lit = Object.values<J>(prod.values ?? {}).find((x) => x.type !== undefined);
        return lit ? lit.type : g.types.findIndex((t: J) => t.signature === "float");
      };
      for (const n of g.nodes as J[]) for (const [k, v] of Object.entries<J>(n.values ?? {})) if (v.node !== undefined && v.socket === undefined) n.values[k] = { type: typeOf(v) };
    }),
    mk("default-input-flow-socket-not-applied", "a flow target without `socket` does not activate the `in` input flow (it names an input flow the node does not have)", "flow-default-socket-in", (g) => {
      for (const n of g.nodes as J[]) for (const f of Object.values<J>(n.flows ?? {})) if (f.socket === undefined) f.socket = "nope";
    })
  ];
}
