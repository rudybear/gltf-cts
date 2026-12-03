/**
 * Table-driven math / type cells: one cell per (operation, overload), each with several value rows whose expected values come from
 * the independent reference implementation (ref.ts). Coverage ids: `KHR_interactivity/node:<op>` and `KHR_interactivity/node:<op>#<overload>`
 * where `<overload>` is the type signature of the first input value socket (the output type for the nullary constants / combine ops).
 */
import { matches, type CmpOpts } from "./check";
import { FLOAT_MAT, FLOAT_VEC, SIG_LEN, type Sig, type Src } from "./graph";
import type { CellDef, SubCtx } from "./asset";
import * as ref from "./ref";
import { C, I, R, type V } from "./ref";

export interface Row {
  in: Record<string, V>;
  out: Record<string, V>;
  cmp?: CmpOpts;
  /** Additional acceptable values per output socket (quaternion double cover, +-identity). */
  alts?: Record<string, V[]>;
}
export interface MathSpec {
  op: string;
  overload: string;
  spec: string;
  inSigs: Record<string, Sig>;
  outSigs: Record<string, Sig>;
  rows: Row[];
  config?: Record<string, number | boolean | string | (number | boolean | string)[]>;
  /** Extra coverage ids (config names ...). */
  covers?: string[];
  label?: string[];
}

const node = (id: string) => `KHR_interactivity/node:${id}`;

/** The cell of a spec: every row builds the node with constant inputs and checks every output socket. */
export function mathCell(s: MathSpec): CellDef {
  const id = `${s.op}#${s.overload}`;
  return {
    id,
    label: s.label ?? [s.op, s.overload],
    covers: [node(s.op), node(id), ...(s.covers ?? [])],
    spec: s.spec,
    emit(ctx: SubCtx) {
      const g = ctx.g;
      const rows: Src[] = s.rows.map((row) => {
        const values: Record<string, Src> = {};
        for (const [k, sig] of Object.entries(s.inSigs)) values[k] = g.konst(sig, row.in[k]);
        const n = g.tag(g.node(s.op, { values, config: s.config }), id);
        const checks = Object.entries(s.outSigs).map(([k, sig]) => {
          const sock = g.out(n, k);
          const alts = row.alts?.[k];
          const mains = matches(g, sig, sock, row.out[k], row.cmp);
          if (!alts) return mains;
          return alts.reduce((acc, alt) => g.val("math/or", { a: acc, b: matches(g, sig, sock, alt, row.cmp) }), mains);
        });
        return g.and(checks);
      });
      ctx.finish(g.and(rows), rows);
    }
  };
}

// ---- value pools -------------------------------------------------------------------
const NAN = NaN, INF = Infinity;
const P_ROUND = [0, 0.4, 0.5, 1.5, 2.5, -0.3, -0.5, -1.5, -2.5, 3.7, -3.7, 0.49999999999999994, 4503599627370497.5 - 0.5, INF, -INF, NAN];
const P_GEN = [0, 1, -1, 0.5, -0.5, 2.5, -2.5, 3.7, -3.7, 1e300, -1e-300, INF, -INF, NAN];
const P_SMALL = [0, 0.25, -0.25, 0.5, 1, -1, 2, -2, 0.75, 10, -10];
const P_TRIG = [0, 0.5, -0.5, 1, 2, 3.14159, -4, 10, 100, INF, NAN];
const P_UNIT = [0, 0.25, -0.25, 0.5, -0.5, 0.9, -0.9, 1, -1, 1.5, NAN];
const P_POS = [0, 0.5, 1, 2, 10, 1e-3, 123.456, 1e10, INF, -1, NAN];
const P_HYP = [0, 0.5, -0.5, 1, -1, 3, -3, 10, INF, -INF, NAN];
const P_ACOSH = [0.5, 1, 1.5, 2, 10, 100, INF, NAN];
const P_ATANH = [0, 0.5, -0.5, 0.9, -0.9, 1, -1, 2, NAN];
const P_POW_B = [2, 0.5, -1, 3, 0, 10, 2, 0.5];
const P_POW_A = [2, 9, 4, -2, 0, NAN, 1.5, 100];

type Pool = number[];
const cyc = (pool: Pool, start: number, n: number): number[] => Array.from({ length: n }, (_, k) => pool[(start + k) % pool.length]);
/** Rows of `arity` operands for sig: scalars use every pool value (first `maxRows`), vectors / matrices a rotating window. */
function operands(sig: Sig, pools: Pool[], maxRows: number, vecRows = 3): number[][][] {
  const n = SIG_LEN[sig];
  if (sig === "float") {
    const len = Math.max(...pools.map((p) => p.length));
    return Array.from({ length: Math.min(len, maxRows) }, (_, i) => pools.map((p, k) => [p[(i + k * 3) % p.length]]));
  }
  const rows = sig === "float4x4" ? 2 : vecRows;
  return Array.from({ length: rows }, (_, r) => pools.map((p, k) => cyc(p, r * 3 + k * 2, n)));
}

const comp = (sig: Sig, x: number[]): V => (sig === "float" ? x[0] : x);

