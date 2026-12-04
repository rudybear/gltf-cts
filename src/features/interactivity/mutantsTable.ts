/**
 * Table-driven graph-rewrite mutants that isolate ONE operation (and overload family) each.
 *
 * The cell machinery tags the node under test of every cell (`extras.cts` = the cell id, see GraphBuilder.tag): a mutant rewrites only
 * tagged nodes, never the check infrastructure (extract / sub / abs / le ... that compare the result). The mutants are of three kinds:
 *  - "evaluates as" substitutions (math/sin computed as math/cos, floor as ceil ...): same signature, other formula;
 *  - plausible engine bugs per overload family (first component only on vectors / matrices, quaternion conjugate as negation, transposed
 *    matrix convention, swapped operands, degrees for radians, double rounding of constants ...);
 *  - state / flow / event bugs on the flow module (variable read of the wrong variable, set writes only the first variable, interpolation
 *    without duration, onTick without first-tick NaN, event payload dropped, event delivered to the wrong event id ...).
 * Each mutant declares `covers` = the catalogue ids of the cells it targets (node, overload, config), and tests/interactivity.test.ts
 * requires a cell of EVERY claimed id to flip red in the reference interpreter (so a claim cannot be wider than what the rewrite shows).
 */
import type { Mutant, Params } from "../types";
import type { CellDef } from "./asset";
import { SIG_LEN, type Sig } from "./graph";
import { editGraph, graphOf, remapSrc, type Editor } from "./mutants";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const P = "KHR_interactivity/node:";

interface Ctx {
  n: J;
  /** Index of the node in the OLD graph (for `Editor.redirect`). */
  i: number;
  e: Editor;
  g: J;
  /** Signature of the overload under test (`float3` of `math/add#float3`). */
  sig: Sig;
  cell: string;
  /** Source of input `name` in the new index space. */
  src(name: string): J;
  /** Keep the node, overriding some input value sockets (new-space sources). */
  keepWith(over: Record<string, J>): number;
  /** Keep the node with another operation (same input sockets). */
  as(op: string): number;
  /** Add a pure value node; returns its default output source. */
  v(op: string, values: Record<string, J>): J;
  lit(sig: Sig, x: number | boolean): J;
}
interface TagMut {
  id: string;
  description: string;
  /** Operations of the tagged nodes that are rewritten. */
  ops: string[];
  cells?: (cellId: string) => boolean;
  ok?: (sig: Sig, cellId: string) => boolean;
  /** Further coverage ids claimed (configuration items, `op#sig` of cells that do not name the overload in their id ...). */
  extra?: string[];
  /** Behaviour ids (ext-behaviours-interactivity.ts) claimed as well. */
  behaviours?: string[];
  rewrite(c: Ctx): number | undefined;
}

const sigOf = (cellId: string): Sig => (cellId.split("#")[1] ?? "").split(".")[0] as Sig;
const isFloat = (s: string): boolean => /^float/.test(s);
const isVec = (s: string): boolean => /^float[234]/.test(s);
const lit = (e: Editor, sig: Sig, x: number | boolean): J => (sig === "bool" ? e.lit("bool", Boolean(x)) : e.lit(sig, Array(SIG_LEN[sig]).fill(x)));
const extractOp = (sig: Sig): string => `math/extract${sig.replace("float", "")}`;
const combineOp = (sig: Sig): string => `math/combine${sig.replace("float", "")}`;
const LETTERS = "abcdefghijklmnop";

function ctxOf(n: J, i: number, e: Editor, g: J): Ctx {
  const cell = n.extras.cts as string;
  const sig = sigOf(cell);
  const c: Ctx = {
    n, i, e, g, sig, cell,
    src: (name) => (n.values?.[name] ? remapSrc(n.values[name], e) : e.lit(sig, 0)),
    keepWith: (over) => e.keep({ ...n, values: { ...n.values, ...over } }),
    as: (op) => e.keep({ ...n, declaration: e.decl(op) }),
    v: (op, values) => e.out(e.op(op, values)),
    lit: (s, x) => lit(e, s, x)
  };
  return c;
}

