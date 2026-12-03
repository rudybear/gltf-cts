/**
 * Degenerate inputs whose result Specification.adoc defines (module `interactivity.math.degenerate`).
 *
 * Rule for every cell here: only what the spec REQUIRES is checked. Where the spec leaves the result implementation-defined (the axis
 * of an antiparallel quaternion, the direction of an antiparallel slerp, shear in matDecompose, the xyz of quatFromDirections of zero
 * vectors) the cell checks only the invariants the spec guarantees (unit length, perpendicularity, angle to the operand, recomposition
 * of the matrix, the translation column) and says so in its `weak` note. Expected values come from ref.ts (written from the spec text).
 *
 * Cell ids are `<op>#<sig>.<case>`; the node under test is tagged with the cell id (GraphBuilder.tag) for the graph mutants of
 * mutantsTable.ts (DEGENERATE_MUTS).
 */
import type { CellDef, SubCtx } from "./asset";
import { components, floatMatches, matches, type CmpOpts } from "./check";
import type { GraphBuilder, Sig, Src } from "./graph";
import { SIG_LEN } from "./graph";
import { mathCell, type MathSpec } from "./mathCases";
import * as ref from "./ref";
import { I } from "./ref";

const N = (id: string) => `KHR_interactivity/node:${id}`;
const B = (slug: string) => `KHR_interactivity/behaviour.${slug}`;
const A = "Specification.adoc";
const NAN = NaN, INF = Infinity;
const APPROX: CmpOpts = { rel: 1e-9, absFloor: 1e-12 };
const ZERO_SIGN: CmpOpts = { zeroSign: true };

type G = GraphBuilder;
/** Cell built from a row-building function: pass = AND of the rows. */
function invCell(id: string, label: string[], op: string, covers: string[], spec: string, build: (g: G, ctx: SubCtx) => Src[], weak?: string): CellDef {
  return {
    id, label, covers: [N(op), N(`${op}#${id.split("#")[1]?.split(".")[0] ?? ""}`), ...covers], spec, weak,
    emit(ctx) {
      const rows = build(ctx.g, ctx);
      ctx.finish(ctx.g.and(rows), rows);
    }
  };
}
const num = (g: G, x: number): Src => g.f(x);
const sub = (g: G, a: Src, b: Src): Src => g.val("math/sub", { a, b });
const absF = (g: G, a: Src): Src => g.val("math/abs", { a });
/** |x - y| <= tol (false for NaN). */
const near = (g: G, x: Src, y: number, tol: number): Src => g.val("math/le", { a: absF(g, sub(g, x, num(g, y))), b: num(g, tol) });
const lenOf = (g: G, v: Src): Src => g.val("math/length", { a: v });
const dotOf = (g: G, a: Src, b: Src): Src => g.val("math/dot", { a, b });
const combine3 = (g: G, c: Src[]): Src => g.val("math/combine3", { a: c[0], b: c[1], c: c[2] });

