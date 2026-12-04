/**
 * pointer/interpolate (Specification.adoc l.4164-4276). A tick handler samples the interpolated property and compares its progress with the
 * closed-form easing of the cubic Bezier the graph passes in: p1 = (1/3, y1), p2 = (2/3, y2) makes the Bezier's x(s) = s, so the easing is
 * y(t) = 3(1-t)^2 t y1 + 3(1-t) t^2 y2 + t^3 exactly (smooth: y1 = 0, y2 = 1 -> 3t^2 - 2t^3; linear: 1/3, 2/3; "out": 1, 1 -> 3t - 3t^2 + t^3).
 * The largest deviation over all ticks must stay within 0.07 (one tick of progress is at most 0.025 for a 1 s duration, the start tick may be
 * one tick off), a different easing (linear instead of smooth: up to 0.096) fails it; `done` must come after the duration and the final value
 * must be the target exactly (l.4262-4267). The interpolated property is the visible effect of the check plate, so it only becomes green when the
 * engine interpolated that Object Model property to the target. Quaternions interpolate with slerp (l.4270): the angle to the start grows with the eased progress.
 */
import { CHECK_LAYER } from "../../geom/common";
import { LAYER_DZ } from "../../../cell/cell";
import type { CellDef, StageApi, SubCtx } from "../asset";
import type { GraphBuilder, Sig, Src } from "../graph";
import { PTR_NODES, carrier, P, N, V, close, pget, pset } from "./kit";

const PASS_Z = CHECK_LAYER * LAYER_DZ;
const REST_Z = -0.0625;
const SPEC = "Specification.adoc";
const TOL = 0.07;
const DUR = 1;
const TWIN_REST = -0.2, TWIN_PASS = -0.1;

interface Fx {
  id: string; tmpl: string; label: string[]; sig: Sig; rest: (c: number[]) => V; pass: (c: number[]) => V;
  path: string; stage(st: StageApi): { ptr: string };
  /** Progress 0..1 of the current value `v` between rest and pass. */
  progress(g: GraphBuilder, v: Src, rest: V, pass: V): Src;
  uses?: string;
}
const comp = (g: GraphBuilder, sig: Sig, v: Src, k: number): Src => (sig === "float" ? v : g.out(g.node(`math/extract${sig.slice(5)}`, { values: { a: v } }), String(k)));
const lerpProgress = (k: number, sig: Sig) => (g: GraphBuilder, v: Src, rest: V, pass: V): Src => {
  const a = Array.isArray(rest) ? (rest as number[])[k] : (rest as number), b = Array.isArray(pass) ? (pass as number[])[k] : (pass as number);
  return g.val("math/div", { a: g.val("math/sub", { a: comp(g, sig, v, k), b: g.f(a) }), b: g.f(b - a) });
};
const plateAt = (st: StageApi, z: number) => { st.doc.json.nodes[st.checkNode].translation = [st.center[0], st.center[1], z]; };