// ---- float families -----------------------------------------------------------------------------
function floatUnary(op: string, fn: (a: number | number[]) => V, pool: Pool, sigs: Sig[], spec: string, cmp?: CmpOpts, zeroRows?: (sig: Sig) => Row[]): MathSpec[] {
  return sigs.map((sig) => ({
    op, overload: sig, spec, inSigs: { a: sig }, outSigs: { value: sig },
    rows: [
      ...operands(sig, [pool], 14).map(([a]) => ({ in: { a: comp(sig, a) }, out: { value: fn(comp(sig, a) as number | number[]) }, cmp })),
      ...(zeroRows?.(sig) ?? [])
    ]
  }));
}
function floatBinary(op: string, fn: (a: number | number[], b: number | number[]) => V, pa: Pool, pb: Pool, sigs: Sig[], spec: string, cmp?: CmpOpts, extra?: (sig: Sig) => Row[]): MathSpec[] {
  return sigs.map((sig) => ({
    op, overload: sig, spec, inSigs: { a: sig, b: sig }, outSigs: { value: sig },
    rows: [
      ...operands(sig, [pa, pb], 14).map(([a, b]) => ({ in: { a: comp(sig, a), b: comp(sig, b) }, out: { value: fn(comp(sig, a) as number | number[], comp(sig, b) as number | number[]) }, cmp })),
      ...(extra?.(sig) ?? [])
    ]
  }));
}
function floatTernary(op: string, fn: (a: number | number[], b: number | number[], c: number | number[]) => V, pools: [Pool, Pool, Pool], sigs: Sig[], spec: string, cmp?: CmpOpts): MathSpec[] {
  return sigs.map((sig) => ({
    op, overload: sig, spec, inSigs: { a: sig, b: sig, c: sig }, outSigs: { value: sig },
    rows: operands(sig, pools, 12).map(([a, b, c]) => ({ in: { a: comp(sig, a), b: comp(sig, b), c: comp(sig, c) }, out: { value: fn(comp(sig, a) as number | number[], comp(sig, b) as number | number[], comp(sig, c) as number | number[]) }, cmp }))
  }));
}
const z = (sig: Sig, x: number): number | number[] => (sig === "float" ? x : Array(SIG_LEN[sig]).fill(x));
const ZS: CmpOpts = { zeroSign: true };
const APPROX: CmpOpts = { rel: 1e-9 };
const ALL_F: Sig[] = [...FLOAT_VEC, ...FLOAT_MAT];

export function floatSpecs(): MathSpec[] {
  const out: MathSpec[] = [];
  const A = "Specification.adoc l.470-851";
  out.push(...floatUnary("math/abs", R.abs, P_GEN, ALL_F, `${A} (abs l.476)`, undefined, (sig) => [{ in: { a: z(sig, -0) }, out: { value: z(sig, 0) }, cmp: ZS }]));
  out.push(...floatUnary("math/sign", R.sign, P_GEN, ALL_F, `${A} (sign l.493)`, undefined, (sig) => [{ in: { a: z(sig, -0) }, out: { value: z(sig, -0) }, cmp: ZS }, { in: { a: z(sig, 0) }, out: { value: z(sig, 0) }, cmp: ZS }]));
  out.push(...floatUnary("math/trunc", R.trunc, P_ROUND, ALL_F, `${A} (trunc l.510)`));
  out.push(...floatUnary("math/floor", R.floor, P_ROUND, ALL_F, `${A} (floor l.525)`));
  out.push(...floatUnary("math/ceil", R.ceil, P_ROUND, ALL_F, `${A} (ceil l.540)`));
  out.push(...floatUnary("math/round", R.round, P_ROUND, ALL_F, `${A} (round l.555-580: half-way away from zero, (-0.5, 0) -> -0)`, undefined, (sig) => [{ in: { a: z(sig, -0.3) }, out: { value: z(sig, -0) }, cmp: ZS }, { in: { a: z(sig, -0.5) }, out: { value: z(sig, -1) } }]));
  out.push(...floatUnary("math/fract", R.fract, P_ROUND, ALL_F, `${A} (fract l.582)`));
  out.push(...floatUnary("math/neg", R.neg, P_GEN, ALL_F, `${A} (neg l.595)`, undefined, (sig) => [{ in: { a: z(sig, 0) }, out: { value: z(sig, -0) }, cmp: ZS }]));
  out.push(...floatBinary("math/add", R.add, P_GEN, P_SMALL, ALL_F, `${A} (add l.608)`));
  out.push(...floatBinary("math/sub", R.sub, P_GEN, P_SMALL, ALL_F, `${A} (sub l.623)`));
  out.push(...floatBinary("math/mul", R.mul, P_GEN, P_SMALL, ALL_F, `${A} (mul l.638; per-element for matrices)`));
  out.push(...floatBinary("math/div", R.div, P_GEN, P_SMALL, ALL_F, `${A} (div l.661)`));
  out.push(...floatBinary("math/rem", R.rem, [5.5, -5.5, 5.5, -5.5, INF, 5, NAN, 7, 0.75, 1e300], [2, 2, -2, -2, 3, INF, 2, 0, -0.5, 3], ALL_F, `${A} (rem l.676-703: NaN if a infinite or b zero; a if b infinite; sign of dividend)`));
  out.push(...floatBinary("math/min", R.min, P_GEN, [1, -1, 0.5, NAN, 0, 2.5, -INF, 3], ALL_F, `${A} (min l.705; -0 < +0)`, undefined, (sig) => [{ in: { a: z(sig, 0), b: z(sig, -0) }, out: { value: z(sig, -0) }, cmp: ZS }, { in: { a: z(sig, -0), b: z(sig, 0) }, out: { value: z(sig, -0) }, cmp: ZS }]));
  out.push(...floatBinary("math/max", R.max, P_GEN, [1, -1, 0.5, NAN, 0, 2.5, -INF, 3], ALL_F, `${A} (max l.732; -0 < +0)`, undefined, (sig) => [{ in: { a: z(sig, 0), b: z(sig, -0) }, out: { value: z(sig, 0) }, cmp: ZS }, { in: { a: z(sig, -0), b: z(sig, 0) }, out: { value: z(sig, 0) }, cmp: ZS }]));
  out.push(...floatTernary("math/clamp", R.clamp, [P_GEN, [0, -1, 5, 1, 0.5, 2, 1, -3], [1, 1, -5, 2, NAN, 0, 0.5, 3]], ALL_F, `${A} (clamp l.759; b may exceed c)`));
  out.push(...floatUnary("math/saturate", R.saturate, P_GEN, ALL_F, `${A} (saturate l.784)`));
  out.push(...floatTernary("math/mix", R.mix, [P_GEN, P_SMALL, [0, 1, 0.5, 0.25, -1, 2, 0.75, 0.1]], ALL_F, `${A} (mix l.799: (1 - c) * a + c * b)`));
  out.push(...floatTernary("math/smoothStep", R.smoothStep, [[0, 0, 1, 2, 1, 0, 0, NAN], [1, 1, 0, 2, 3, 4, 1, 1], [0.5, 2, 0.25, 2, 0.5, 1, -1, 0.5]], FLOAT_VEC, `${A} (smoothStep l.816: edges may be reversed or equal)`, APPROX));
  // comparisons
  const cmpF = (op: string, fn: (a: number, b: number) => boolean, spec: string): MathSpec[] => {
    const pairs: [number, number][] = [[1, 2], [2, 1], [1, 1], [0, -0], [-0, 0], [NAN, 1], [1, NAN], [NAN, NAN], [INF, INF], [-INF, INF], [1e300, 1e300]];
    return [{ op, overload: "float", spec, inSigs: { a: "float", b: "float" }, outSigs: { value: "bool" }, rows: pairs.map(([a, b]) => ({ in: { a, b }, out: { value: fn(a, b) } })) }];
  };
  out.push(...cmpF("math/lt", (a, b) => a < b, "Specification.adoc l.873 (NaN -> false, -0 == +0 l.855)"));
  out.push(...cmpF("math/le", (a, b) => a <= b, "Specification.adoc l.885"));
  out.push(...cmpF("math/gt", (a, b) => a > b, "Specification.adoc l.897"));
  out.push(...cmpF("math/ge", (a, b) => a >= b, "Specification.adoc l.909"));
  for (const sig of ALL_F) {
    const rows: Row[] = [];
    const base = sig === "float" ? [[1], [0], [NAN], [INF], [-0]] : [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].slice(0, SIG_LEN[sig])];
    for (const a of base) {
      const b1 = [...a];
      const b2 = [...a];
      b2[b2.length - 1] += 1;
      const b3 = [...a];
      b3[0] = NAN;
      for (const b of sig === "float" ? [b1] : [b1, b2, b3]) rows.push({ in: { a: comp(sig, a), b: comp(sig, b) }, out: { value: a.every((x, i) => x === b[i]) } });
    }
    if (sig === "float") rows.push({ in: { a: 0, b: -0 }, out: { value: true } }, { in: { a: NAN, b: NAN }, out: { value: false } }, { in: { a: INF, b: -INF }, out: { value: false } });
    out.push({ op: "math/eq", overload: sig, spec: "Specification.adoc l.859 (NaN -> false; per-component for vectors)", inSigs: { a: sig, b: sig }, outSigs: { value: "bool" }, rows });
  }
  // special
  out.push({ op: "math/isNaN", overload: "float", spec: "Specification.adoc l.923", inSigs: { a: "float" }, outSigs: { value: "bool" }, rows: [NAN, 0, 1, INF, -INF].map((a) => ({ in: { a }, out: { value: Number.isNaN(a) } })) });
  out.push({ op: "math/isInf", overload: "float", spec: "Specification.adoc l.934", inSigs: { a: "float" }, outSigs: { value: "bool" }, rows: [INF, -INF, 0, 1e308, NAN].map((a) => ({ in: { a }, out: { value: !Number.isFinite(a) && !Number.isNaN(a) } })) });
  return out;
}