// ---- quatFromDirections ---------------------------------------------------------------------------------------------
function quatFromDirectionsCells(): CellDef[] {
  const op = "math/quatFromDirections";
  const cov = [B("degenerate-quat-from-directions"), B("approximate-ops-thresholds")];
  const node = (g: G, id: string, a: number[], b: number[]) => g.out(g.tag(g.node(op, { values: { a: g.vec("float3", a), b: g.vec("float3", b) } }), id));
  const neg = (v: number[]) => v.map((x) => -x);
  const antiId = "math/quatFromDirections#float3.antiparallel";
  const parId = "math/quatFromDirections#float3.parallel";
  const nanId = "math/quatFromDirections#float3.nan";
  const zeroId = "math/quatFromDirections#float3.zero";
  return [
    invCell(antiId, ["quatFromDirections", "a = -b"], op, cov, `${A} l.2137-2141: c close to -1 -> w = 0 and xyz a unit vector perpendicular to a`, (g) =>
      [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.6, 0.8, 0], [0, -0.6, 0.8]].flatMap((a) => {
        const q = components(g, "float4", node(g, antiId, a, neg(a)));
        const xyz = combine3(g, q.slice(0, 3));
        return [near(g, q[3], 0, 1e-6), near(g, lenOf(g, xyz), 1, 1e-6), near(g, dotOf(g, xyz, g.vec("float3", a)), 0, 1e-6)];
      }), "the axis of an antiparallel pair is implementation-defined: only w = 0, |xyz| = 1 and xyz perpendicular to a are checked"),
    invCell(parId, ["quatFromDirections", "a = b"], op, cov, `${A} l.2134-2136: c close to +1 -> identity quaternion (w = +-1, xyz = 0)`, (g) =>
      [[1, 0, 0], [0, 0, 1], [0, -0.6, 0.8]].flatMap((a) => {
        const q = components(g, "float4", node(g, parId, a, a));
        return [...q.slice(0, 3).map((c) => g.eq(c, num(g, 0))), near(g, absF(g, q[3]), 1, 1e-9)];
      })),
    invCell(nanId, ["quatFromDirections", "NaN input"], op, [B("nan-inf-propagation")], `${A} l.2146 (NaN propagates: c is NaN so w = sqrt(0.5 + 0.5 * c) is NaN)`, (g) => {
      const q = components(g, "float4", node(g, nanId, [NAN, 0, 0], [0, 1, 0]));
      return [g.val("math/isNaN", { a: q[3] })];
    }),
    invCell(zeroId, ["quatFromDirections", "zero vectors"], op, cov, `${A} l.2142-2144: w = sqrt(0.5 + 0.5 * c) with c = 0`, (g) =>
      [[[0, 0, 0], [0, 1, 0]], [[0, 0, 0], [0, 0, 0]]].map(([a, b]) => near(g, components(g, "float4", node(g, zeroId, a, b))[3], Math.SQRT1_2, 1e-9)),
    "both directions are required to be unit (l.2126): for zero vectors the spec fixes only w (c = 0); xyz = r * sqrt(0.5) depends on how the cross product of zero vectors is normalized")
  ];
}

// ---- quatToAxisAngle -------------------------------------------------------------------------------------------------
function quatToAxisAngleCells(): CellDef[] {
  const op = "math/quatToAxisAngle";
  const cov = [B("degenerate-quat-to-axis-angle"), B("approximate-ops-thresholds")];
  const idId = "math/quatToAxisAngle#float4.identity";
  const ident = invCell(idId, ["quatToAxisAngle", "identity, |w| = 1"], op, cov, `${A} l.2095: |w| close to 1 -> angle 0, axis any axis-aligned unit vector`, (g) =>
    [[0, 0, 0, 1], [0, 0, 0, -1]].flatMap((q) => {
      const n = g.tag(g.node(op, { values: { a: g.vec("float4", q) } }), idId);
      const ax = components(g, "float3", g.out(n, "axis"));
      const sumAbs = g.val("math/add", { a: g.val("math/add", { a: absF(g, ax[0]), b: absF(g, ax[1]) }), b: absF(g, ax[2]) });
      const sumSq = g.val("math/add", { a: g.val("math/add", { a: g.val("math/mul", { a: ax[0], b: ax[0] }), b: g.val("math/mul", { a: ax[1], b: ax[1] }) }), b: g.val("math/mul", { a: ax[2], b: ax[2] }) });
      return [g.eq(g.out(n, "angle"), num(g, 0)), g.eq(sumAbs, num(g, 1)), g.eq(sumSq, num(g, 1))];
    }), "the axis is any of the six axis-aligned unit vectors: the cell checks that exactly one component is +-1 and the others 0");
  const rows = [[0, 0, 0, 2], [0, 0, 0, 0], [1, 2, 3, 0.5], [1, 2, 3, 0], [0, 0, 0, -2]];
  const nonUnit: MathSpec = {
    op, overload: "float4.non-unit", spec: `${A} l.2097-2105 (step 2 applies to any |w| not close to 1; nothing normalizes the input, NaN propagates: w = 2 -> sqrt(1 - 4) = NaN)`,
    inSigs: { a: "float4" }, outSigs: { axis: "float3", angle: "float" }, covers: cov, label: ["quatToAxisAngle", "non-unit input"],
    rows: rows.map((a) => { const r = ref.qtoAxisAngle(a); return { in: { a }, out: { axis: r.axis, angle: r.angle }, cmp: APPROX }; })
  };
  return [ident, mathCell(nonUnit)];
}

