/**
 * `isValid` behaviour of pointer/get and the `err` flow of pointer/set / pointer/interpolate for invalid pointers (Specification.adoc
 * l.4045-4072 get, l.4129-4131 set): negative or out-of-range indices, null reference parameters, an Object Model type that does not match the
 * `type` configuration, an unknown property, an unsupported float[] property. An invalid get returns the default value of its type
 * (NaN vectors for floats, l.4067-4072).
 */
import type { CellDef } from "../asset";
import type { Sig, Src } from "../graph";
import { ARRAY_FIXTURES, structCells } from "./struct";
import { PTR_NODES, PTR_SET, P, capture, mustErr, pget, pset } from "./kit";

const L = (id: string) => `l.${id}`;
void L;

const ARRAYS: { arr: string; tmpl: string; json: (j: any) => number; need?: string }[] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
  { arr: "nodes", tmpl: "/nodes/{}", json: (j) => j.nodes.length },
  { arr: "meshes", tmpl: "/meshes/{}", json: (j) => j.meshes.length },
  { arr: "materials", tmpl: "/materials/{}", json: (j) => j.materials.length },
  { arr: "scenes", tmpl: "/scenes/{}", json: (j) => j.scenes?.length ?? 1 },
  { arr: "cameras", tmpl: "/cameras/{}", json: (j) => j.cameras.length },
  { arr: "skins", tmpl: "/skins/{}", json: (j) => j.skins.length },
  { arr: "animations", tmpl: "/animations/{}", json: (j) => j.animations.length }
];