export function trigSpecs(): MathSpec[] {
  const out: MathSpec[] = [];
  const A = "Specification.adoc l.1091-1475";
  const U = (op: string, fn: (a: number | number[]) => V, pool: Pool, spec: string, extra?: (sig: Sig) => Row[]) => out.push(...floatUnary(op, fn, pool, FLOAT_VEC, `${A} (${spec})`, APPROX, extra));
  U("math/rad", R.rad, P_GEN.filter((x) => Number.isFinite(x)).concat([180, 90, 360]), "rad l.1099");
  U("math/deg", R.deg, [0, Math.PI, Math.PI / 2, -Math.PI, 1, 2 * Math.PI, 0.5], "deg l.1110");
  U("math/sin", R.sin, P_TRIG, "sin l.1121", (sig) => [{ in: { a: z(sig, -0) }, out: { value: z(sig, -0) }, cmp: ZS }]);
  U("math/cos", R.cos, P_TRIG, "cos l.1136");
  U("math/tan", R.tan, P_TRIG, "tan l.1151", (sig) => [{ in: { a: z(sig, -0) }, out: { value: z(sig, -0) }, cmp: ZS }]);
  U("math/asin", R.asin, P_UNIT, "asin l.1173");
  U("math/acos", R.acos, P_UNIT, "acos l.1188");
  U("math/atan", R.atan, [0, 0.5, -0.5, 1, 10, INF, -INF, NAN], "atan l.1203");
  out.push(...floatBinary("math/atan2", R.atan2, [0, 1, -1, 0, 0, -0, 1, INF, NAN, -1], [1, 1, 1, -1, 0, -1, 0, INF, 1, -1], FLOAT_VEC, `${A} (atan2 l.1224; IEEE special cases)`, APPROX));
  U("math/sinh", R.sinh, P_HYP, "sinh l.1254");
  U("math/cosh", R.cosh, P_HYP, "cosh l.1269");
  U("math/tanh", R.tanh, P_HYP, "tanh l.1284");
  U("math/asinh", R.asinh, P_HYP, "asinh l.1299");
  U("math/acosh", R.acosh, P_ACOSH, "acosh l.1314");
  U("math/atanh", R.atanh, P_ATANH, "atanh l.1330");
  U("math/exp", R.exp, [0, 1, -1, 2.5, 10, -INF, INF, NAN], "exp l.1352");
  U("math/log", R.log, P_POS, "log l.1368");
  U("math/log2", R.log2, [0, 1, 2, 8, 0.5, 10, INF, -1, NAN], "log2 l.1385");
  U("math/log10", R.log10, [0, 1, 10, 1000, 0.1, 5, INF, -1, NAN], "log10 l.1402");
  U("math/sqrt", R.sqrt, [0, 1, 4, 2, 0.25, INF, -1, NAN, 1e300], "sqrt l.1419");
  U("math/cbrt", R.cbrt, [0, 1, 8, -8, 27, 2, INF, -INF, NAN], "cbrt l.1435");
  out.push(...floatBinary("math/pow", R.pow, P_POW_A, P_POW_B, FLOAT_VEC, `${A} (pow l.1450-1475: NaN^0 = 1, (+-1)^(+-Inf) and (+-1)^NaN are NaN)`, APPROX, (sig) => [
    { in: { a: z(sig, NAN), b: z(sig, 0) }, out: { value: z(sig, 1) } },
    { in: { a: z(sig, 1), b: z(sig, INF) }, out: { value: z(sig, NAN) } },
    { in: { a: z(sig, -1), b: z(sig, -INF) }, out: { value: z(sig, NAN) } },
    { in: { a: z(sig, 1), b: z(sig, NAN) }, out: { value: z(sig, NAN) } }
  ]));
  return out;
}