const FX: Fx[] = [
  { id: "translation", tmpl: "/nodes/{}/translation", label: ["node translation", "z rest -> front"], sig: "float3", rest: (c) => [c[0], c[1], REST_Z], pass: (c) => [c[0], c[1], PASS_Z], path: "translation",
    stage: (st) => { plateAt(st, REST_Z); st.sim.pointer = `/nodes/${st.checkNode}/translation`; st.sim.value = [st.center[0], st.center[1], PASS_Z]; return { ptr: `/nodes/${st.checkNode}/translation` }; },
    progress: (g, v, r, p) => lerpProgress(2, "float3")(g, v, r, p) },
  { id: "scale", tmpl: "/nodes/{}/scale", label: ["node scale", "tiny -> 1"], sig: "float3", rest: () => [0.0009765625, 0.0009765625, 1], pass: () => [1, 1, 1], path: "scale",
    stage: (st) => { plateAt(st, PASS_Z); st.doc.json.nodes[st.checkNode].scale = [0.0009765625, 0.0009765625, 1]; st.sim.pointer = `/nodes/${st.checkNode}/scale`; st.sim.value = [1, 1, 1]; return { ptr: `/nodes/${st.checkNode}/scale` }; },
    progress: (g, v, r, p) => lerpProgress(0, "float3")(g, v, r, p) },
  { id: "rotation", tmpl: "/nodes/{}/rotation", label: ["node rotation", "slerp 90 deg"], sig: "float4", rest: () => [0, Math.SQRT1_2, 0, Math.SQRT1_2], pass: () => [0, 0, 0, 1], path: "rotation",
    stage: (st) => { plateAt(st, PASS_Z); st.doc.json.nodes[st.checkNode].rotation = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; st.sim.pointer = `/nodes/${st.checkNode}/rotation`; st.sim.value = [0, 0, 0, 1]; return { ptr: `/nodes/${st.checkNode}/rotation` }; },
    progress: (g, v, r) => g.val("math/div", { a: g.val("math/quatAngleBetween", { a: g.konst("float4", r as number[]), b: v }), b: g.f(Math.PI / 2) }) },
  { id: "alphaCutoff", tmpl: "/materials/{}/alphaCutoff", label: ["alphaCutoff", "0.75 -> 0.25"], sig: "float", rest: () => 0.75, pass: () => 0.25, path: "alphaCutoff",
    stage: (st) => { plateAt(st, PASS_Z); const m = st.ownMaterial(); const j = st.doc.json.materials[m]; j.alphaMode = "MASK"; j.alphaCutoff = 0.75; j.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0.5]; st.sim.pointer = `/materials/${m}/alphaCutoff`; st.sim.value = 0.25; return { ptr: `/materials/${m}/alphaCutoff` }; },
    progress: lerpProgress(0, "float") },
  { id: "baseColorFactor", tmpl: "/materials/{}/pbrMetallicRoughness/baseColorFactor", label: ["baseColorFactor", "alpha 0 -> 1"], sig: "float4", rest: () => [1, 1, 1, 0], pass: () => [1, 1, 1, 1], path: "pbrMetallicRoughness/baseColorFactor",
    stage: (st) => { plateAt(st, PASS_Z); const m = st.ownMaterial(); const j = st.doc.json.materials[m]; j.alphaMode = "MASK"; j.alphaCutoff = 0.5; j.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0]; st.sim.pointer = `/materials/${m}/pbrMetallicRoughness/baseColorFactor`; st.sim.value = [1, 1, 1, 1]; return { ptr: `/materials/${m}/pbrMetallicRoughness/baseColorFactor` }; },
    progress: lerpProgress(3, "float4") },
  { id: "emissiveFactor", tmpl: "/materials/{}/emissiveFactor", label: ["emissiveFactor", "black -> white"], sig: "float3", rest: () => [0, 0, 0], pass: () => [1, 1, 1], path: "emissiveFactor",
    stage: (st) => {
      plateAt(st, PASS_Z); const m = st.ownMaterial(); const j = st.doc.json.materials[m];
      j.emissiveTexture = j.pbrMetallicRoughness.baseColorTexture; j.pbrMetallicRoughness.baseColorTexture = undefined; j.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; j.emissiveFactor = [0, 0, 0];
      st.sim.pointer = `/materials/${m}/emissiveFactor`; st.sim.value = [1, 1, 1]; return { ptr: `/materials/${m}/emissiveFactor` };
    },
    progress: lerpProgress(0, "float3") }
];
const EASE: { id: string; y1: number; y2: number; q: (g: GraphBuilder, t: Src) => Src }[] = [
  { id: "smooth", y1: 0, y2: 1, q: (g, t) => g.val("math/mul", { a: g.val("math/mul", { a: t, b: t }), b: g.val("math/sub", { a: g.f(3), b: g.val("math/mul", { a: g.f(2), b: t }) }) }) },
  { id: "linear", y1: 1 / 3, y2: 2 / 3, q: (_g, t) => t },
  { id: "out", y1: 1, y2: 1, q: (g, t) => { const t2 = g.val("math/mul", { a: t, b: t }); return g.val("math/add", { a: g.val("math/sub", { a: g.val("math/mul", { a: g.f(3), b: t }), b: g.val("math/mul", { a: g.f(3), b: t2 }) }), b: g.val("math/mul", { a: t2, b: t }) }); } }
];