// ---- slerp ---------------------------------------------------------------------------------------------------------------
function slerpCells(): CellDef[] {
  const cov = [B("degenerate-slerp-fallbacks"), B("approximate-ops-thresholds")];
  const lin = (a: number[], b: number[], c: number) => a.map((x, i) => (1 - c) * x + c * b[i]);
  const spec3 = (overload: string, label: string, text: string, rows: [number[], number[], number][], fn: (a: number[], b: number[], c: number) => number[], sig: Sig, cmp?: CmpOpts): CellDef =>
    mathCell({ op: "math/slerp", overload: `${sig}.${overload}`, spec: `${A} ${text}`, inSigs: { a: sig, b: sig, c: "float" }, outSigs: { value: sig }, covers: cov, label: ["math/slerp", label], rows: rows.map(([a, b, c]) => ({ in: { a, b, c }, out: { value: fn(a, b, c) }, cmp })) });
  const oppId = "math/slerp#float3.opposite";
  const opposite = invCell(oppId, ["math/slerp", "float3 opposite"], "math/slerp", cov, `${A} l.1739-1740, 1745: antiparallel operands -> rotate a-hat by c * pi around any unit axis perpendicular to a-hat; length L`, (g) =>
    ([[[1, 0, 0], [-1, 0, 0], 0.5], [[0, 0, 1], [0, 0, -3], 0.25], [[0, 2, 0], [0, -2, 0], 1], [[0, 0, 1], [0, 0, -1], 0]] as [number[], number[], number][]).flatMap(([a, b, c]) => {
      const n = g.tag(g.node("math/slerp", { values: { a: g.vec("float3", a), b: g.vec("float3", b), c: g.f(c) } }), oppId);
      const v = g.out(n);
      const L = (1 - c) * Math.hypot(...a) + c * Math.hypot(...b);
      const ua = a.map((x) => x / Math.hypot(...a));
      return [near(g, lenOf(g, v), L, 1e-9), near(g, dotOf(g, v, g.vec("float3", ua)), L * Math.cos(c * Math.PI), 1e-9)];
    }), "the rotation axis is implementation-defined: only |value| = L and the angle to a (value . a-hat = L cos(c pi)) are checked");
  return [
    spec3("zero-length", "float2 zero length", "l.1700-1703: a close-to-zero length -> (1 - c) a + c b", [[[0, 0], [3, 4], 0.5], [[3, 4], [0, 0], 0.25], [[0, 0], [0, 0], 0.5], [[0, 0], [2, -6], 2]], lin, "float2"),
    spec3("colinear", "float2 parallel, opposite", "l.1684-1717 (steps 3-7 with theta = 0 or pi; float2 has no further special case)", [[[1, 0], [2, 0], 0.25], [[1, 0], [-1, 0], 0.5], [[1, 0], [-3, 0], 0.25], [[0, 2], [0, -1], 1]], ref.vslerp2, "float2", { rel: 1e-9, absFloor: 1e-12 }),
    spec3("zero-length", "float3 zero length", "l.1731-1734: a close-to-zero length -> (1 - c) a + c b", [[[0, 0, 0], [3, 4, 5], 0.5], [[3, 4, 5], [0, 0, 0], 0.25], [[0, 0, 0], [0, 0, 0], 0.5]], lin, "float3"),
    spec3("parallel", "float3 parallel", "l.1736-1738: d close to +1 -> (1 - c) a + c b (unnormalized operands, unclamped c)", [[[1, 0, 0], [2, 0, 0], 0.25], [[0, 3, 0], [0, 1, 0], 0.5], [[0, 0, 2], [0, 0, 6], 2], [[1, 0, 0], [1, 0, 0], 0.7]], lin, "float3"),
    opposite,
    mathCell({
      op: "math/quatSlerp", overload: "float4.antipodal", spec: `${A} l.2247-2257: d < 0 negates b, then d close to +1 uses k_a = 1 - c, k_b = c`, inSigs: { a: "float4", b: "float4", c: "float" }, outSigs: { value: "float4" }, covers: cov, label: ["math/quatSlerp", "parallel, antipodal"],
      rows: ([[[0, 0, 0, 1], [0, 0, 0, -1], 0.5], [[0, 0, 0, 1], [0, 0, 0, 1], 0.7], [[0.5, 0.5, 0.5, 0.5], [-0.5, -0.5, -0.5, -0.5], 0.25], [[0, 0, Math.SQRT1_2, Math.SQRT1_2], [0, 0, -Math.SQRT1_2, -Math.SQRT1_2], 0]] as [number[], number[], number][]).map(([a, b, c]) => ({ in: { a, b, c }, out: { value: ref.qslerp(a, b, c) }, cmp: APPROX }))
    })
  ];
}