const v3 = (a: number, b: number, c: number) => [a, b, c];
export function vectorSpecs(): MathSpec[] {
  const A = "Specification.adoc l.1477-1747";
  const out: MathSpec[] = [];
  const len = (a: number[]) => ref.vlength(a);
  const lenRows: [Sig, number[]][] = [["float", [-3]], ["float2", [3, 4]], ["float2", [0, 0]], ["float2", [INF, NAN]], ["float2", [NAN, 1]], ["float2", [-0, 0]], ["float3", [1, 2, 2]], ["float3", [1e200, 1e200, 1e200]], ["float4", [1, 1, 1, 1]]];
  for (const sig of FLOAT_VEC)
    out.push({ op: "math/length", overload: sig, spec: `${A} (length l.1481: Infinity beats NaN; hypot)`, inSigs: { a: sig }, outSigs: { value: "float" }, rows: lenRows.filter(([s]) => s === sig).map(([, a]) => ({ in: { a: comp(sig, a) }, out: { value: len(a) }, cmp: APPROX })) });
  const nrm: [Sig, number[]][] = [["float", [5]], ["float", [-2]], ["float", [0]], ["float2", [3, 4]], ["float2", [0, 0]], ["float2", [NAN, 1]], ["float2", [INF, 1]], ["float3", [0, 3, 4]], ["float3", [0, 0, 0]], ["float4", [1, 1, 1, 1]], ["float4", [0, 0, 0, 0]], ["float4", [1e-200, 0, 0, 0]]];
  for (const sig of FLOAT_VEC)
    out.push({ op: "math/normalize", overload: sig, spec: `${A} (normalize l.1522-1546: zero / NaN / infinite length -> zero vector and isValid false)`, inSigs: { a: sig }, outSigs: { value: sig, isValid: "bool" }, rows: nrm.filter(([s]) => s === sig).map(([, a]) => { const r = ref.vnormalize(a); return { in: { a: comp(sig, a) }, out: { value: comp(sig, r.value), isValid: r.isValid }, cmp: APPROX }; }) });
  const dotRows: [Sig, number[], number[]][] = [["float", [3], [4]], ["float", [NAN], [1]], ["float2", [1, 2], [3, 4]], ["float2", [INF, 0], [1, 1]], ["float3", [1, 2, 3], [4, -5, 6]], ["float4", [1, 2, 3, 4], [5, 6, 7, 8]], ["float4", [1, NAN, 0, 0], [0, 0, 1, 1]]];
  for (const sig of FLOAT_VEC) out.push({ op: "math/dot", overload: sig, spec: `${A} (dot l.1548)`, inSigs: { a: sig, b: sig }, outSigs: { value: "float" }, rows: dotRows.filter(([s]) => s === sig).map(([, a, b]) => ({ in: { a: comp(sig, a), b: comp(sig, b) }, out: { value: ref.vdot(a, b) } })) });
  const crossRows = [[[1, 0, 0], [0, 1, 0]], [[1, 2, 3], [4, 5, 6]], [[0, 0, 1], [1, 0, 0]], [[1, 2, 3], [2, 4, 6]], [[NAN, 0, 0], [0, 1, 0]]];
  out.push({ op: "math/cross", overload: "float3", spec: `${A} (cross l.1570)`, inSigs: { a: "float3", b: "float3" }, outSigs: { value: "float3" }, rows: crossRows.map(([a, b]) => ({ in: { a, b }, out: { value: ref.vcross(a, b) } })) });
  out.push({ op: "math/rotate2D", overload: "float2", spec: `${A} (rotate2D l.1584)`, inSigs: { a: "float2", angle: "float" }, outSigs: { value: "float2" }, rows: [[[1, 0], Math.PI / 2], [[2, 3], 1], [[1, 1], -2.5], [[0, 0], 1], [[1, 0], NAN], [[1, 0], INF]].map(([a, ang]) => ({ in: { a: a as number[], angle: ang as number }, out: { value: ref.vrotate2D(a as number[], ang as number) }, cmp: APPROX })) });
  const q90z = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  out.push({ op: "math/rotate3D", overload: "float3", spec: `${A} (rotate3D l.1608: a + 2 (r x (r x a) + w (r x a)))`, inSigs: { a: "float3", rotation: "float4" }, outSigs: { value: "float3" }, rows: [[[1, 0, 0], q90z], [[1, 2, 3], [0, 0, 0, 1]], [[1, 2, 3], [0.5, 0.5, 0.5, 0.5]], [[0, 1, 0], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]], [[1, 0, 0], [NAN, 0, 0, 1]]].map(([a, q]) => ({ in: { a, rotation: q }, out: { value: ref.vrotate3D(a, q) }, cmp: APPROX })) });
  const M2 = [1, 3, 2, 4]; // columns (1,3) and (2,4)
  const M3 = [1, 2, 3, 4, 5, 6, 7, 8, 10];
  const M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
  out.push({ op: "math/transform", overload: "float2", spec: `${A} (transform l.1652; M * v, column-major)`, inSigs: { a: "float2", b: "float2x2" }, outSigs: { value: "float2" }, rows: [{ in: { a: [1, 1], b: M2 }, out: { value: ref.mtransform([1, 1], M2) } }, { in: { a: [2, -1], b: M2 }, out: { value: ref.mtransform([2, -1], M2) } }, { in: { a: [NAN, 1], b: M2 }, out: { value: [NAN, NAN] } }] });
  out.push({ op: "math/transform", overload: "float3", spec: `${A} (transform l.1652)`, inSigs: { a: "float3", b: "float3x3" }, outSigs: { value: "float3" }, rows: [{ in: { a: [1, 2, 3], b: M3 }, out: { value: ref.mtransform([1, 2, 3], M3) } }, { in: { a: [-1, 0.5, 2], b: M3 }, out: { value: ref.mtransform([-1, 0.5, 2], M3) } }] });
  out.push({ op: "math/transform", overload: "float4", spec: `${A} (transform l.1652)`, inSigs: { a: "float4", b: "float4x4" }, outSigs: { value: "float4" }, rows: [{ in: { a: [1, 2, 3, 1], b: M4 }, out: { value: ref.mtransform([1, 2, 3, 1], M4) } }, { in: { a: [1, 2, 3, 0], b: M4 }, out: { value: ref.mtransform([1, 2, 3, 0], M4) } }] });
  out.push({ op: "math/slerp", overload: "float2", spec: `${A} (slerp l.1684)`, inSigs: { a: "float2", b: "float2", c: "float" }, outSigs: { value: "float2" }, rows: [[[1, 0], [0, 1], 0.5], [[2, 0], [0, 4], 0.25], [[1, 0], [0, 1], 0], [[1, 0], [0, 1], 1], [[1, 0], [0, 1], 2]].map(([a, b, c]) => ({ in: { a: a as number[], b: b as number[], c: c as number }, out: { value: ref.vslerp2(a as number[], b as number[], c as number) }, cmp: { rel: 1e-9, absFloor: 1e-12 } })) });
  out.push({ op: "math/slerp", overload: "float3", spec: `${A} (slerp l.1718)`, inSigs: { a: "float3", b: "float3", c: "float" }, outSigs: { value: "float3" }, rows: [[[1, 0, 0], [0, 1, 0], 0.5], [[2, 0, 0], [0, 0, 4], 0.25], [[1, 0, 0], [0, 1, 0], 0], [[1, 0, 0], [0, 1, 0], 1]].map(([a, b, c]) => ({ in: { a: a as number[], b: b as number[], c: c as number }, out: { value: ref.vslerp3(a as number[], b as number[], c as number) }, cmp: { rel: 1e-9, absFloor: 1e-12 } })) });
  void v3;
  return out;
}