const setVar = (g: GraphBuilder, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });

function interpCell(fx: Fx, ease: (typeof EASE)[number], dur = DUR, tolerance = TOL, idOverride?: string, twin = false): CellDef {
  return {
    id: idOverride ?? `pointer/interpolate ${fx.id} ${ease.id}`, label: [`interpolate ${fx.id}`.slice(0, 24), `${ease.id} ease, ${dur} s`], covers: [...PTR_NODES, N("pointer/interpolate"), N("pointer/interpolate.config:pointer"), N("pointer/interpolate.config:type"), N("event/onTick"), N("math/quatAngleBetween"), P(fx.tmpl)],
    spec: `${SPEC} l.4164-4276: interpolates ${fx.tmpl} to the target over ${dur} s with the cubic Bezier p1 = (1/3, ${ease.y1.toFixed(3)}), p2 = (2/3, ${ease.y2.toFixed(3)}); progress follows the closed-form easing within ${tolerance}, \`done\` after the duration, the property ends exactly on the target (l.4262-4267)`,
    stage: (st) => {
      const base = { ...fx.stage(st), rest: fx.rest(st.center), pass: fx.pass(st.center), uses: fx.uses };
      // twin: a hidden helper node (behind the backplate) whose translation z is interpolated in lockstep, with the same duration and easing
      if (!twin) return base;
      const h = carrier(st, {}, TWIN_REST);
      return { ...base, hptr: `/nodes/${h}/translation`, hrest: [st.center[0], st.center[1], TWIN_REST], hpass: [st.center[0], st.center[1], TWIN_PASS] };
    },
    emit(c, S) {
      c.duration = dur + 0.6;
      const g = c.g;
      const n = g.variable("int", 0), maxErr = g.variable("float", 0), doneAt = g.variable("float", -1), errFired = g.variable("bool", false);
      const tick = g.node("event/onTick");
      c.startAt(tick);
      const ts = g.out(tick, "timeSinceStart");
      const b0 = g.node("flow/branch", { values: { condition: g.eq(g.get(n), g.i(0)) } });
      c.step(b0, "in", null);
      const interp = g.node("pointer/interpolate", {
        config: { pointer: S.ptr, type: g.type(fx.sig) },
        values: { value: g.konst(fx.sig, S.pass), duration: g.f(dur), p1: g.vec("float2", [1 / 3, ease.y1]), p2: g.vec("float2", [2 / 3, ease.y2]) }
      });
      g.link(b0, "true", interp);
      let first = interp;
      if (twin) {
        const ti = g.node("pointer/interpolate", {
          config: { pointer: S.hptr, type: g.type("float3") },
          values: { value: g.konst("float3", S.hpass), duration: g.f(dur), p1: g.vec("float2", [1 / 3, ease.y1]), p2: g.vec("float2", [2 / 3, ease.y2]) }
        });
        g.link(interp, "out", ti);
        first = ti;
      }
      const markErr = setVar(g, errFired, g.b(true));
      g.link(interp, "err", markErr);
      // sample branch: error of the progress against the eased time
      const cur = pget(g, S.ptr, fx.sig);
      const t = g.val("math/min", { a: g.f(1), b: g.val("math/div", { a: ts, b: g.f(dur) }) });
      const prog = fx.progress(g, cur.v, S.rest, S.pass);
      let err: Src;
      if (twin) {
        // clock-independent: slerp advances the angle in exact proportion to the eased parameter, so the rotation progress equals the linear progress of the twin
        // translation at every tick, whatever clock the engine runs the interpolation on
        const hc = pget(g, S.hptr, "float3");
        const pt = lerpProgress(2, "float3")(g, hc.v, S.hrest, S.hpass);
        err = g.val("math/abs", { a: g.val("math/sub", { a: prog, b: pt }) });
      } else err = g.val("math/abs", { a: g.val("math/sub", { a: prog, b: ease.q(g, t) }) });
      const sample0 = setVar(g, maxErr, g.val("math/max", { a: g.get(maxErr), b: err }));
      g.link(b0, "false", sample0);
      const sample = sample0;
      const inc = setVar(g, n, g.val("math/add", { a: g.get(n), b: g.i(1) }));
      g.link(first, "out", inc); g.link(markErr, "out", inc); g.link(sample, "out", inc);
      // done: remember when, then evaluate
      const sDone = setVar(g, doneAt, ts);
      g.link(interp, "done", sDone);
      // the verdict is taken after a fixed time, not on `done` (an engine that never activates done must still end red); the time is the
      // graph's own tick clock (onTick timeSinceStart), the clock the interpolation runs on: a flow/setDelay can run on a different clock
      // (the Sample Renderer's is a wall-clock setTimeout) and judge before a long interpolation has finished
      const judged = g.variable("bool", false);
      const late = g.node("flow/branch", { values: { condition: g.and([g.not(g.get(judged)), g.val("math/ge", { a: ts, b: g.f(dur + 0.4) })]) } });
      g.link(inc, "out", late);
      const markJudged = setVar(g, judged, g.b(true));
      g.link(late, "true", markJudged);
      c.setTails([{ node: markJudged, socket: "out" }]);
      const fin = pget(g, S.ptr, fx.sig);
      const rows = [
        g.not(g.get(errFired)), g.val("math/le", { a: g.get(maxErr), b: g.f(tolerance) }),
        g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: g.get(doneAt), b: g.f(dur) }) }), b: g.f(0.12) }),
        g.and([fin.ok, close(g, fx.sig, fin.v, S.pass)])
      ];
      // the interpolation itself moves the plate into view: a failed check puts the property back (RED MEANS FAIL)
      c.finish(g.and(rows), rows, null, () => pset(g, S.ptr, fx.sig, g.konst(fx.sig, S.rest)));
    }
  };
}