// ---- "evaluates as" substitutions ---------------------------------------------------------------------------
/** [operation, replacement for float-typed overloads, replacement for int, replacement for bool] (same value sockets and types). */
const SUBS: [string, string | null, string | null, string | null][] = [
  ["math/abs", "math/neg", "math/neg", null], ["math/sign", "math/trunc", "math/abs", null], ["math/trunc", "math/floor", null, null], ["math/floor", "math/ceil", null, null],
  ["math/ceil", "math/floor", null, null], ["math/round", "math/trunc", null, null], ["math/fract", "math/saturate", null, null], ["math/neg", "math/abs", "math/abs", null],
  ["math/add", "math/sub", "math/sub", null], ["math/sub", "math/add", "math/add", null], ["math/mul", "math/add", "math/add", null], ["math/div", "math/mul", "math/mul", null],
  ["math/rem", "math/div", "math/div", null], ["math/min", "math/max", "math/max", null], ["math/max", "math/min", "math/min", null],
  ["math/sin", "math/cos", null, null], ["math/cos", "math/sin", null, null], ["math/tan", "math/sin", null, null], ["math/asin", "math/acos", null, null], ["math/acos", "math/asin", null, null],
  ["math/atan", "math/asin", null, null], ["math/sinh", "math/cosh", null, null], ["math/cosh", "math/sinh", null, null], ["math/tanh", "math/sinh", null, null],
  ["math/asinh", "math/atan", null, null], ["math/acosh", "math/acos", null, null], ["math/atanh", "math/atan", null, null], ["math/exp", "math/sinh", null, null],
  ["math/log", "math/log2", null, null], ["math/log2", "math/log10", null, null], ["math/log10", "math/log", null, null], ["math/sqrt", "math/cbrt", null, null], ["math/cbrt", "math/sqrt", null, null],
  ["math/rad", "math/deg", null, null], ["math/deg", "math/rad", null, null],
  ["math/lt", "math/ge", "math/ge", null], ["math/le", "math/gt", "math/gt", null], ["math/gt", "math/le", "math/le", null], ["math/ge", "math/lt", "math/lt", null],
  ["math/isNaN", "math/isInf", null, null], ["math/isInf", "math/isNaN", null, null],
  ["math/and", null, "math/or", "math/or"], ["math/or", null, "math/xor", "math/xor"], ["math/xor", null, "math/and", "math/and"],
  ["math/asr", null, "math/lsl", null], ["math/lsl", null, "math/asr", null], ["math/clz", null, "math/ctz", null], ["math/ctz", null, "math/clz", null], ["math/popcnt", null, "math/clz", null],
  ["math/quatConjugate", "math/neg", null, null], ["math/quatAngleBetween", "math/dot", null, null]
];
const asFor = (row: (typeof SUBS)[number], sig: Sig): string | null => (isFloat(sig) ? row[1] : sig === "int" ? row[2] : sig === "bool" ? row[3] : null);
const shortOp = (op: string): string => op.replace(/^math\//, "").replace(/\//g, "-");

const SUB_MUTS: TagMut[] = SUBS.map((row) => ({
  id: `${shortOp(row[0])}-as-${shortOp(row[1] ?? row[2] ?? row[3]!)}`,
  description: `${row[0]} evaluates as ${[...new Set([row[1], row[2], row[3]].filter(Boolean))].join(" / ")} (same sockets, another formula)`,
  ops: [row[0]],
  ok: (sig: Sig, cell: string) => (cell.startsWith("math/quatSlerp") ? true : asFor(row, sig) !== null),
  rewrite: (c: Ctx) => {
    const op = row[0] === "math/quatConjugate" || row[0] === "math/quatAngleBetween" || row[0] === "math/quatSlerp" ? row[1] : asFor(row, c.sig);
    return op ? c.as(op) : undefined;
  }
}));
// the same-named mutants of an op with several replacement ops (float vs int) get distinct ids from the first replacement; make them unique
const seen = new Set<string>();
for (const m of SUB_MUTS) { while (seen.has(m.id)) m.id += "-"; seen.add(m.id); }

// ---- composites -------------------------------------------------------------------------------------------
/** Operation families (vector / matrix overloads): only the first component goes through the operation, the other components pass the first operand through. */
const FIRST_COMPONENT_OPS = ["math/add", "math/sub", "math/mul", "math/div", "math/min", "math/max", "math/rem", "math/neg", "math/abs", "math/sign", "math/trunc", "math/floor", "math/ceil", "math/round", "math/fract", "math/saturate"];

const MUTS: TagMut[] = [
  ...SUB_MUTS,
  {
    id: "vector-ops-first-component-only", ops: FIRST_COMPONENT_OPS, ok: (sig) => isVec(sig) || /^float\dx\d$/.test(sig),
    description: "Vector and matrix overloads apply the operation to the first component only; the other components pass the first operand through (an engine that handles floatN as float)",
    rewrite: (c) => {
      const { e, n, sig } = c;
      const op = e.opOf(n);
      const ea = e.op(extractOp(sig), { a: c.src("a") });
      const binary = n.values?.b !== undefined;
      const eb = binary ? e.op(extractOp(sig), { a: c.src("b") }) : -1;
      const first = e.op(op, binary ? { a: e.out(ea, "0"), b: e.out(eb, "0") } : { a: e.out(ea, "0") });
      const vals: Record<string, J> = { [LETTERS[0]]: e.out(first) };
      for (let k = 1; k < SIG_LEN[sig]; k++) vals[LETTERS[k]] = e.out(ea, String(k));
      return e.op(combineOp(sig), vals);
    }
  },
  { id: "eq-not-equal", description: "math/eq returns not-equal", ops: ["math/eq"], rewrite: (c) => { const k = c.as("math/eq"); return c.e.op("math/not", { a: c.e.out(k) }); } },
  { id: "eq-first-component-only", description: "math/eq on vectors and matrices compares the first component only", ops: ["math/eq"], ok: (s) => isVec(s) || /^float\dx\d$/.test(s), rewrite: (c) => c.e.op("math/eq", { a: c.e.out(c.e.op(extractOp(c.sig), { a: c.src("a") }), "0"), b: c.e.out(c.e.op(extractOp(c.sig), { a: c.src("b") }), "0") }) },
  { id: "clamp-lower-bound-only", description: "math/clamp applies only the lower bound: max(a, b)", ops: ["math/clamp"], rewrite: (c) => c.e.op("math/max", { a: c.src("a"), b: c.src("b") }) },
  { id: "saturate-lower-bound-only", description: "math/saturate applies only the lower bound: max(a, 0)", ops: ["math/saturate"], rewrite: (c) => c.e.op("math/max", { a: c.src("a"), b: c.lit(c.sig, 0) }) },
  { id: "mix-reversed", description: "math/mix interpolates from b to a", ops: ["math/mix"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  {
    id: "smoothStep-linear", description: "math/smoothStep is the linear ramp saturate((c - a) / (b - a)) (no Hermite polynomial)", ops: ["math/smoothStep"],
    rewrite: (c) => c.e.op("math/saturate", { a: c.v("math/div", { a: c.v("math/sub", { a: c.src("c"), b: c.src("a") }), b: c.v("math/sub", { a: c.src("b"), b: c.src("a") }) }) })
  },
  { id: "slerp-returns-first-operand", description: "math/slerp and math/quatSlerp return a (no interpolation)", ops: ["math/slerp", "math/quatSlerp"], rewrite: (c) => c.e.op("math/mul", { a: c.src("a"), b: c.lit(c.sig, 1) }) },
  {
    id: "smoothStep-assumes-ordered-edges", ok: (sig) => sig === "float", description: "math/smoothStep is the Hermite polynomial of saturate((c - a) / (b - a)): wrong when the edges are reversed (a > b) or equal", ops: ["math/smoothStep"],
    rewrite: (c) => {
      const t = c.v("math/saturate", { a: c.v("math/div", { a: c.v("math/sub", { a: c.src("c"), b: c.src("a") }), b: c.v("math/sub", { a: c.src("b"), b: c.src("a") }) }) });
      const tt = c.v("math/mul", { a: t, b: t });
      return c.e.op("math/mul", { a: tt, b: c.v("math/sub", { a: c.lit(c.sig, 3), b: c.v("math/mul", { a: c.lit(c.sig, 2), b: t }) }) });
    }
  },
  { id: "select-condition-inverted", description: "math/select returns b when the condition is true", ops: ["math/select"], rewrite: (c) => c.keepWith({ condition: c.v("math/not", { a: c.src("condition") }) }) },
  {
    id: "select-returns-type-default", description: "math/select (any type, references included) loses the type of its options and returns the type default (an engine that only carries numbers through select)", ops: ["math/select"],
    rewrite: (c) => { const d = { type: c.e.type(c.sig) }; return c.keepWith({ a: d, b: d }); }
  },
  {
    id: "switch-returns-type-default", description: "math/switch (any type, references included) loses the type of its case sockets and returns the type default", ops: ["math/switch"],
    cells: (id) => !id.endsWith(".empty") && !id.endsWith(".invalid"),
    rewrite: (c) => { const d = { type: c.e.type(c.sig) }; return c.keepWith(Object.fromEntries(Object.keys(c.n.values ?? {}).filter((k) => k !== "selection").map((k) => [k, d]))); }
  },
  {
    id: "switch-sockets-by-array-position", description: "math/switch names its case sockets by the position in the `cases` array (0, 1, 2 ...) instead of by the case value (a selection of 5 reads the socket named for position 2)", ops: ["math/switch"], extra: [`${P}math/switch.config:cases`],
    cells: (id) => !id.endsWith(".empty") && !id.endsWith(".invalid") && id !== "math/switch#bool" /* cases [0, 1]: value = position */,
    rewrite: (c) => {
      const cases: number[] = c.n.configuration?.cases?.value ?? [];
      let pos = c.src("selection");
      for (let i = cases.length - 1; i >= 0; i--) pos = c.v("math/select", { condition: c.v("math/eq", { a: c.src("selection"), b: c.e.lit("int", cases[i]) }), a: c.e.lit("int", i), b: pos });
      return c.keepWith({ selection: pos });
    }
  },
  {
    id: "switch-selection-shift", description: "math/switch looks up selection + 1 (off by one)", ops: ["math/switch"], extra: [`${P}math/switch.config:cases`],
    cells: (id) => !id.endsWith(".empty") && !id.endsWith(".invalid"),
    rewrite: (c) => c.keepWith({ selection: c.v("math/add", { a: c.src("selection"), b: c.e.lit("int", 1) }) })
  },
  {
    id: "switch-default-ignored", description: "math/switch returns the type default instead of the `default` input when no case matches", ops: ["math/switch"], extra: [`${P}math/switch.config:cases`],
    ok: (sig) => sig !== "bool",
    rewrite: (c) => c.keepWith({ default: { type: c.e.type(c.sig) } })
  },
  { id: "ref-eq-negated", description: "ref/eq returns false for equal references", ops: ["ref/eq"], rewrite: (c) => c.e.op("math/not", { a: c.e.out(c.as("ref/eq")) }) },
  { id: "length-is-squared", description: "math/length returns the squared length (dot(a, a), no square root)", ops: ["math/length"], rewrite: (c) => c.e.op("math/dot", { a: c.src("a"), b: c.src("a") }) },
  {
    id: "normalize-identity", description: "math/normalize returns its input unchanged", ops: ["math/normalize"],
    rewrite: (c) => { const k = c.as("math/normalize"); c.e.redirect(c.i, "value", c.src("a")); return k; }
  },
  { id: "dot-with-itself", description: "math/dot multiplies the first operand with itself", ops: ["math/dot"], rewrite: (c) => c.keepWith({ b: c.src("a") }) },
  { id: "cross-swapped", description: "math/cross computes b x a", ops: ["math/cross"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "pow-swapped", description: "math/pow computes b ^ a", ops: ["math/pow"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "atan2-swapped", description: "math/atan2 computes atan2(b, a)", ops: ["math/atan2"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "quatMul-swapped", description: "math/quatMul computes b * a", ops: ["math/quatMul"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "matMul-swapped", description: "math/matMul computes b * a", ops: ["math/matMul"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "quatFromDirections-swapped", description: "math/quatFromDirections rotates b onto a", ops: ["math/quatFromDirections"], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") }) },
  { id: "quatFromUpForward-swapped", description: "math/quatFromUpForward swaps up and forward", ops: ["math/quatFromUpForward"], rewrite: (c) => c.keepWith({ up: c.src("forward"), forward: c.src("up") }) },
  { id: "rotate2D-negated-angle", description: "math/rotate2D rotates clockwise", ops: ["math/rotate2D"], rewrite: (c) => c.keepWith({ angle: c.v("math/neg", { a: c.src("angle") }) }) },
  { id: "rotate3D-inverse-rotation", description: "math/rotate3D applies the conjugate quaternion", ops: ["math/rotate3D"], rewrite: (c) => c.keepWith({ rotation: c.v("math/quatConjugate", { a: c.src("rotation") }) }) },
  { id: "quatFromAxisAngle-negated-angle", description: "math/quatFromAxisAngle negates the angle", ops: ["math/quatFromAxisAngle"], rewrite: (c) => c.keepWith({ angle: c.v("math/neg", { a: c.src("angle") }) }) },
  {
    id: "quatToAxisAngle-negated-angle", description: "math/quatToAxisAngle returns the negated angle", ops: ["math/quatToAxisAngle"],
    rewrite: (c) => { const k = c.as("math/quatToAxisAngle"); c.e.redirect(c.i, "angle", c.e.out(c.e.op("math/neg", { a: c.e.out(k, "angle") }))); return k; }
  },
  { id: "quatFromAngles-swapped-x-z", description: "math/quatFromAngles swaps the x and z angles", ops: ["math/quatFromAngles"], rewrite: (c) => c.keepWith({ x: c.src("z"), z: c.src("x") }) },
  {
    id: "quatFromAngles-order-ignored", description: "math/quatFromAngles always uses the xyz order", ops: ["math/quatFromAngles"], extra: [`${P}math/quatFromAngles.config:order`],
    cells: (id) => !id.endsWith("order=xyz"),
    rewrite: (c) => c.e.keep({ ...c.n, configuration: { order: { value: ["xyz"] } } })
  },
  { id: "transform-transposed-matrix", description: "math/transform uses the transposed matrix (row-vector convention)", ops: ["math/transform"], rewrite: (c) => c.keepWith({ b: c.v("math/transpose", { a: c.src("b") }) }) },
  { id: "inverse-of-transpose", description: "math/inverse inverts the transposed matrix", ops: ["math/inverse"], rewrite: (c) => c.keepWith({ a: c.v("math/transpose", { a: c.src("a") }) }) },
  { id: "transpose-identity", description: "math/transpose returns the matrix unchanged", ops: ["math/transpose"], rewrite: (c) => c.e.op("math/mul", { a: c.src("a"), b: c.lit(c.sig, 1) }) },
  {
    id: "determinant-diagonal-product", description: "math/determinant multiplies the diagonal", ops: ["math/determinant"],
    rewrite: (c) => {
      const n = Math.sqrt(SIG_LEN[c.sig]);
      const ex = c.e.op(extractOp(c.sig), { a: c.src("a") });
      let acc: J = c.e.out(ex, "0");
      for (let k = 1; k < n; k++) acc = c.v("math/mul", { a: acc, b: c.e.out(ex, String(k * (n + 1))) });
      return c.e.op("math/add", { a: acc, b: c.e.lit("float", 0) });
    }
  },
  { id: "matCompose-swapped-translation-scale", description: "math/matCompose swaps the translation and scale inputs", ops: ["math/matCompose"], rewrite: (c) => c.keepWith({ translation: c.src("scale"), scale: c.src("translation") }) },
  {
    id: "matDecompose-swapped-translation-scale", description: "math/matDecompose returns scale as translation and vice versa", ops: ["math/matDecompose"],
    rewrite: (c) => { const k = c.as("math/matDecompose"); c.e.redirect(c.i, "translation", c.e.out(k, "scale")); c.e.redirect(c.i, "scale", c.e.out(k, "translation")); return k; }
  },
  ...["combine2", "combine3", "combine4", "combine2x2", "combine3x3", "combine4x4"].map((name): TagMut => ({
    id: `${name}-swapped-first-two`, description: `math/${name} swaps its first two components`, ops: [`math/${name}`], rewrite: (c) => c.keepWith({ a: c.src("b"), b: c.src("a") })
  })),
  ...["extract2", "extract3", "extract4", "extract2x2", "extract3x3", "extract4x4"].map((name): TagMut => ({
    id: `${name}-swapped-first-two`, description: `math/${name} returns components 0 and 1 swapped`, ops: [`math/${name}`],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "0", c.e.out(k, "1")); c.e.redirect(c.i, "1", c.e.out(k, "0")); return k; }
  })),
  { id: "rgbToOkLCh-swapped-r-b", description: "math/rgbToOkLCh swaps the red and blue inputs", ops: ["math/rgbToOkLCh"], rewrite: (c) => c.keepWith({ r: c.src("b"), b: c.src("r") }) },
  {
    id: "rgbFromOkLCh-swapped-r-b", description: "math/rgbFromOkLCh returns red as blue and vice versa", ops: ["math/rgbFromOkLCh"],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "r", c.e.out(k, "b")); c.e.redirect(c.i, "b", c.e.out(k, "r")); return k; }
  },
  { id: "not-bool-identity", description: "math/not (bool) returns its input; math/not (int) negates instead of complementing", ops: ["math/not"], rewrite: (c) => (c.sig === "bool" ? c.e.op("math/and", { a: c.src("a"), b: c.src("a") }) : c.e.op("math/neg", { a: c.src("a") })) },
  { id: "boolToInt-inverted", description: "type/boolToInt maps true to 0 and false to 1", ops: ["type/boolToInt"], rewrite: (c) => c.e.op("math/select", { condition: c.src("a"), a: c.e.lit("int", 0), b: c.e.lit("int", 1) }) },
  { id: "boolToFloat-inverted", description: "type/boolToFloat maps true to 0 and false to 1", ops: ["type/boolToFloat"], rewrite: (c) => c.e.op("math/select", { condition: c.src("a"), a: c.e.lit("float", 0), b: c.e.lit("float", 1) }) },
  { id: "intToBool-positive-only", description: "type/intToBool is a > 0 (negative ints are false)", ops: ["type/intToBool"], rewrite: (c) => c.e.op("math/gt", { a: c.src("a"), b: c.e.lit("int", 0) }) },
  { id: "floatToBool-positive-only", description: "type/floatToBool is a > 0 (negative floats are false)", ops: ["type/floatToBool"], rewrite: (c) => c.e.op("math/gt", { a: c.src("a"), b: c.e.lit("float", 0) }) },
  { id: "intToFloat-of-abs", description: "type/intToFloat converts the absolute value", ops: ["type/intToFloat"], rewrite: (c) => c.keepWith({ a: c.v("math/abs", { a: c.src("a") }) }) },
  { id: "floatToInt-floors", description: "type/floatToInt floors (rounds toward negative infinity) instead of truncating toward zero", ops: ["type/floatToInt"], rewrite: (c) => c.keepWith({ a: c.v("math/floor", { a: c.src("a") }) }) },
  // constants: the value an engine gets from lower precision or a typo
  { id: "E-single-precision", description: "math/E is the binary32 value of e", ops: ["math/E"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", Math.fround(Math.E)), b: c.e.lit("float", 0) }) },
  { id: "Pi-single-precision", description: "math/Pi is the binary32 value of pi", ops: ["math/Pi"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", Math.fround(Math.PI)), b: c.e.lit("float", 0) }) },
  { id: "Tau-single-precision", description: "math/Tau is the binary32 value of 2 pi", ops: ["math/Tau"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", Math.fround(2 * Math.PI)), b: c.e.lit("float", 0) }) },
  { id: "Inf-is-max-finite", description: "math/Inf is the largest finite float", ops: ["math/Inf"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", Number.MAX_VALUE), b: c.e.lit("float", 0) }) },
  { id: "NaN-is-zero", description: "math/NaN is 0", ops: ["math/NaN"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", 0), b: c.e.lit("float", 0) }) },
  { id: "random-reaches-one", description: "math/random returns 1 (outside [0, 1))", ops: ["math/random"], rewrite: (c) => c.e.op("math/add", { a: c.e.lit("float", 1), b: c.e.lit("float", 0) }) }
];

/** Mutants of the flow / state / event cells (the `interactivity.flow` module). */
const FLOW_MUTS: TagMut[] = [
  {
    id: "flow-switch-selection-shift", description: "flow/switch activates the case of selection + 1 (off by one)", ops: ["flow/switch"], extra: [`${P}flow/switch.config:cases`],
    rewrite: (c) => c.keepWith({ selection: c.v("math/add", { a: c.src("selection"), b: c.e.lit("int", 1) }) })
  },
  {
    id: "flow-for-initialIndex-ignored", description: "flow/for reads 0 before its first activation (configuration initialIndex ignored)", ops: ["flow/for"], extra: [`${P}flow/for.config:initialIndex`],
    cells: (id) => id.endsWith("#negative"),
    rewrite: (c) => c.e.keep({ ...c.n, configuration: { initialIndex: { value: [0] } } })
  },
  {
    id: "variable-get-reads-another-variable", description: "variable/get reads another variable of the same type (configuration variable off by one)", ops: ["variable/get"], extra: [`${P}variable/get.config:variable`],
    rewrite: (c) => {
      const vars: J[] = c.g.variables ?? [];
      const cur = c.n.configuration?.variable?.value?.[0] as number;
      const other = vars.findIndex((v, i) => i !== cur && v.type === vars[cur]?.type && JSON.stringify(v.value) !== JSON.stringify(vars[cur].value) && !String(v.name ?? "").startsWith("TestResult_"));
      return other < 0 ? undefined : c.e.keep({ ...c.n, configuration: { variable: { value: [other] } } });
    }
  },
  {
    id: "variable-set-first-variable-only", description: "variable/set writes only the first of its variables", ops: ["variable/set"], extra: [`${P}variable/set.config:variables`],
    rewrite: (c) => {
      const vs = c.n.configuration?.variables?.value as number[] | undefined;
      if (!vs || vs.length < 2) return undefined;
      const values: Record<string, J> = { [String(vs[0])]: c.src(String(vs[0])) };
      return c.e.keep({ ...c.n, configuration: { variables: { value: [vs[0]] } }, values });
    }
  },
  {
    id: "interpolate-without-duration", description: "variable/interpolate jumps to the target value at once (duration treated as 0)", ops: ["variable/interpolate"],
    rewrite: (c) => (c.n.values?.duration?.value?.[0] > 0 ? c.keepWith({ duration: c.e.lit("float", 0) }) : undefined)
  },
  {
    id: "interpolate-slerp-as-lerp", description: "variable/interpolate interpolates linearly although useSlerp is true", ops: ["variable/interpolate"], extra: [`${P}variable/interpolate.config:useSlerp`],
    cells: (id) => id.endsWith("#slerp"),
    rewrite: (c) => c.e.keep({ ...c.n, configuration: { ...c.n.configuration, useSlerp: { value: [false] } } })
  },
  {
    id: "interpolate-wrong-variable", description: "variable/interpolate animates another variable (configuration variable off by one)", ops: ["variable/interpolate"], extra: [`${P}variable/interpolate.config:variable`],
    rewrite: (c) => {
      const vars: J[] = c.g.variables ?? [];
      const cur = c.n.configuration?.variable?.value?.[0] as number;
      const other = vars.findIndex((v, i) => i !== cur && v.type === vars[cur]?.type && !String(v.name ?? "").startsWith("TestResult_"));
      return other < 0 ? undefined : c.e.keep({ ...c.n, configuration: { ...c.n.configuration, variable: { value: [other] } } });
    }
  },
  {
    id: "onTick-no-delta-nan", description: "event/onTick reports timeSinceLastTick 0 instead of NaN on the first tick (and always 0)", ops: ["event/onTick"],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "timeSinceLastTick", c.e.lit("float", 0)); return k; }
  },
  {
    id: "onTick-time-since-start-nan", description: "event/onTick reports timeSinceStart NaN on the first tick", ops: ["event/onTick"],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "timeSinceStart", c.e.out(c.e.add({ declaration: c.e.decl("math/NaN") }))); return k; }
  },
  {
    id: "event-receive-payload-defaults", description: "event/receive outputs the payload sockets' type defaults instead of the sent values", ops: ["event/receive"], extra: [`${P}event/receive.config:event`],
    rewrite: (c) => {
      const k = c.e.keep(c.n);
      const ev = c.g.events[c.n.configuration.event.value[0]];
      for (const [sock, v] of Object.entries<J>(ev.values ?? {})) c.e.redirect(c.i, sock, { type: v.type });
      return k;
    }
  },
  {
    id: "event-send-wrong-event", description: "event/send raises another event id than configured", ops: ["event/send"], extra: [`${P}event/send.config:event`],
    rewrite: (c) => { const idx = cloneEvent(c.g, c.n.configuration.event.value[0]); return c.e.keep({ ...c.n, configuration: { event: { value: [idx] } } }); }
  },
  {
    id: "event-receive-wrong-event", description: "event/receive listens to another event id than configured", ops: ["event/receive"], extra: [`${P}event/receive.config:event`],
    rewrite: (c) => { const idx = cloneEvent(c.g, c.n.configuration.event.value[0]); return c.e.keep({ ...c.n, configuration: { event: { value: [idx] } } }); }
  }
];
function cloneEvent(g: J, i: number): number {
  const ev = JSON.parse(JSON.stringify(g.events[i]));
  ev.id = `${ev.id ?? "event"}_other`;
  g.events.push(ev);
  return g.events.length - 1;
}

/** Ids of the table mutants: tests/interactivity.test.ts requires that a cell of every claimed coverage id flips for these. */
export const TABLE_MUTANT_IDS = new Set<string>();

const opOfId = (id: string): string => id.slice(P.length).split(/[#.]/)[0];

function build(def: TagMut, cells: (p: Params) => CellDef[]): Mutant | undefined {
  const matches = (c: CellDef): boolean => def.ops.some((op) => c.covers.includes(P + op)) && (!def.cells || def.cells(c.id)) && (!def.ok || def.ok(sigOf(c.id), c.id));
  const covers = new Set<string>();
  const psets: Params[] = [];
  for (let k = 1; k < 30; k++) {
    const p: Params = { set: String(k).padStart(2, "0") };
    const cs = cells(p);
    if (!cs) break;
    psets.push(p);
    for (const c of cs.filter(matches)) {
      for (const x of c.covers) if (x.startsWith(P) && !x.includes(".config:") && def.ops.includes(opOfId(x))) covers.add(x);
      for (const x of def.extra ?? []) covers.add(x);
      for (const x of def.behaviours ?? []) if (c.covers.includes(x)) covers.add(x);
    }
  }
  if (!covers.size) return undefined;
  return {
    id: def.id,
    description: def.description,
    covers: [...covers],
    mutate: (p: Params) => ({ ...p, mutant: def.id }),
    appliesTo: (p: Params) => (cells(p) ?? []).some(matches),
    rewrite: (json: J) => {
      const g = graphOf(json);
      editGraph(g, (n, i, e) => {
        const cell = n.extras?.cts as string | undefined;
        if (!cell || !def.ops.includes(e.opOf(n))) return undefined;
        const sig = sigOf(cell);
        if ((def.cells && !def.cells(cell)) || (def.ok && !def.ok(sig, cell))) return undefined;
        return def.rewrite(ctxOf(n, i, e, g));
      });
    }
  };
}

// ---- degenerate-input mutants (module interactivity.math.degenerate) ----------------------------------------------------
const B = (slug: string): string => `KHR_interactivity/behaviour.${slug}`;
const nanOf = (c: Ctx, sig: Sig): J => {
  const nan = c.e.out(c.e.add({ declaration: c.e.decl("math/NaN") }));
  const vals: Record<string, J> = {};
  for (let k = 0; k < SIG_LEN[sig]; k++) vals[LETTERS[k]] = nan;
  return SIG_LEN[sig] === 1 ? nan : c.v(combineOp(sig), vals);
};
const comps = (c: Ctx, sig: Sig, v: J): J[] => { const ex = c.e.op(extractOp(sig), { a: v }); return Array.from({ length: SIG_LEN[sig] }, (_, k) => c.e.out(ex, String(k))); };
const combine = (c: Ctx, sig: Sig, parts: J[]): J => c.v(combineOp(sig), Object.fromEntries(parts.map((p, k) => [LETTERS[k], p])));
/** Result of the correct node, except NaN where `cond` holds (an engine without the spec's fallback branch divides by zero). */
const nanWhen = (c: Ctx, cond: J, outSig: Sig): number => {
  const k = c.e.keep(c.n);
  c.e.redirect(c.i, "value", c.e.out(c.e.op("math/select", { condition: cond, a: nanOf(c, outSig), b: c.e.out(k) })));
  return k;
};
const eq0 = (c: Ctx, x: J): J => c.v("math/eq", { a: x, b: c.e.lit("float", 0) });
const sqrtF = (c: Ctx, x: J): J => c.v("math/sqrt", { a: x });
const DEG = (cells: string): ((id: string) => boolean) => (id) => id.includes(cells);
const DEGENERATE_MUTS: TagMut[] = [
  {
    id: "quatFromDirections-generic-formula-only", description: "math/quatFromDirections has no antiparallel branch: normalize(cross(a, b)) of antiparallel directions is the zero vector, so the result is the zero quaternion", ops: ["math/quatFromDirections"], cells: DEG(".antiparallel"),
    behaviours: [B("degenerate-quat-from-directions"), B("approximate-ops-thresholds")],
    rewrite: (c) => {
      const cr = c.v("math/cross", { a: c.src("a"), b: c.src("b") });
      const nm = c.e.out(c.e.op("math/normalize", { a: cr }), "value");
      const d = c.v("math/dot", { a: c.src("a"), b: c.src("b") });
      const k = sqrtF(c, c.v("math/sub", { a: c.e.lit("float", 0.5), b: c.v("math/mul", { a: c.e.lit("float", 0.5), b: d }) }));
      const w = sqrtF(c, c.v("math/add", { a: c.e.lit("float", 0.5), b: c.v("math/mul", { a: c.e.lit("float", 0.5), b: d }) }));
      const r = comps(c, "float3", nm);
      return c.e.op("math/combine4", { a: c.v("math/mul", { a: r[0], b: k }), b: c.v("math/mul", { a: r[1], b: k }), c: c.v("math/mul", { a: r[2], b: k }), d: w });
    }
  },
  {
    id: "quatFromDirections-divides-by-zero-cross", description: "math/quatFromDirections normalizes the cross product by dividing by its length: parallel and antiparallel directions give NaN", ops: ["math/quatFromDirections"], cells: DEG(".parallel") ,
    behaviours: [B("degenerate-quat-from-directions"), B("approximate-ops-thresholds")],
    rewrite: (c) => {
      const cr = c.v("math/cross", { a: c.src("a"), b: c.src("b") });
      const len = c.v("math/length", { a: cr });
      const d = c.v("math/dot", { a: c.src("a"), b: c.src("b") });
      const k = sqrtF(c, c.v("math/sub", { a: c.e.lit("float", 0.5), b: c.v("math/mul", { a: c.e.lit("float", 0.5), b: d }) }));
      const w = sqrtF(c, c.v("math/add", { a: c.e.lit("float", 0.5), b: c.v("math/mul", { a: c.e.lit("float", 0.5), b: d }) }));
      const r = comps(c, "float3", cr).map((x) => c.v("math/mul", { a: c.v("math/div", { a: x, b: len }), b: k }));
      return c.e.op("math/combine4", { a: r[0], b: r[1], c: r[2], d: w });
    }
  },
  {
    id: "quatToAxisAngle-no-identity-branch", description: "math/quatToAxisAngle always divides by sqrt(1 - w^2): NaN axis for |w| = 1 and angle 2 pi for w = -1", ops: ["math/quatToAxisAngle"], cells: DEG(".identity"),
    behaviours: [B("degenerate-quat-to-axis-angle"), B("approximate-ops-thresholds")],
    rewrite: (c) => {
      const k = c.e.keep(c.n);
      const q = comps(c, "float4", c.src("a"));
      const s = sqrtF(c, c.v("math/sub", { a: c.e.lit("float", 1), b: c.v("math/mul", { a: q[3], b: q[3] }) }));
      c.e.redirect(c.i, "axis", combine(c, "float3", [0, 1, 2].map((i) => c.v("math/div", { a: q[i], b: s }))));
      c.e.redirect(c.i, "angle", c.v("math/mul", { a: c.e.lit("float", 2), b: c.v("math/acos", { a: q[3] }) }));
      return k;
    }
  },
  {
    id: "quatFromUpForward-nan-when-colinear", description: "math/quatFromUpForward returns NaN for colinear up and forward", ops: ["math/quatFromUpForward"],
    behaviours: [B("degenerate-up-forward-colinear"), B("approximate-ops-thresholds")],
    rewrite: (c) => nanWhen(c, eq0(c, c.v("math/length", { a: c.v("math/cross", { a: c.src("up"), b: c.src("forward") }) })), "float4")
  },
  {
    id: "slerp-nan-without-fallbacks", description: "math/slerp without the fallback branches: NaN for a zero-length operand (float2, float3) and for parallel or antiparallel float3 operands", ops: ["math/slerp"], cells: (id) => !id.endsWith(".colinear") || id.includes("float2"),
    behaviours: [B("degenerate-slerp-fallbacks"), B("approximate-ops-thresholds")],
    rewrite: (c) => {
      if (c.sig === "float2") {
        const z = c.v("math/or", { a: eq0(c, c.v("math/length", { a: c.src("a") })), b: eq0(c, c.v("math/length", { a: c.src("b") })) });
        return nanWhen(c, z, "float2");
      }
      return nanWhen(c, eq0(c, c.v("math/length", { a: c.v("math/cross", { a: c.src("a"), b: c.src("b") }) })), "float3");
    }
  },
  {
    id: "quatSlerp-nan-without-parallel-branch", description: "math/quatSlerp divides by sin(omega) for parallel or antipodal quaternions: NaN", ops: ["math/quatSlerp"],
    behaviours: [B("degenerate-slerp-fallbacks"), B("approximate-ops-thresholds")],
    rewrite: (c) => nanWhen(c, c.v("math/ge", { a: c.v("math/abs", { a: c.v("math/dot", { a: c.src("a"), b: c.src("b") }) }), b: c.e.lit("float", 1) }), "float4")
  },
  {
    id: "matDecompose-negative-scale-dropped", description: "math/matDecompose reports the column lengths as scale (positive) and ignores a negative determinant", ops: ["math/matDecompose"], cells: DEG(".negative-determinant"),
    behaviours: [B("degenerate-matdecompose"), B("invalid-result-flags")],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "scale", c.v("math/abs", { a: c.e.out(k, "scale") })); return k; }
  },
  {
    id: "matDecompose-zero-scale-nan-rotation", description: "math/matDecompose divides the columns by a zero scale: NaN rotation instead of the identity", ops: ["math/matDecompose"], cells: DEG(".zero-scale"),
    behaviours: [B("degenerate-matdecompose"), B("invalid-result-flags")],
    rewrite: (c) => {
      const k = c.e.keep(c.n);
      const s = comps(c, "float3", c.e.out(k, "scale"));
      const z = c.v("math/or", { a: c.v("math/or", { a: eq0(c, s[0]), b: eq0(c, s[1]) }), b: eq0(c, s[2]) });
      c.e.redirect(c.i, "rotation", c.e.out(c.e.op("math/select", { condition: z, a: nanOf(c, "float4"), b: c.e.out(k, "rotation") })));
      return k;
    }
  },
  {
    id: "normalize-divides-by-length", description: "math/normalize divides by the length without the zero / NaN / infinite checks: NaN components for a zero vector, NaN for an infinite one", ops: ["math/normalize"], cells: DEG(".degenerate"),
    behaviours: [B("invalid-result-flags")],
    rewrite: (c) => {
      const k = c.e.keep(c.n);
      const len = c.v("math/length", { a: c.src("a") });
      const parts = (c.sig === "float" ? [c.src("a")] : comps(c, c.sig, c.src("a"))).map((x) => c.v("math/div", { a: x, b: len }));
      c.e.redirect(c.i, "value", c.sig === "float" ? parts[0] : combine(c, c.sig, parts));
      return k;
    }
  },
  {
    id: "inverse-singular-not-flagged", description: "math/inverse reports isValid true for singular matrices", ops: ["math/inverse"], cells: DEG(".singular"),
    behaviours: [B("invalid-result-flags")],
    rewrite: (c) => { const k = c.e.keep(c.n); c.e.redirect(c.i, "isValid", c.e.lit("bool", true)); return k; }
  },
  {
    id: "inverse-singular-value-nan", description: "math/inverse divides by the zero determinant: NaN matrix for singular input", ops: ["math/inverse"], cells: DEG(".singular"),
    behaviours: [B("invalid-result-flags")],
    rewrite: (c) => {
      const k = c.e.keep(c.n);
      c.e.redirect(c.i, "value", c.e.out(c.e.op("math/select", { condition: c.e.out(k, "isValid"), a: c.e.out(k, "value"), b: nanOf(c, c.sig) })));
      return k;
    }
  },
  {
    id: "smoothStep-edges-assumed-ordered", description: "math/smoothStep is saturate((c - a) / (b - a)) shaped: wrong for a > b and NaN-free for equal edges", ops: ["math/smoothStep"], cells: DEG(".reversed-edges"),
    behaviours: [B("smoothstep-reversed-edges")],
    rewrite: (c) => {
      const t = c.v("math/saturate", { a: c.v("math/div", { a: c.v("math/sub", { a: c.src("c"), b: c.src("a") }), b: c.v("math/sub", { a: c.src("b"), b: c.src("a") }) }) });
      const tt = c.v("math/mul", { a: t, b: t });
      return c.e.op("math/mul", { a: tt, b: c.v("math/sub", { a: c.lit(c.sig, 3), b: c.v("math/mul", { a: c.lit(c.sig, 2), b: t }) }) });
    }
  },
  {
    id: "clamp-assumes-ordered-bounds-degenerate", description: "math/clamp is max(b, min(c, a)): wrong when b > c", ops: ["math/clamp"], cells: DEG(".reversed-bounds"),
    behaviours: [B("clamp-reversed-bounds")],
    rewrite: (c) => c.e.op("math/max", { a: c.src("b"), b: c.v("math/min", { a: c.src("c"), b: c.src("a") }) })
  },
  ...["flow/setDelay", "flow/throttle", "variable/interpolate"].map((op): TagMut => ({
    id: `${op.replace("/", "-")}-invalid-duration-accepted`, description: `${op} treats a NaN, infinite or negative duration as 0 (no err flow)`, ops: [op], cells: DEG("#invalid-duration"),
    behaviours: [B("invalid-duration-err")],
    rewrite: (c) => c.keepWith({ duration: c.e.lit("float", 0) })
  }))
];
// mutants that need more than a swap of the operation
MUTS.push(
  {
    id: "int-arith-saturates", description: "int add, sub and mul saturate at the int32 range instead of wrapping (computed in doubles, clamped, converted back)", ops: ["math/add", "math/sub", "math/mul"], ok: (sig) => sig === "int",
    rewrite: (c) => {
      const r = c.v(c.e.opOf(c.n), { a: c.v("type/intToFloat", { a: c.src("a") }), b: c.v("type/intToFloat", { a: c.src("b") }) });
      return c.e.op("type/floatToInt", { a: c.v("math/clamp", { a: r, b: c.e.lit("float", -2147483648), c: c.e.lit("float", 2147483647) }) });
    }
  },
  {
    id: "int-div-rem-by-zero-passthrough", description: "int division and remainder by zero return the dividend instead of 0", ops: ["math/div", "math/rem"], ok: (sig) => sig === "int",
    rewrite: (c) => { const k = c.e.keep(c.n); return c.e.op("math/select", { condition: c.v("math/eq", { a: c.src("b"), b: c.e.lit("int", 0) }), a: c.src("a"), b: c.e.out(k) }); }
  },
  {
    id: "intToFloat-negative-zero", description: "type/intToFloat of 0 returns negative zero", ops: ["type/intToFloat"],
    rewrite: (c) => { const k = c.e.keep(c.n); return c.e.op("math/select", { condition: c.v("math/eq", { a: c.src("a"), b: c.e.lit("int", 0) }), a: c.v("math/neg", { a: c.e.lit("float", 0) }), b: c.e.out(k) }); }
  }
);
/** Behaviour slugs (ext-behaviours-interactivity.ts) a table mutant isolates; a cell that carries the behaviour must flip (tests/interactivity.test.ts). */
const MUT_BEHAVIOURS: Record<string, string[]> = {
  "E-single-precision": ["float-double-precision"], "Pi-single-precision": ["float-double-precision"], "Tau-single-precision": ["float-double-precision"],
  "vector-ops-first-component-only": ["float-componentwise"], "eq-first-component-only": ["float-componentwise"],
  "combine2x2-swapped-first-two": ["matrix-column-major"], "combine3x3-swapped-first-two": ["matrix-column-major"], "combine4x4-swapped-first-two": ["matrix-column-major"],
  "extract2x2-swapped-first-two": ["matrix-column-major"], "extract3x3-swapped-first-two": ["matrix-column-major"], "extract4x4-swapped-first-two": ["matrix-column-major"],
  "transform-transposed-matrix": ["matrix-column-major"],
  "select-returns-type-default": ["select-same-type"], "switch-returns-type-default": ["select-same-type"], "switch-sockets-by-array-position": ["config-int-array-sockets"],
  "int-arith-saturates": ["int-overflow-wraps"], "int-div-rem-by-zero-passthrough": ["int-division-by-zero"], "intToFloat-negative-zero": ["int-to-float-no-negative-zero"],
  "clz-as-ctz": ["int-bit-counting"], "ctz-as-clz": ["int-bit-counting"], "popcnt-as-clz": ["int-bit-counting"],
  "flow-switch-selection-shift": ["flow-switch-cases"], "variable-set-first-variable-only": ["variable-set-multiple"],
  "onTick-no-delta-nan": ["tick-first-values"], "onTick-time-since-start-nan": ["tick-first-values"],
  "event-receive-payload-defaults": ["custom-event-send-receive"], "event-send-wrong-event": ["custom-event-send-receive"], "event-receive-wrong-event": ["custom-event-send-receive"]
};
for (const m of [...MUTS, ...FLOW_MUTS]) if (MUT_BEHAVIOURS[m.id]) m.behaviours = [...(m.behaviours ?? []), ...MUT_BEHAVIOURS[m.id].map(B)];
for (const m of [...MUTS, ...FLOW_MUTS, ...DEGENERATE_MUTS]) TABLE_MUTANT_IDS.add(m.id);
TABLE_MUTANT_IDS.add("default-output-socket-not-applied").add("default-input-flow-socket-not-applied");

/** Mutants of the degenerate-input cells. */
export function degenerateMutants(cells: (p: Params) => CellDef[]): Mutant[] {
  return DEGENERATE_MUTS.map((m) => build(m, cells)).filter((m): m is Mutant => !!m);
}

/** Table mutants that apply to the cells `cells(p)` of a module (all sets are scanned for the claimed coverage ids). */
export function tableMutants(cells: (p: Params) => CellDef[], flow: boolean): Mutant[] {
  return (flow ? FLOW_MUTS : MUTS).map((m) => build(m, cells)).filter((m): m is Mutant => !!m);
}