export function matrixSpecs(): MathSpec[] {
  const A = "Specification.adoc l.1749-1938";
  const out: MathSpec[] = [];
  const mats: Record<string, number[][]> = {
    float2x2: [[1, 3, 2, 4], [2, 0, 0, 2], [1, 2, 2, 4], [NAN, 0, 0, 1]],
    float3x3: [[1, 2, 3, 4, 5, 6, 7, 8, 10], [2, 0, 0, 0, 3, 0, 0, 0, 4], [1, 2, 3, 2, 4, 6, 3, 6, 9]],
    float4x4: [[1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 4, 5, 6, 1], [2, 1, 0, 0, 1, 3, 1, 0, 0, 1, 4, 1, 0, 0, 1, 5], [1, 2, 3, 4, 2, 4, 6, 8, 1, 0, 0, 1, 0, 1, 1, 0]]
  };
  for (const sig of FLOAT_MAT) {
    const ms = mats[sig];
    out.push({ op: "math/transpose", overload: sig, spec: `${A} (transpose l.1751)`, inSigs: { a: sig }, outSigs: { value: sig }, rows: ms.map((a) => ({ in: { a }, out: { value: ref.mtranspose(a) } })) });
    out.push({ op: "math/determinant", overload: sig, spec: `${A} (determinant l.1766)`, inSigs: { a: sig }, outSigs: { value: "float" }, rows: ms.map((a) => ({ in: { a }, out: { value: ref.mdet(a) }, cmp: { rel: 1e-9, absFloor: 1e-9 } })) });
    out.push({ op: "math/inverse", overload: sig, spec: `${A} (inverse l.1779: singular / NaN -> zero matrix and isValid false; value is an implementation-defined approximation)`, inSigs: { a: sig }, outSigs: { value: sig, isValid: "bool" }, rows: ms.map((a) => { const r = ref.minverse(a); return { in: { a }, out: { value: r.value, isValid: r.isValid }, cmp: { rel: 1e-9, absFloor: 1e-9 } }; }) });
    out.push({ op: "math/matMul", overload: sig, spec: `${A} (matMul l.1801; column-major, not per element)`, inSigs: { a: sig, b: sig }, outSigs: { value: sig }, rows: ms.slice(0, 3).map((a, i) => ({ in: { a, b: ms[(i + 1) % ms.length] }, out: { value: ref.mmul(a, ms[(i + 1) % ms.length]) } })) });
  }
  const qz = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const comps: [number[], number[], number[]][] = [[[1, 2, 3], [0, 0, 0, 1], [1, 1, 1]], [[1, 2, 3], qz, [2, 3, 4]], [[-1, 0, 5], [Math.SQRT1_2, 0, 0, Math.SQRT1_2], [1, 2, 1]]];
  out.push({ op: "math/matCompose", overload: "float4x4", spec: `${A} (matCompose l.1825: T * R * S as printed)`, inSigs: { translation: "float3", rotation: "float4", scale: "float3" }, outSigs: { value: "float4x4" }, rows: comps.map(([t, r, s]) => ({ in: { translation: t, rotation: r, scale: s }, out: { value: ref.mcompose(t, r, s) }, cmp: { rel: 1e-12, absFloor: 1e-15 } })) });
  out.push({ op: "math/matDecompose", overload: "float4x4", spec: `${A} (matDecompose l.1880: inverse of matCompose for positive-determinant, shear-free input; rotation compared up to sign)`, inSigs: { a: "float4x4" }, outSigs: { translation: "float3", rotation: "float4", scale: "float3" }, rows: comps.map(([t, r, s]) => { const m = ref.mcompose(t, r, s); return { in: { a: m }, out: { translation: t, rotation: r, scale: s }, alts: { rotation: [r.map((x) => -x)] }, cmp: { rel: 1e-9, absFloor: 1e-9 } }; }) });
  return out;
}

