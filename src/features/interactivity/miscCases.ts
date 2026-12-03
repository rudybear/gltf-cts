/** Hand-built cells that are not (op, overload, rows) tables: constants, math/select, math/switch, math/random, ref/eq. */
import { matches } from "./check";
import type { CellDef, SubCtx } from "./asset";
import { ALL_SIGS, SIG_LEN, type Sig, type Src } from "./graph";
import { mathCell, type MathSpec } from "./mathCases";

const node = (id: string) => `KHR_interactivity/node:${id}`;

export function constantCells(): CellDef[] {
  const c = (op: string, value: number, spec: string): MathSpec => ({ op, overload: "float", spec, inSigs: {}, outSigs: { value: "float" }, rows: [{ in: {}, out: { value } }] });
  return [
    c("math/E", Math.E, "Specification.adoc l.424 (2.718281828459045)"),
    c("math/Pi", Math.PI, "Specification.adoc l.432 (3.141592653589793)"),
    c("math/Tau", 2 * Math.PI, "Specification.adoc l.440 (6.283185307179586)"),
    c("math/Inf", Infinity, "Specification.adoc l.448"),
    c("math/NaN", NaN, "Specification.adoc l.462")
  ].map(mathCell);
}

/** One sample value per type for select / switch (distinct per slot). */
const sample = (sig: Sig, k: number): number | boolean | number[] => {
  if (sig === "bool") return k % 2 === 0;
  if (sig === "int") return 100 + k;
  const n = SIG_LEN[sig];
  return n === 1 ? 10.5 + k : Array.from({ length: n }, (_, i) => k * 10 + i + 0.25);
};

export function selectCells(): CellDef[] {
  return ALL_SIGS.map((sig): CellDef => ({
    id: `math/select#${sig}`,
    label: ["math/select", sig],
    covers: [node("math/select"), node(`math/select#${sig}`)],
    spec: "Specification.adoc l.953 (T is any supported type)",
    weak: sig === "ref" ? "reference values cannot be written as constants: both options are null" : undefined,
    emit(ctx) {
      const g = ctx.g;
      const a = sig === "bool" ? true : sample(sig, 1);
      const b = sig === "bool" ? false : sample(sig, 2);
      const rows: Src[] = [true, false].map((cond) => {
        const n = g.tag(g.node("math/select", { values: { condition: g.b(cond), a: g.konst(sig, a), b: g.konst(sig, b) } }), `math/select#${sig}`);
        return matches(g, sig, g.out(n), cond ? a : b);
      });
      ctx.finish(g.and(rows), rows);
    }
  }));
}

/** math/switch: configuration forms from Specification.adoc l.968-1060. */
export function switchCells(): CellDef[] {
  const cells: CellDef[] = [];
  const mk = (id: string, label: string[], sig: Sig, cases: unknown, selections: [number, number][], covers: string[], spec: string) => {
    cells.push({
      id, label, covers: [node("math/switch"), node(`math/switch#${sig}`), ...covers], spec,
      emit(ctx: SubCtx) {
        const g = ctx.g;
        const rows = selections.map(([sel, slot]) => {
          const values: Record<string, Src> = { selection: g.i(sel), default: g.konst(sig, sample(sig, 9)) };
          const arr = Array.isArray(cases) ? (cases as number[]) : [];
          // case sockets named by the decimal string of the (valid, integral) case values
          const ids = [...new Set(arr.map((c) => String(c)))];
          ids.forEach((s, k) => (values[s] = g.konst(sig, sample(sig, k + 1))));
          const n = g.tag(g.node("math/switch", { values, config: cases === undefined ? undefined : { cases: cases as number[] } }), id);
          return matches(g, sig, g.out(n), sample(sig, slot));
        });
        ctx.finish(g.and(rows), rows);
      }
    });
  };
  // slot k+1 = value of the k-th distinct case; slot 9 = default
  mk("math/switch#int", ["math/switch", "int cases"], "int", [0, 1, 5, -1], [[0, 1], [1, 2], [5, 3], [-1, 4], [2, 9], [100, 9]], [node("math/switch.config:cases")], "l.968-1060: value of the socket named by the selection, else default");
  mk("math/switch#float3", ["math/switch", "float3 cases"], "float3", [3, 4], [[3, 1], [4, 2], [0, 9]], [], "l.968: T may be any type");
  mk("math/switch#bool", ["math/switch", "bool cases"], "bool", [0, 1], [[0, 1], [1, 2], [7, 9]], [], "l.968: T may be any type");
  for (const sig of ["float2", "float4", "float2x2", "float3x3", "float4x4", "ref"] as Sig[])
    mk(`math/switch#${sig}`, ["math/switch", `${sig} cases`], sig, [3, 4], [[3, 1], [4, 2], [0, 9]], [], "l.968: T may be any type");
  mk("math/switch#float.empty", ["math/switch", "float no config"], "float", undefined, [[0, 9], [1, 9]], [node("math/switch.config:cases")], "l.987-989: no cases configuration -> default configuration, value is always `default`");
  mk("math/switch#int.duplicates", ["math/switch", "int dup cases"], "int", [2, 2, 7], [[2, 1], [7, 2], [3, 9]], [node("math/switch.config:cases")], "l.1015: duplicate cases are ignored (one socket)");
  mk("math/switch#int.invalid", ["math/switch", "int bad cases"], "int", [0.5, 1], [[1, 9], [0, 9]], [node("math/switch.config:cases")], "l.1003-1010: a non-integral case invalidates the whole array -> default configuration");
  return cells;
}

/** math/random: range, stability between flow activations (l.1062-1089). The values themselves cannot be predicted: weak. */
export function randomCells(): CellDef[] {
  return [{
    id: "math/random#float", label: ["math/random", "range, same value"], covers: [node("math/random"), node("math/random#float")],
    spec: "Specification.adoc l.1062-1089", weak: "random values are unpredictable: the cell checks range [0,1) and that two reads without a flow activation agree",
    emit(ctx) {
      const g = ctx.g;
      const r = g.out(g.tag(g.node("math/random"), "math/random#float"));
      const rows = [g.val("math/ge", { a: r, b: g.f(0) }), g.val("math/lt", { a: r, b: g.f(1) }), g.eq(r, r)];
      ctx.finish(g.and(rows), rows);
    }
  }, {
    id: "ref/eq#ref", label: ["ref/eq", "null refs"], covers: [node("ref/eq"), node("ref/eq#ref")], spec: "Specification.adoc l.3101-3121 (both null -> true)",
    weak: "only null references can be written as constants; non-null equality is exercised by pointer / event tests",
    emit(ctx) {
      const g = ctx.g;
      const rows = [g.out(g.tag(g.node("ref/eq", { values: { a: g.nullRef(), b: g.nullRef() } }), "ref/eq#ref"))];
      ctx.finish(g.and(rows), rows);
    }
  }];
}