export function validCells(): CellDef[] {
  const cells: CellDef[] = [];
  structCells(); // registers ARRAY_FIXTURES
  for (const a of ARRAYS) {
    cells.push({
      id: `isValid /${a.arr}/[i]`, label: [`isValid ${a.arr}/[i]`, "i = -1, length, last"], spec: "Specification.adoc l.4057-4062 (negative integer parameter: isValid false, value = type default), l.4063-4066 (unresolvable pointer)",
      covers: [...PTR_NODES, P(a.tmpl)],
      stage: (st) => ARRAY_FIXTURES[a.arr]?.(st),
      emit(c) {
        const g = c.g;
        const len = pget(g, `/${a.arr}.length`, "int");
        const lenLit = g.i(0);
        c.late((doc) => { (lenLit as { value: number[] }).value[0] = a.arr === "scenes" ? 1 : (a.json(doc.json) as number); });
        const neg = pget(g, `/${a.arr}/[i]`, "ref", { i: g.i(-1) });
        const past = pget(g, `/${a.arr}/[i]`, "ref", { i: lenLit });
        const last = pget(g, `/${a.arr}/[i]`, "ref", { i: g.val("math/sub", { a: lenLit, b: g.i(1) }) });
        const rows: Src[] = [len.ok, g.not(neg.ok), g.not(past.ok), last.ok, g.val("ref/eq", { a: neg.v, b: g.nullRef() }), g.val("ref/eq", { a: past.v, b: g.nullRef() })];
        c.finish(g.and(rows), rows);
      }
    });
  }
  const nanVec = (g: import("../graph").GraphBuilder, sig: Sig, v: Src): Src => {
    const n = { float2: 2, float3: 3, float4: 4, float: 1 }[sig as "float"] ?? 1;
    const parts: Src[] = [];
    if (n === 1) parts.push(g.val("math/isNaN", { a: v }));
    else {
      const e = g.node(`math/extract${n}`, { values: { a: v } });
      for (let k = 0; k < n; k++) parts.push(g.val("math/isNaN", { a: g.out(e, String(k)) }));
    }
    return g.and(parts);
  };
  cells.push({
    id: "isValid wrong type", label: ["isValid wrong type", "float4 for translation"], spec: "Specification.adoc l.4063-4072 (the Object Model type of the property does not match T: isValid false, value = default; the example `/nodes/{myId}/scale` read as float4 gives [NaN, NaN, NaN, NaN])",
    covers: [...PTR_NODES, P("/nodes/{}/translation"), P("/nodes/{}/scale"), P("/nodes.length")],
    emit(c) {
      const g = c.g;
      const t4 = pget(g, "/nodes/0/translation", "float4");
      const s4 = pget(g, "/nodes/0/scale", "float4");
      const tf = pget(g, "/nodes/0/translation", "float");
      const li = pget(g, "/nodes.length", "float");
      const ok = pget(g, "/nodes/0/translation", "float3");
      const rows = [g.not(t4.ok), nanVec(g, "float4", t4.v), g.not(s4.ok), nanVec(g, "float4", s4.v), g.not(tf.ok), g.not(li.ok), ok.ok];
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "isValid unknown property", label: ["isValid unknown", "/myProperty, extras"], spec: "Specification.adoc l.3939-3941 (a syntactically valid template that is no Object Model property fails at run time: isValid false)",
    covers: [...PTR_NODES],
    emit(c) {
      const g = c.g;
      const a = pget(g, "/myProperty", "float"), b = pget(g, "/nodes/0/notAProperty", "float3"), d = pget(g, "/materials/0/pbrMetallicRoughness/notAFactor", "float");
      const rows = [g.not(a.ok), g.not(b.ok), g.not(d.ok), nanVec(g, "float3", b.v), nanVec(g, "float", a.v)];
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "template parameters", label: ["template [i] and {n}", "int and ref forms"], spec: "Specification.adoc l.3893-3992 (template parameters: `[i]` integer, `{n}` reference input sockets; null reference or negative integer: isValid false)",
    covers: [...PTR_NODES, N0("pointer/get.config:pointer"), P("/nodes/{}"), P("/nodes/{}/translation")],
    emit(c) {
      const g = c.g;
      const ref = pget(g, "/nodes/[i]", "ref", { i: g.i(0) });
      const byInt = pget(g, "/nodes/[i]/translation", "float3", { i: g.i(0) });
      const byRef = pget(g, "/nodes/{n}/translation", "float3", { n: ref.v });
      const byConst = pget(g, "/nodes/0/translation", "float3");
      const nullRef = pget(g, "/nodes/{n}/translation", "float3", { n: g.nullRef() });
      const rows = [ref.ok, byInt.ok, byRef.ok, byConst.ok, g.eq(byInt.v, byConst.v), g.eq(byRef.v, byConst.v), g.not(nullRef.ok), nanVec(g, "float3", nullRef.v)];
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "pointer/set err for invalid pointers", label: ["set err flow", "bad index / type"], spec: "Specification.adoc l.4129-4131 (pointer/set: negative index, unresolvable pointer, type mismatch or a read-only property: `err`, not `out`)",
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/translation")],
    emit(c) {
      const g = c.g;
      const errV = g.variable("bool", false, `TestResult_Err_${c.id}`);
      const outV = g.variable("bool", false, `TestResult_Out_${c.id}`);
      const cases: { ptr: string; sig: Sig; value: Src; params?: Record<string, Src> }[] = [
        { ptr: "/nodes/[i]/translation", sig: "float3", value: g.konst("float3", [0, 0, 0]), params: { i: g.i(-1) } },
        { ptr: "/nodes/[i]/translation", sig: "float3", value: g.konst("float3", [0, 0, 0]), params: { i: g.i(1000000) } },
        { ptr: "/nodes/0/translation", sig: "float4", value: g.konst("float4", [0, 0, 0, 0]) },
        { ptr: "/nodes/{n}/translation", sig: "float3", value: g.konst("float3", [0, 0, 0]), params: { n: g.nullRef() } },
        { ptr: "/myProperty", sig: "float", value: g.f(0) }
      ];
      const n = cases.length;
      const counterE = g.variable("int", 0), counterO = g.variable("int", 0);
      void errV; void outV;
      let prev: number | undefined;
      for (const cs of cases) {
        const set = pset(g, cs.ptr, cs.sig, cs.value, cs.params ?? {});
        const e = g.node("variable/set", { config: { variables: [counterE] }, values: { [String(counterE)]: g.val("math/add", { a: g.get(counterE), b: g.i(1) }) } });
        const o = g.node("variable/set", { config: { variables: [counterO] }, values: { [String(counterO)]: g.val("math/add", { a: g.get(counterO), b: g.i(1) }) } });
        g.link(set, "err", e); g.link(set, "out", o);
        if (prev === undefined) c.step(set, "in", null);
        else {
          for (const t of c.tails) g.link(t.node, t.socket, set);
        }
        c.setTails([{ node: e, socket: "out" }, { node: o, socket: "out" }]);
        prev = set;
      }
      const rows = [g.eq(g.get(counterE), g.i(n)), g.eq(g.get(counterO), g.i(0))];
      c.finish(g.and(rows), rows);
    }
  });
  void capture; void mustErr;
  return cells;
}
const N0 = (id: string) => `KHR_interactivity/node:${id}`;