export function quatSpecs(): MathSpec[] {
  const A = "Specification.adoc l.1940-2274";
  const q1 = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
  const q2 = [0.5, 0.5, 0.5, 0.5];
  const q3 = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const id = [0, 0, 0, 1];
  const AP: CmpOpts = { rel: 1e-9, absFloor: 1e-12 };
  const out: MathSpec[] = [];
  out.push({ op: "math/quatConjugate", overload: "float4", spec: `${A} (conjugate l.1942)`, inSigs: { a: "float4" }, outSigs: { value: "float4" }, rows: [q1, q2, [1, 2, 3, 4]].map((a) => ({ in: { a }, out: { value: ref.qconj(a) } })) });
  out.push({ op: "math/quatMul", overload: "float4", spec: `${A} (quatMul l.1973)`, inSigs: { a: "float4", b: "float4" }, outSigs: { value: "float4" }, rows: [[q1, q3], [q3, q1], [q2, q2], [id, q1]].map(([a, b]) => ({ in: { a, b }, out: { value: ref.qmul(a, b) }, cmp: AP })) });
  out.push({ op: "math/quatAngleBetween", overload: "float4", spec: `${A} (angle l.2002: 2 acos(dot))`, inSigs: { a: "float4", b: "float4" }, outSigs: { value: "float" }, rows: [[id, q1], [q2, q2], [q1, q3], [id, q2], [id, id]].map(([a, b]) => ({ in: { a, b }, out: { value: ref.qangle(a, b) }, cmp: AP })) });
  out.push({ op: "math/quatFromAxisAngle", overload: "float3", spec: `${A} (l.2039)`, inSigs: { axis: "float3", angle: "float" }, outSigs: { value: "float4" }, rows: [[[0, 0, 1], Math.PI / 2], [[1, 0, 0], 1], [[0, 1, 0], -2], [[0, 0, 1], 0]].map(([axis, angle]) => ({ in: { axis: axis as number[], angle: angle as number }, out: { value: ref.qfromAxisAngle(axis as number[], angle as number) }, cmp: AP })) });
  out.push({ op: "math/quatToAxisAngle", overload: "float4", spec: `${A} (l.2074: |w| ~ 1 -> angle 0 and an axis-aligned axis)`, inSigs: { a: "float4" }, outSigs: { axis: "float3", angle: "float" }, rows: [q1, q3, [0.5, 0.5, 0.5, 0.5]].map((a) => { const r = ref.qtoAxisAngle(a); return { in: { a }, out: { axis: r.axis, angle: r.angle }, cmp: AP }; }) });
  out.push({ op: "math/quatFromDirections", overload: "float3", spec: `${A} (l.2114: generic case only; the parallel / opposite cases leave the axis implementation-defined)`, inSigs: { a: "float3", b: "float3" }, outSigs: { value: "float4" }, rows: [[[1, 0, 0], [0, 1, 0]], [[0, 0, 1], [1, 0, 0]], [[1, 0, 0], [Math.SQRT1_2, Math.SQRT1_2, 0]]].map(([a, b]) => ({ in: { a, b }, out: { value: ref.qfromDirections(a, b) }, cmp: AP })) });
  out.push({ op: "math/quatFromUpForward", overload: "float3", spec: `${A} (l.2160; compared up to q / -q)`, inSigs: { up: "float3", forward: "float3" }, outSigs: { value: "float4" }, rows: [[[0, 1, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0]], [[0, 1, 0], [1, 0, 0]]].map(([up, forward]) => { const q = ref.qfromUpForward(up, forward); return { in: { up, forward }, out: { value: q }, alts: { value: [q.map((x) => -x)] }, cmp: AP }; }) });
  for (const order of ["xyz", "xzy", "yxz", "yzx", "zxy", "zyx"])
    out.push({ op: "math/quatFromAngles", overload: `float.order=${order}`, spec: `${A} (l.2201: intrinsic Tait-Bryan, q = q_first * q_second * q_third)`, inSigs: { x: "float", y: "float", z: "float" }, outSigs: { value: "float4" }, config: { order }, covers: [node(`math/quatFromAngles.config:order`)], label: ["math/quatFromAngles", `order=${order}`], rows: [[0.3, 0.5, 0.7], [1, -0.5, 2], [0, 0, 0.9]].map(([x, y, z_]) => { const q = ref.qfromAngles(x, y, z_, order); return { in: { x, y, z: z_ }, out: { value: q }, cmp: AP }; }) });
  out.push({ op: "math/quatSlerp", overload: "float4", spec: `${A} (l.2226: shortest path)`, inSigs: { a: "float4", b: "float4", c: "float" }, outSigs: { value: "float4" }, rows: [[id, q1, 0.5], [q3, q1, 0.25], [id, q1.map((x) => -x), 0.5], [q1, q1, 0.7], [id, q1, 0], [id, q1, 1]].map(([a, b, c]) => ({ in: { a: a as number[], b: b as number[], c: c as number }, out: { value: ref.qslerp(a as number[], b as number[], c as number) }, cmp: AP })) });
  return out;
}