// ---- quatFromUpForward -------------------------------------------------------------------------------------------------
function upForwardCells(): CellDef[] {
  const op = "math/quatFromUpForward";
  const id = "math/quatFromUpForward#float3.colinear";
  return [invCell(id, ["quatFromUpForward", "colinear"], op, [B("degenerate-up-forward-colinear"), B("approximate-ops-thresholds")], `${A} l.2180-2182: colinear up and forward -> s is any unit vector perpendicular to forward; M maps +Z to forward`, (g) =>
    ([[[0, 1, 0], [0, 1, 0]], [[0, 1, 0], [0, -1, 0]], [[0, 0, 1], [0, 0, 1]], [[1, 0, 0], [-1, 0, 0]]] as number[][][]).flatMap(([up, fwd]) => {
      const q = g.out(g.tag(g.node(op, { values: { up: g.vec("float3", up), forward: g.vec("float3", fwd) } }), id));
      const z = g.val("math/rotate3D", { a: g.vec("float3", [0, 0, 1]), rotation: q });
      return [near(g, lenOf(g, q), 1, 1e-9), ...components(g, "float3", z).map((c, k) => near(g, c, fwd[k], 1e-9))];
    }), "the perpendicular s is implementation-defined: only |q| = 1 and q rotating +Z onto forward are checked")];
}