/** Invalid inputs: err only (l.4223-4233); a re-interpolation replaces the running one (l.4237, the first `done` never fires); pointer/set cancels it (l.4128). */
function errCell(): CellDef {
  return {
    id: "pointer/interpolate err", label: ["interpolate err", "bad duration, p, ptr"], covers: [...PTR_NODES, N("pointer/interpolate"), N("pointer/interpolate.config:pointer"), N("pointer/interpolate.config:type"), P("/nodes/{}/translation"), P("/extensions/KHR_interactivity/activeCamera/perspective/yfov")],
    spec: `${SPEC} l.4223-4233: duration NaN / infinite / negative, a p1 / p2 component NaN or infinite or a first component outside [0, 1], a read-only property, an unresolvable pointer and a null reference parameter all activate \`err\` (and neither \`out\` nor \`done\`)`,
    stage: (st) => { st.doc.json.nodes[st.checkNode].translation = [st.center[0], st.center[1], REST_Z]; return { ptr: `/nodes/${st.checkNode}/translation` }; },
    emit(c, S) {
      c.duration = 0.5;
      const g = c.g;
      const errs = g.variable("int", 0), outs = g.variable("int", 0), dones = g.variable("int", 0);
      const ok = { value: g.konst("float3", [0, 0, 0]), duration: g.f(0.1), p1: g.vec("float2", [0.25, 0.1]), p2: g.vec("float2", [0.75, 0.9]) };
      const cases: { ptr: string; sig: Sig; v: Record<string, Src>; params?: Record<string, Src> }[] = [
        { ptr: S.ptr, sig: "float3", v: { ...ok, duration: g.f(NaN) } },
        { ptr: S.ptr, sig: "float3", v: { ...ok, duration: g.f(-1) } },
        { ptr: S.ptr, sig: "float3", v: { ...ok, duration: g.f(Infinity) } },
        { ptr: S.ptr, sig: "float3", v: { ...ok, p1: g.vec("float2", [1.5, 0.1]) } },
        { ptr: S.ptr, sig: "float3", v: { ...ok, p2: g.vec("float2", [-0.5, 0.9]) } },
        { ptr: S.ptr, sig: "float3", v: { ...ok, p2: g.vec("float2", [0.75, NaN]) } },
        { ptr: "/extensions/KHR_interactivity/activeCamera/perspective/yfov", sig: "float", v: { value: g.f(1), duration: g.f(0.1), p1: ok.p1, p2: ok.p2 } },
        { ptr: "/myProperty", sig: "float", v: { value: g.f(1), duration: g.f(0.1), p1: ok.p1, p2: ok.p2 } },
        { ptr: "/nodes/{n}/translation", sig: "float3", v: { ...ok }, params: { n: g.nullRef() } }
      ];
      const incs = (node: number, socket: string, v: number): number => { const s = setVar(g, v, g.val("math/add", { a: g.get(v), b: g.i(1) })); g.link(node, socket, s); return s; };
      let prevTails: { node: number; socket: string }[] = [];
      cases.forEach((cs, k) => {
        const it = g.node("pointer/interpolate", { config: { pointer: cs.ptr, type: g.type(cs.sig) }, values: { ...cs.v, ...(cs.params ?? {}) } });
        if (k === 0) c.step(it, "in", null);
        else for (const t of prevTails) g.link(t.node, t.socket, it);
        const e = incs(it, "err", errs), o = incs(it, "out", outs), d = incs(it, "done", dones);
        prevTails = [{ node: e, socket: "out" }, { node: o, socket: "out" }, { node: d, socket: "out" }];
      });
      c.setTails(prevTails);
      void pset;
      const rows = [g.eq(g.get(errs), g.i(cases.length)), g.eq(g.get(outs), g.i(0)), g.eq(g.get(dones), g.i(0))];
      c.finish(g.and(rows), rows);
    }
  };
}

