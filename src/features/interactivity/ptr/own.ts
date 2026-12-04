/**
 * Object Model pointers defined by KHR_interactivity itself (Specification.adoc "Extending glTF Object Model", l.4732-4885): asset
 * capabilities, implementation limits, the active camera, animation state (see animation.ts), delay and event references. All are read-only.
 */
import type { CellDef, SubCtx } from "../asset";
import type { GraphBuilder, Sig, Src } from "../graph";
import { PTR_NODES, PTR_SET, P, N, close, mustErr, pget, roFlow } from "./kit";

const SPEC = "Specification.adoc";
const setVar = (g: GraphBuilder, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });

export function ownCells(): CellDef[] {
  const cells: CellDef[] = [];
  const add = (c: Omit<CellDef, "covers"> & { tmpl: string[]; extra?: string[] }): void => {
    const { tmpl, extra, ...rest } = c;
    cells.push({ ...rest, covers: [...PTR_NODES, ...PTR_SET, ...tmpl.map(P), ...(extra ?? [])] });
  };

  add({
    id: "asset/majorVersion, minorVersion", label: ["asset version", "2.0 ro ints"], spec: `${SPEC} l.4736-4762: the glTF version presented: min(asset version, implementation maximum) = 2.0 for this asset`,
    tmpl: ["/extensions/KHR_interactivity/asset/majorVersion", "/extensions/KHR_interactivity/asset/minorVersion"],
    emit(c) {
      const g = c.g;
      const a = pget(g, "/extensions/KHR_interactivity/asset/majorVersion", "int"), b = pget(g, "/extensions/KHR_interactivity/asset/minorVersion", "int");
      const r1 = roFlow(c, { pointer: "/extensions/KHR_interactivity/asset/majorVersion", sig: "int", value: g.i(9), pre: [a.ok, g.eq(a.v, g.i(2)), b.ok, g.eq(b.v, g.i(0))], want: 2 });
      const r2 = mustErr(c, { pointer: "/extensions/KHR_interactivity/asset/minorVersion", sig: "int", value: g.i(9) });
      c.finish(g.and([...r1, ...r2]), [...r1, ...r2]);
    }
  });
  add({
    id: "asset/extensions/<EXT>/enabled", label: ["asset extensions", "<EXT>/enabled"], spec: `${SPEC} l.4738-4752: every supported extension in extensionsUsed has a virtual object with enabled = true; an extension the asset does not list has none (isValid false)`,
    tmpl: ["/extensions/KHR_interactivity/asset/extensions/<EXTENSION_NAME>/enabled"],
    stage: (st) => { st.uses("KHR_node_visibility"); st.addNode({ name: `vis.${st.index}`, extensions: { KHR_node_visibility: { visible: true } } }, false); },
    emit(c) {
      const g = c.g;
      const base = "/extensions/KHR_interactivity/asset/extensions";
      const self = pget(g, `${base}/KHR_interactivity/enabled`, "bool");
      const vis = pget(g, `${base}/KHR_node_visibility/enabled`, "bool");
      const absent = pget(g, `${base}/KHR_materials_variants/enabled`, "bool");
      const rows = roFlow(c, { pointer: `${base}/KHR_interactivity/enabled`, sig: "bool", value: g.b(false), pre: [self.ok, g.eq(self.v, g.b(true)), vis.ok, g.eq(vis.v, g.b(true)), g.not(absent.ok)], want: true });
      c.finish(g.and(rows), rows);
    }
  });
  for (const [name, desc] of [["maxActiveAnimations", "animation/start"], ["maxActiveDelays", "flow/setDelay"], ["maxActivePropertyInterpolations", "pointer/interpolate"], ["maxActiveVariableInterpolations", "variable/interpolate"]] as const)
    add({
      id: `limits/${name}`, label: [`limits/${name}`.slice(0, 22), "int >= 1, ro"], spec: `${SPEC} l.4764-4787: the implementation limit for ${desc}; every value is at least 1 (2147483647 = unlimited)`,
      tmpl: [`/extensions/KHR_interactivity/limits/${name}`],
      emit(c) {
        const g = c.g;
        const ptr = `/extensions/KHR_interactivity/limits/${name}`;
        const r = pget(g, ptr, "int");
        const rows = roFlow(c, { pointer: ptr, sig: "int", value: g.i(7), pre: [r.ok, g.val("math/ge", { a: r.v, b: g.i(1) })], want: r.v });
        c.finish(g.and(rows), rows);
      }
    });

  // active camera: the implementation MAY provide no data (all NaN): accept "unavailable" or the consistent camera state (l.4789-4818)
  const nanAll = (g: GraphBuilder, sig: Sig, v: Src, n: number): Src => {
    const parts: Src[] = [];
    if (n === 1) parts.push(g.val("math/isNaN", { a: v }));
    else { const e = g.node(`math/extract${n}`, { values: { a: v } }); for (let k = 0; k < n; k++) parts.push(g.val("math/isNaN", { a: g.out(e, String(k)) })); }
    void sig;
    return g.and(parts);
  };
  const noneNaN = (g: GraphBuilder, v: Src, n: number): Src => {
    const parts: Src[] = [];
    if (n === 1) parts.push(g.not(g.val("math/isNaN", { a: v })));
    else { const e = g.node(`math/extract${n}`, { values: { a: v } }); for (let k = 0; k < n; k++) parts.push(g.not(g.val("math/isNaN", { a: g.out(e, String(k)) }))); }
    return g.and(parts);
  };
  const AC = "/extensions/KHR_interactivity/activeCamera";
  add({
    id: "activeCamera/position, rotation", label: ["activeCamera pose", "NaN or valid"], spec: `${SPEC} l.4803-4809, l.4818: position (float3) and rotation (float4 XYZW) of the active camera in glTF space, all NaN when unavailable; read-only`,
    tmpl: [`${AC}/position`, `${AC}/rotation`],
    emit(c) {
      const g = c.g;
      const pos = pget(g, `${AC}/position`, "float3"), rot = pget(g, `${AC}/rotation`, "float4");
      const posOk = g.or2(nanAll(g, "float3", pos.v, 3), noneNaN(g, pos.v, 3));
      const rotOk = g.or2(nanAll(g, "float4", rot.v, 4), noneNaN(g, rot.v, 4));
      const rows = roFlow(c, { pointer: `${AC}/position`, sig: "float3", value: g.konst("float3", [0, 0, 0]), pre: [pos.ok, rot.ok, posOk, rotOk] });
      c.finish(g.and(rows), rows);
    }
  });
  const PROJ = { perspective: ["aspectRatio", "yfov", "znear", "zfar"], orthographic: ["xmag", "ymag", "znear", "zfar"] } as const;
  for (const proj of ["perspective", "orthographic"] as const) {
    const names = PROJ[proj];
    const other = proj === "perspective" ? "orthographic" : "perspective";
    add({
      id: `activeCamera/${proj}`, label: [`activeCamera/${proj}`.slice(0, 24), "NaN or consistent"], spec: `${SPEC} l.4810-4817: the projection properties are all NaN when the active camera has the other projection (or none); a camera has ONE projection, so the ${proj} and ${other} values are never both real numbers; ro`,
      tmpl: names.map((n) => `${AC}/${proj}/${n}`),
      emit(c) {
        const g = c.g;
        const gs = names.map((n) => pget(g, `${AC}/${proj}/${n}`, "float"));
        const os = PROJ[other].map((n) => pget(g, `${AC}/${other}/${n}`, "float"));
        const allNaN = (xs: typeof gs) => g.and(xs.map((x) => g.val("math/isNaN", { a: x.v })));
        // NaN, or every value is a real number except an infinite perspective zfar (an infinite far plane is allowed)
        const finiteOrInf = (xs: typeof gs, p: string) => g.and(xs.map((x, k) => (p === "perspective" && k === 3 ? g.not(g.val("math/isNaN", { a: x.v })) : g.val("math/lt", { a: g.val("math/abs", { a: x.v }), b: g.f(Infinity) }))));
        const thisReal = finiteOrInf(gs, proj), otherReal = finiteOrInf(os, other);
        const rows = roFlow(c, { pointer: `${AC}/${proj}/${names[1]}`, sig: "float", value: g.f(1), pre: [...gs.map((x) => x.ok), ...os.map((x) => x.ok), g.or2(allNaN(gs), thisReal), g.or2(allNaN(os), otherReal), g.not(g.and([thisReal, otherReal]))] });
        c.finish(g.and(rows), rows);
      }
    });
  }

  // delay references (l.4855-4869): valid while pending, invalid after it fired and for a null reference
  add({
    id: "delays/{}", label: ["delays/{d}", "valid while pending"], spec: `${SPEC} l.4855-4869: a delay reference read through /extensions/KHR_interactivity/delays/{} is valid only while the delay is pending; null is invalid`,
    tmpl: ["/extensions/KHR_interactivity/delays/{}"], extra: [N("flow/setDelay")],
    emit(c: SubCtx) {
      c.duration = 0.4;
      const g = c.g;
      const d = g.node("flow/setDelay", { values: { duration: g.f(0.2) } });
      c.step(d, "in", null);
      const pending = g.variable("bool", false, `TestResult_Pending_${c.id}`), after = g.variable("bool", true, `TestResult_After_${c.id}`), nul = g.variable("bool", true, `TestResult_Null_${c.id}`);
      const q1 = pget(g, "/extensions/KHR_interactivity/delays/{r}", "ref", { r: g.out(d, "lastDelay") });
      const sP = setVar(g, pending, q1.ok);
      g.link(d, "out", sP);
      const q2 = pget(g, "/extensions/KHR_interactivity/delays/{r}", "ref", { r: g.out(d, "lastDelay") });
      const q3 = pget(g, "/extensions/KHR_interactivity/delays/{r}", "ref", { r: g.nullRef() });
      const sA = setVar(g, after, q2.ok);
      const sN = setVar(g, nul, q3.ok);
      g.link(d, "done", sA);
      g.link(sA, "out", sN);
      c.setTails([{ node: sN, socket: "out" }]);
      const rows = [g.get(pending), g.not(g.get(after)), g.not(g.get(nul))];
      c.finish(g.and(rows), rows);
    }
  });
  // event references (l.4871-4885): valid for the `event` output of an event node, invalid for other references
  add({
    id: "events/{}", label: ["events/{e}", "event ref valid"], spec: `${SPEC} l.4871-4885: the reference produced by an event operation (the \`event\` output of event/receive) is valid through /extensions/KHR_interactivity/events/{}; a delay reference and null are not`,
    tmpl: ["/extensions/KHR_interactivity/events/{}"], extra: [N("event/receive"), N("event/send")],
    emit(c: SubCtx) {
      c.duration = 0.4;
      const g = c.g;
      const ev = g.event(undefined);
      const start = g.node("event/onStart");
      const wait = g.node("flow/setDelay", { values: { duration: g.f(0.1) } });
      g.link(start, "out", wait);
      const recv = g.node("event/receive", { config: { event: ev } });
      const isEv = g.variable("bool", false, `TestResult_IsEvent_${c.id}`), isDelay = g.variable("bool", true, `TestResult_IsDelay_${c.id}`), isNull = g.variable("bool", true, `TestResult_IsNull_${c.id}`);
      const e1 = pget(g, "/extensions/KHR_interactivity/events/{r}", "ref", { r: g.out(recv, "event") });
      const e2 = pget(g, "/extensions/KHR_interactivity/events/{r}", "ref", { r: g.out(wait, "lastDelay") });
      const e3 = pget(g, "/extensions/KHR_interactivity/events/{r}", "ref", { r: g.nullRef() });
      const s1 = setVar(g, isEv, e1.ok), s2 = setVar(g, isDelay, e2.ok), s3 = setVar(g, isNull, e3.ok);
      g.link(recv, "out", s1); g.link(s1, "out", s2); g.link(s2, "out", s3);
      const send = g.node("event/send", { config: { event: ev } });
      g.link(wait, "out", send);
      c.startAt(recv);
      c.setTails([{ node: s3, socket: "out" }]);
      // the receive node sits before the sender in JSON order; the cell owns the start node chain, so keep it connected
      void start;
      const rows = [g.get(isEv), g.not(g.get(isDelay)), g.not(g.get(isNull))];
      c.finish(g.and(rows), rows);
    }
  });
  void close;
  return cells;
}