// ---- matDecompose ---------------------------------------------------------------------------------------------------------
function decomposeCells(): CellDef[] {
  const op = "math/matDecompose";
  const cov = [B("degenerate-matdecompose"), B("invalid-result-flags")];
  const idq = [0, 0, 0, 1];
  const M = (c0: number[], c1: number[], c2: number[], t: number[]): number[] => [...c0, 0, ...c1, 0, ...c2, 0, ...t, 1];
  const zr = mathCell({
    op, overload: "float4x4.zero-scale", spec: `${A} l.1906-1912: a zero, infinite or NaN column length -> scale = (sx, sy, sz), rotation = (0, 0, 0, +-1); translation = fourth column (l.1904)`, inSigs: { a: "float4x4" }, outSigs: { translation: "float3", rotation: "float4", scale: "float3" }, covers: cov, label: ["matDecompose", "zero / Inf / NaN scale"],
    rows: ([
      [M([2, 0, 0], [0, 0, 0], [0, 0, 3], [1, 2, 3]), [2, 0, 3]],
      [M([0, 0, 0], [0, 0, 0], [0, 0, 0], [4, 5, 6]), [0, 0, 0]],
      [M([INF, 0, 0], [0, 1, 0], [0, 0, 1], [1, 2, 3]), [INF, 1, 1]],
      [M([1, 0, 0], [0, 1, 0], [0, 0, NAN], [-1, 0, 7]), [1, 1, NAN]],
      [M([0, 0, 0], [0, 3, 0], [0, 0, 1], [0, 0, 0]), [0, 3, 1]]
    ] as [number[], number[]][]).map(([a, s]) => ({ in: { a }, out: { translation: [a[12], a[13], a[14]], rotation: idq, scale: s }, alts: { rotation: [[0, 0, 0, -1]] }, cmp: APPROX }))
  });
  const negId = "math/matDecompose#float4x4.negative-determinant";
  const q90z = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const q90x = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const q = [0.5, 0.5, 0.5, 0.5];
  const neg = invCell(negId, ["matDecompose", "negative determinant"], op, cov, `${A} l.1924-1935: det(B) < 0 -> one sign (or all three) moves into scale and the matching column of B is negated; recomposing T * R * S gives A`, (g) =>
    ([[[1, 2, 3], q90z, [-2, 3, 1]], [[0, 0, 0], q90x, [-2, -3, -1]], [[5, -1, 2], q, [1, 1, -4]], [[0, 0, 1], [0, 0, 0, 1], [1, -2, 1]]] as number[][][]).flatMap(([t, r, s]) => {
      const a = ref.mcompose(t, r, s);
      const n = g.tag(g.node(op, { values: { a: g.vec("float4x4", a) } }), negId);
      const rec = g.val("math/matCompose", { translation: g.out(n, "translation"), rotation: g.out(n, "rotation"), scale: g.out(n, "scale") });
      const sc = components(g, "float3", g.out(n, "scale"));
      return [
        matches(g, "float4x4", rec, a, { rel: 1e-9, absFloor: 1e-9 }),
        near(g, lenOf(g, g.out(n, "rotation")), 1, 1e-9),
        matches(g, "float3", g.out(n, "translation"), t),
        ...sc.map((c, k) => near(g, absF(g, c), Math.abs(s[k]), 1e-9)),
        g.val("math/or", { a: g.val("math/or", { a: g.val("math/lt", { a: sc[0], b: num(g, 0) }), b: g.val("math/lt", { a: sc[1], b: num(g, 0) }) }), b: g.val("math/lt", { a: sc[2], b: num(g, 0) }) })
      ];
    }), "which of the four sign options is taken is implementation-defined: the cell checks recomposition, a unit rotation, the translation, |scale| and that some scale component is negative");
  const shId = "math/matDecompose#float4x4.shear";
  const shear = invCell(shId, ["matDecompose", "shear"], op, cov, `${A} l.1920: with shear (|det(B)| not close to 1) whether shear is removed is implementation-defined; translation is still the fourth column (l.1904)`, (g) =>
    ([[M([1, 0, 0], [1, 1, 0], [0, 0, 1], [7, 8, 9])], [M([2, 0, 0], [0, 1, 0], [3, 0, 1], [-1, 2, -3])]] as number[][][]).map(([a]) => {
      const n = g.tag(g.node(op, { values: { a: g.vec("float4x4", a) } }), shId);
      return matches(g, "float3", g.out(n, "translation"), [a[12], a[13], a[14]]);
    }), "only the translation column is mandated for sheared input (the rotation and scale are implementation-defined and not checked)");
  return [zr, neg, shear];
}

