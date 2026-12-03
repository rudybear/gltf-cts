/**
 * In-graph comparison of a computed value with the spec-derived expected value. The graph itself decides pass / fail, so a
 * renderer that does not run the graph, or runs it wrongly, cannot show a green check.
 *
 * Comparison methods (all built from core math nodes, documented in docs/interactivity.md):
 *  - `int` / `bool`:  `math/eq` (exact).
 *  - `float` exact:   finite non-zero -> `math/eq`; NaN -> `math/isNaN`; +-Infinity -> `math/eq` with an Inf node; zero with
 *                     `zeroSign` -> `math/eq(x, 0)` AND `math/eq(1 / x, +-Infinity)` (distinguishes +0 from -0; used only where
 *                     the spec mandates the sign of zero).
 *  - `float` approx:  `abs(x - e) <= tol` via `math/sub`, `math/abs`, `math/le`, with tol = max(rel * |e|, absFloor) computed at
 *                     generation time. Used only where the spec says "implementation-defined approximation" (transcendental
 *                     functions, matrix inverse, OkLab); rel defaults to 1e-9, which still separates binary64 from binary32
 *                     (relative error ~6e-8).
 *  - vectors / matrices: `math/extractN` and the scalar comparison of every component.
 */
import type { GraphBuilder, Sig, Src } from "./graph";
import { SIG_LEN } from "./graph";
import type { V } from "./ref";

export interface CmpOpts {
  /** Compare with a relative tolerance instead of exactly (spec: "implementation-defined approximation"). */
  rel?: number;
  /** Absolute tolerance floor used with `rel` (default 1e-12). */
  absFloor?: number;
  /** The sign of a zero result is mandated by the spec: distinguish +0 and -0. */
  zeroSign?: boolean;
}

/** bool: does the float value `v` equal `expected`? */
export function floatMatches(g: GraphBuilder, v: Src, expected: number, o: CmpOpts = {}): Src {
  if (Number.isNaN(expected)) return g.val("math/isNaN", { a: v });
  if (!Number.isFinite(expected)) return g.eq(v, g.f(expected));
  if (o.rel !== undefined && expected !== 0) {
    const tol = Math.max(o.rel * Math.abs(expected), o.absFloor ?? 1e-12);
    const diff = g.val("math/abs", { a: g.val("math/sub", { a: v, b: g.f(expected) }) });
    return g.val("math/le", { a: diff, b: g.f(tol) });
  }
  if (o.rel !== undefined) {
    const diff = g.val("math/abs", { a: v });
    return g.val("math/le", { a: diff, b: g.f(o.absFloor ?? 1e-12) });
  }
  const same = g.eq(v, g.f(expected));
  if (expected === 0 && o.zeroSign) {
    const inv = g.val("math/div", { a: g.f(1), b: v });
    return g.and([same, g.eq(inv, g.f(Object.is(expected, -0) ? -Infinity : Infinity))]);
  }
  return same;
}

/** The component sockets of a vector / matrix value (math/extractN), or the value itself for a scalar. */
export function components(g: GraphBuilder, sig: Sig, v: Src): Src[] {
  const n = SIG_LEN[sig];
  if (n === 1) return [v];
  const op = ({ float2: "math/extract2", float3: "math/extract3", float4: "math/extract4", float2x2: "math/extract2x2", float3x3: "math/extract3x3", float4x4: "math/extract4x4" } as Record<string, string>)[sig];
  const e = g.node(op, { values: { a: v } });
  return Array.from({ length: n }, (_, k) => g.out(e, String(k)));
}

/** bool: does the value `v` of type `sig` equal `expected` (flat component list for vectors / matrices)? */
export function matches(g: GraphBuilder, sig: Sig, v: Src, expected: V, o: CmpOpts = {}): Src {
  if (sig === "bool") return g.eq(v, g.b(expected as boolean));
  if (sig === "int") return g.eq(v, g.i(expected as number));
  if (sig === "ref") return g.val("ref/eq", { a: v, b: g.nullRef() });
  const exp = Array.isArray(expected) ? expected : [expected as number];
  const comps = components(g, sig, v);
  return g.and(comps.map((c, k) => floatMatches(g, c, exp[k], o)));
}