export function interpCells(): CellDef[] {
  const t = FX.find((f) => f.id === "translation")!;
  return [
    ...EASE.map((e) => interpCell(t, e)),
    ...FX.filter((f) => f.id !== "translation").map((f) => interpCell(f, EASE[0])),
    errCell()
  ];
}

/**
 * Rotation interpolated with slerp, judged tightly (l.4270: quaternions use slerp). A normalised linear interpolation (nlerp) of a 90 degree rotation deviates from the
 * constant angular speed of slerp by up to 0.046 of the progress at 25 % / 75 %, which the 0.07 tolerance of the cells above hides. Linear easing over 4 s with a tight
 * tolerance tells them apart; its own asset because of the duration.
 * The check is clock-independent. Engines advance an interpolation on their own clock (the previous tick, a wall clock), which on a slow host differs from the graph's
 * timeSinceStart by more than the tolerance, so the rotation is not compared with the eased time. The same flow activation also interpolates the translation of a hidden
 * helper node with the same duration and the same control points. Slerp makes the rotation angle advance in exact proportion to the eased parameter, so the rotation progress
 * (angle / 90 deg) equals the linear progress of the helper's translation at every tick, whatever time the engine feeds both; nlerp deviates by up to 0.046 (tolerance 0.015).
 */
export function slerpCells(): CellDef[] {
  return [interpCell(FX.find((f) => f.id === "rotation")!, EASE[1], 4, 0.015, "pointer/interpolate rotation slerp linear", true)];
}