// ---- normalize / inverse / smoothStep / clamp -------------------------------------------------------------------------------
function normalizeCells(): CellDef[] {
  const rows: Record<string, number[][]> = {
    float: [[0], [-0], [NAN], [INF], [-INF], [5], [-2]],
    float2: [[0, 0], [-0, -0], [NAN, NAN], [INF, NAN], [NAN, -INF], [1e200, 1e200], [1e-200, 1e-200], [3, 4]],
    float3: [[0, 0, 0], [-0, 0, -0], [NAN, 1, 2], [INF, -INF, 0], [0, NAN, INF], [1e200, 1e200, 1e200], [1e-200, 0, 1e-200], [0, 3, 4]],
    float4: [[0, 0, 0, 0], [-0, -0, -0, -0], [0, 0, NAN, 0], [-INF, 0, 0, 1], [1e200, 0, 0, 1e200], [1e-200, 1e-200, 1e-200, 1e-200]]
  };
  return (["float", "float2", "float3", "float4"] as Sig[]).map((sig) =>
    mathCell({
      op: "math/normalize", overload: `${sig}.degenerate`, spec: `${A} l.1536-1540: length zero, NaN or +Inf -> value = positive zeros (also for -0 input) and isValid false; length positive finite -> a / length`, inSigs: { a: sig }, outSigs: { value: sig, isValid: "bool" },
      covers: [B("invalid-result-flags")], label: ["math/normalize", `${sig} zero / NaN / Inf`],
      rows: rows[sig].map((a) => {
        const v = sig === "float" ? a[0] : a;
        const r = ref.vnormalize(a);
        return { in: { a: v }, out: { value: sig === "float" ? r.value[0] : r.value, isValid: r.isValid }, cmp: r.isValid ? APPROX : ZERO_SIGN };
      })
    }));
}
function inverseCells(): CellDef[] {
  const mats: Record<string, number[][]> = {
    float2x2: [[1, 2, 2, 4], [0, 0, 0, 0], [NAN, 0, 0, 1], [INF, 0, 0, 1], [0, 0, 0, 7]],
    float3x3: [[1, 2, 3, 2, 4, 6, 3, 6, 9], [0, 0, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, NAN, 0, 0, 0, 1], [INF, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 0]],
    float4x4: [[1, 2, 3, 4, 2, 4, 6, 8, 1, 0, 0, 1, 0, 1, 1, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, NAN, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, INF, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]]
  };
  return (["float2x2", "float3x3", "float4x4"] as Sig[]).map((sig) =>
    mathCell({
      op: "math/inverse", overload: `${sig}.singular`, spec: `${A} l.1797-1798: determinant zero, NaN or infinite -> value = positive zeros, isValid false`, inSigs: { a: sig }, outSigs: { value: sig, isValid: "bool" },
      covers: [B("invalid-result-flags")], label: ["math/inverse", `${sig} singular / NaN / Inf`],
      rows: mats[sig].map((a) => { const r = ref.minverse(a); return { in: { a }, out: { value: r.value, isValid: r.isValid }, cmp: ZERO_SIGN }; })
    }));
}
function orderCells(): CellDef[] {
  const ss = (sig: Sig, rows: [number | number[], number | number[], number | number[]][]): CellDef =>
    mathCell({
      op: "math/smoothStep", overload: `${sig}.reversed-edges`, spec: `${A} l.816-850: t = saturate((c - min(a, b)) / |b - a|): a > b is handled, a = b divides by zero (c < a -> 0, c > a -> 1, c = a -> NaN)`, inSigs: { a: sig, b: sig, c: sig }, outSigs: { value: sig },
      covers: [B("smoothstep-reversed-edges")], label: ["math/smoothStep", `${sig} a >= b`],
      rows: rows.map(([a, b, c]) => ({ in: { a, b, c }, out: { value: ref.R.smoothStep(a, b, c) }, cmp: APPROX }))
    });
  const cl = (sig: Sig, rows: [number | number[], number | number[], number | number[]][]): CellDef =>
    mathCell({
      op: "math/clamp", overload: `${sig}.reversed-bounds`, spec: `${A} l.759-782: min(max(a, min(b, c)), max(b, c)) handles b > c`, inSigs: { a: sig, b: sig, c: sig }, outSigs: { value: sig },
      covers: [B("clamp-reversed-bounds")], label: ["math/clamp", `${sig} b > c`],
      rows: rows.map(([a, b, c]) => ({ in: { a, b, c }, out: { value: sig === "int" ? I.clamp(a as number, b as number, c as number) : ref.R.clamp(a, b, c) }, cmp: sig === "int" ? undefined : { zeroSign: true } }))
    });
  return [
    ss("float", [[1, 0, 0.25], [1, 0, 0.75], [1, 0, 2], [1, 0, -1], [3, 1, 2], [1, 1, 0], [1, 1, 2], [1, 1, 1], [INF, 0, 1], [0, -INF, -1]]),
    ss("float3", [[[1, 3, 0], [0, 1, 5], [0.25, 2.5, 1]], [[2, 2, 2], [2, 2, 2], [1, 2, 3]]]),
    cl("float", [[5, 3, 1], [0, 3, 1], [2, 3, 1], [-1, 1, -1], [NAN, 3, 1], [1, NAN, 3], [0, 0, -0], [-0, 0, 0]]),
    cl("float3", [[[5, 0, 2], [3, 3, 3], [1, -1, 3]], [[-5, 9, 2], [3, 3, 3], [1, -1, 3]]]),
    cl("int", [[5, 3, 1], [0, 3, 1], [2, 3, 1], [-7, -2, -9], [-2147483648, 2147483647, -2147483648]])
  ];
}