export function swizzleSpecs(): MathSpec[] {
  const A = "Specification.adoc l.2276-2452";
  const out: MathSpec[] = [];
  const names = "abcdefghijklmnop";
  for (const [sig, suffix] of [["float2", "2"], ["float3", "3"], ["float4", "4"], ["float2x2", "2x2"], ["float3x3", "3x3"], ["float4x4", "4x4"]] as [Sig, string][]) {
    const n = SIG_LEN[sig];
    const inSigs: Record<string, Sig> = {};
    for (let k = 0; k < n; k++) inSigs[names[k]] = "float";
    const vals = [Array.from({ length: n }, (_, k) => k + 1), Array.from({ length: n }, (_, k) => (k % 2 ? -k : k) / 4)];
    out.push({ op: `math/combine${suffix}`, overload: sig, spec: `${A} (combine l.2278; matrix elements column-major: a = c0r0, b = c0r1, ...)`, inSigs, outSigs: { value: sig }, rows: vals.map((v) => ({ in: Object.fromEntries(v.map((x, k) => [names[k], x])), out: { value: v } })) });
    const outSigs: Record<string, Sig> = {};
    for (let k = 0; k < n; k++) outSigs[String(k)] = "float";
    out.push({ op: `math/extract${suffix}`, overload: sig, spec: `${A} (extract l.2366)`, inSigs: { a: sig }, outSigs, rows: vals.map((v) => ({ in: { a: v }, out: Object.fromEntries(v.map((x, k) => [String(k), x])) })) });
  }
  return out;
}

const I32 = [0, 1, -1, 2, -2, 7, -7, 100, 2147483647, -2147483648, 65536, -65535];
const pairs: [number, number][] = [[7, 2], [-7, 2], [7, -2], [-7, -2], [0, 5], [5, 0], [-5, 0], [2147483647, 1], [-2147483648, -1], [-2147483648, 1], [2147483647, 2147483647], [65536, 65536], [123456789, 987654321], [-1, 2147483647]];
export function intSpecs(): MathSpec[] {
  const A = "Specification.adoc l.2454-2915";
  const out: MathSpec[] = [];
  const u = (op: string, fn: (a: number) => number, spec: string, pool = I32) => out.push({ op, overload: "int", spec: `${A} (${spec})`, inSigs: { a: "int" }, outSigs: { value: "int" }, rows: pool.map((a) => ({ in: { a }, out: { value: fn(a) } })) });
  const b = (op: string, fn: (a: number, c: number) => number | boolean, spec: string, ps = pairs, outSig: Sig = "int") => out.push({ op, overload: "int", spec: `${A} (${spec})`, inSigs: { a: "int", b: "int" }, outSigs: { value: outSig }, rows: ps.map(([a, c]) => ({ in: { a, b: c }, out: { value: fn(a, c) } })) });
  u("math/abs", I.abs, "abs l.2458: abs(INT_MIN) = INT_MIN");
  u("math/sign", I.sign, "sign l.2484");
  u("math/neg", I.neg, "neg l.2499: neg(INT_MIN) = INT_MIN");
  b("math/add", I.add, "add l.2522: wraps");
  b("math/sub", I.sub, "sub l.2551: wraps", [...pairs, [-2147483648, 1]]);
  b("math/mul", I.mul, "mul l.2580: wraps");
  b("math/div", I.div, "div l.2611: truncates toward zero; x / 0 = 0; INT_MIN / -1 = INT_MIN");
  b("math/rem", I.rem, "rem l.2644: sign of the dividend; x % 0 = 0");
  b("math/min", I.min, "min l.2669");
  b("math/max", I.max, "max l.2681");
  out.push({ op: "math/clamp", overload: "int", spec: `${A} (clamp l.2693)`, inSigs: { a: "int", b: "int", c: "int" }, outSigs: { value: "int" }, rows: [[5, 0, 10], [-5, 0, 10], [50, 0, 10], [5, 10, 0], [-2147483648, 2147483647, -2147483648]].map(([a, bb, c]) => ({ in: { a, b: bb, c }, out: { value: I.clamp(a, bb, c) } })) });
  b("math/eq", (a, c) => a === c, "eq l.2718", pairs, "bool");
  b("math/lt", (a, c) => a < c, "lt l.2730", pairs, "bool");
  b("math/le", (a, c) => a <= c, "le l.2742", pairs, "bool");
  b("math/gt", (a, c) => a > c, "gt l.2754", pairs, "bool");
  b("math/ge", (a, c) => a >= c, "ge l.2766", pairs, "bool");
  u("math/not", I.not, "not l.2782", I32);
  const bits: [number, number][] = [[0b1100, 0b1010], [-1, 0x0f0f], [-2147483648, -1], [0, 0], [0x7fffffff, 1]];
  b("math/and", I.and, "and l.2793", bits);
  b("math/or", I.or, "or l.2805", bits);
  b("math/xor", I.xor, "xor l.2817", bits);
  const sh: [number, number][] = [[1, 0], [1, 1], [1, 31], [1, 32], [1, 33], [-1, 1], [-8, 1], [-2147483648, 31], [-2147483648, 32], [5, -1], [5, 31 + 32], [0x12345678, 8], [3, 30]];
  b("math/asr", I.asr, "asr l.2829: only the low 5 bits of the count; sign propagates", sh);
  b("math/lsl", I.lsl, "lsl l.2843: only the low 5 bits of the count; wraps to int32", sh);
  u("math/clz", I.clz, "clz l.2857: 32 for 0, 0 for negative", [0, 1, 2, 255, 65536, -1, -2147483648, 2147483647]);
  u("math/ctz", I.ctz, "ctz l.2880: 32 for 0", [0, 1, 2, 8, 12, -1, -2147483648, 2147483647, 65536]);
  u("math/popcnt", I.popcnt, "popcnt l.2903: 0 for 0, 32 for -1", [0, 1, 255, -1, 0x55555555, -2147483648, 2147483647]);
  return out;
}