// ---- invalid durations (flow) -------------------------------------------------------------------------------------------------
function durationCells(): CellDef[] {
  const cov = (op: string) => [N(op), B("invalid-duration-err")];
  const rowsOf = [NAN, INF, -1];
  const mk = (op: string, id: string, label: string, spec: string, build: (g: G, ctx: SubCtx) => Src[]): CellDef => ({ id, label: ["invalid duration", label], covers: cov(op), spec, emit(ctx) { ctx.duration = 0.4; const rows = build(ctx.g, ctx); ctx.finish(ctx.g.and(rows), rows); } });
  const errCounter = (g: G, v: number, digit: number): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: g.val("math/add", { a: g.get(v), b: g.i(digit) }) } });
  return [
    mk("flow/setDelay", "flow/setDelay#invalid-duration", "setDelay", `${A} l.3633-3640: NaN, infinite or negative duration -> err, never done`, (g, ctx) => {
      const log = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      rowsOf.forEach((d, k) => {
        const n = g.tag(g.node("flow/setDelay", { values: { duration: g.f(d) } }), "flow/setDelay#invalid-duration");
        g.link(s0, String(k).padStart(2, "0"), n);
        g.link(n, "err", errCounter(g, log, 1));
        g.link(n, "done", errCounter(g, log, 100));
      });
      // a valid delay of 0.2 s ends the cell: no done flow of an invalid delay may have fired by then
      const wait = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      g.link(s0, "03", wait);
      ctx.setTails([{ node: wait, socket: "done" }]);
      return [g.eq(g.get(log), g.i(3))];
    }),
    mk("flow/throttle", "flow/throttle#invalid-duration", "throttle", `${A} l.3575, 3589: NaN, infinite or negative duration -> err, never out`, (g, ctx) => {
      const log = g.variable("int", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      rowsOf.forEach((d, k) => {
        const n = g.tag(g.node("flow/throttle", { values: { duration: g.f(d) } }), "flow/throttle#invalid-duration");
        g.link(s0, String(k).padStart(2, "0"), n);
        g.link(n, "err", errCounter(g, log, 1));
        g.link(n, "out", errCounter(g, log, 100));
      });
      ctx.setTails([{ node: s0, socket: "03" }]);
      return [g.eq(g.get(log), g.i(3))];
    }),
    mk("variable/interpolate", "variable/interpolate#invalid-duration", "interpolate", `${A} l.3830-3834: NaN, infinite or negative duration -> err, the variable is not interpolated`, (g, ctx) => {
      const log = g.variable("int", 0), v = g.variable("float", 0);
      const s0 = g.node("flow/sequence");
      ctx.step(s0, "in", null);
      rowsOf.forEach((d, k) => {
        const n = g.tag(g.node("variable/interpolate", { config: { variable: v, useSlerp: false }, values: { value: g.f(1), duration: g.f(d), p1: g.vec("float2", [0, 0]), p2: g.vec("float2", [1, 1]) } }), "variable/interpolate#invalid-duration");
        g.link(s0, String(k).padStart(2, "0"), n);
        g.link(n, "err", errCounter(g, log, 1));
        g.link(n, "done", errCounter(g, log, 100));
      });
      ctx.setTails([{ node: s0, socket: "03" }]);
      return [g.eq(g.get(log), g.i(3)), matches(g, "float", g.get(v), 0)];
    })
  ];
}

export function degenerateCells(): CellDef[] {
  return [...quatFromDirectionsCells(), ...quatToAxisAngleCells(), ...slerpCells(), ...upForwardCells(), ...decomposeCells(), ...normalizeCells(), ...inverseCells(), ...orderCells(), ...durationCells()];
}
void floatMatches;
void SIG_LEN;