export function boolSpecs(): MathSpec[] {
  const A = "Specification.adoc l.2916-2975";
  const tt: [boolean, boolean][] = [[false, false], [false, true], [true, false], [true, true]];
  const bin = (op: string, fn: (a: boolean, b: boolean) => boolean, spec: string): MathSpec => ({ op, overload: "bool", spec: `${A} (${spec})`, inSigs: { a: "bool", b: "bool" }, outSigs: { value: "bool" }, rows: tt.map(([a, b]) => ({ in: { a, b }, out: { value: fn(a, b) } })) });
  return [
    bin("math/eq", (a, b) => a === b, "eq l.2918"),
    { op: "math/not", overload: "bool", spec: `${A} (not l.2930)`, inSigs: { a: "bool" }, outSigs: { value: "bool" }, rows: [false, true].map((a) => ({ in: { a }, out: { value: !a } })) },
    bin("math/and", (a, b) => a && b, "and l.2941"),
    bin("math/or", (a, b) => a || b, "or l.2953"),
    bin("math/xor", (a, b) => a !== b, "xor l.2965")
  ];
}

export function convertSpecs(): MathSpec[] {
  const A = "Specification.adoc l.3123-3260";
  const f2i = [0, 1.9, -1.9, 0.5, -0.5, 2147483647, 2147483648, -2147483648, -2147483649, 4294967296, 4294967297.5, 1e10, -1e10, 1e300, NaN, INF, -INF, 3000000000];
  return [
    { op: "type/boolToInt", overload: "bool", spec: `${A} (l.3127)`, inSigs: { a: "bool" }, outSigs: { value: "int" }, rows: [false, true].map((a) => ({ in: { a }, out: { value: C.boolToInt(a) } })) },
    { op: "type/boolToFloat", overload: "bool", spec: `${A} (l.3148)`, inSigs: { a: "bool" }, outSigs: { value: "float" }, rows: [false, true].map((a) => ({ in: { a }, out: { value: C.boolToFloat(a) } })) },
    { op: "type/intToBool", overload: "int", spec: `${A} (l.3171)`, inSigs: { a: "int" }, outSigs: { value: "bool" }, rows: [0, 1, -1, 2147483647, -2147483648].map((a) => ({ in: { a }, out: { value: C.intToBool(a) } })) },
    { op: "type/intToFloat", overload: "int", spec: `${A} (l.3192: lossless, never -0)`, inSigs: { a: "int" }, outSigs: { value: "float" }, rows: [0, 1, -1, 2147483647, -2147483648, 16777217].map((a) => ({ in: { a }, out: { value: C.intToFloat(a) }, cmp: a === 0 ? ZS : undefined })).map((r) => (r.in.a === 0 ? { ...r, out: { value: 0 } } : r)) },
    { op: "type/floatToBool", overload: "float", spec: `${A} (l.3215: false for NaN and zero)`, inSigs: { a: "float" }, outSigs: { value: "bool" }, rows: [0, -0, 0.1, -3, NaN, INF, 1e-300].map((a) => ({ in: { a }, out: { value: C.floatToBool(a) } })) },
    { op: "type/floatToInt", overload: "float", spec: `${A} (l.3236-3250: truncate toward zero, wrap modulo 2^32; zero / NaN / infinite -> 0; NOT saturating)`, inSigs: { a: "float" }, outSigs: { value: "int" }, rows: f2i.map((a) => ({ in: { a }, out: { value: C.floatToInt(a) } })) }
  ];
}

export function colourSpecs(): MathSpec[] {
  const A = "Specification.adoc l.2977-3095";
  const rgbs = [[1, 1, 1], [1, 0, 0], [0.2, 0.5, 0.8], [0, 0, 0], [0.5, 0.5, 0.5]];
  const T: CmpOpts = { rel: 1e-6, absFloor: 1e-6 }; // the matrices are float32-tuned and the spec allows other constants for doubles
  return [
    { op: "math/rgbToOkLCh", overload: "float", spec: `${A} (l.2979)`, inSigs: { r: "float", g: "float", b: "float" }, outSigs: { l: "float", c: "float", h: "float" }, rows: rgbs.map(([r, g, b]) => { const o = ref.rgbToOkLCh(r, g, b); return { in: { r, g, b }, out: { l: o.l, c: o.c, h: o.h }, cmp: T }; }).filter((row) => row.in.r !== row.in.g || row.in.g !== row.in.b || row.in.r === 1) },
    { op: "math/rgbFromOkLCh", overload: "float", spec: `${A} (l.3042)`, inSigs: { l: "float", c: "float", h: "float" }, outSigs: { r: "float", g: "float", b: "float" }, rows: [[0.7, 0.1, 1], [0.5, 0.2, -2], [1, 0, 0], [0.3, 0.05, 3]].map(([l, c, h]) => { const o = ref.rgbFromOkLCh(l, c, h); return { in: { l, c, h }, out: { r: o.r, g: o.g, b: o.b }, cmp: T }; }) }
  ];
}

export function allMathSpecs(): MathSpec[] {
  return [...floatSpecs(), ...trigSpecs(), ...vectorSpecs(), ...matrixSpecs(), ...quatSpecs(), ...swizzleSpecs(), ...intSpecs(), ...boolSpecs(), ...convertSpecs(), ...colourSpecs()];
}
