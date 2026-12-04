/**
 * animation/start, animation/stop, animation/stopAt (Specification.adoc l.4278-4457), the animation state pointers
 * /animations/{}/extensions/KHR_interactivity/* (l.4820-4854) and the interplay with KHR_animation_pointer channels that animate material
 * properties while the graph reads them with pointer/get.
 *
 * Every cell owns an animation (two keys, t = 0 and T = 1) that moves its check plate from behind the backplate (z = -0.0625) to the front
 * (z = 0.02) linearly, or animates a material property through a KHR_animation_pointer channel. A timeline of pointer/get samples (flow/setDelay
 * chains) checks isPlaying, playhead, virtualPlayhead, minTime, maxTime, the animated value and which `done` flows fired. Where the animation's end
 * state is the visible result the cell shows the check only when everything held, and a failure puts the plate back behind the backplate.
 */
import { CHECK_LAYER } from "../../geom/common";
import { LAYER_DZ } from "../../../cell/cell";
import { addSampler, addTrack, getAnimation } from "../../anim/common";
import type { CellDef, StageApi, SubCtx } from "../asset";
import type { GraphBuilder, Sig, Src } from "../graph";
import { PTR_NODES, PTR_SET, P, N, close, pget, pset } from "./kit";

const PASS_Z = CHECK_LAYER * LAYER_DZ;
const REST_Z = -0.0625;
const SPEC = "Specification.adoc";
const KI = "extensions/KHR_interactivity";
const DURATIONS: Record<string, number> = { "animation/start": 1.7, "animation/start speed": 1.1, "animation/start range": 1.1, "animation/start reverse": 1.6, "animation/start loop, stop": 3.6, "animation/stopAt": 2.1, "animation/stop": 1.7, "animation/start restart": 2.0, "animation/start equal times": 0.6 };

const ANIM_NODES = [N("animation/start"), N("animation/start.config:"), N("event/onStart"), N("flow/setDelay"), N("variable/set"), N("variable/get"), N("flow/branch")].filter((x) => !x.endsWith(":"));
const STATE_PTRS = (form: "[]" | "{}"): string[] => ["isPlaying", "minTime", "maxTime", "playhead", "virtualPlayhead"].map((k) => P(`/animations/${form}/${KI}/${k}`));

export interface Env { c: SubCtx; g: GraphBuilder; S: { anim: number; node: number; mat?: number; ptr: string; form: "int" | "ref" } }
const setVar = (g: GraphBuilder, v: number, e: Src): number => g.node("variable/set", { config: { variables: [v] }, values: { [String(v)]: e } });

export function stagePlate(st: StageApi, opts: { dur?: number } = {}) {
  const [cx, cy] = st.center;
  st.doc.json.nodes[st.checkNode].translation = [cx, cy, REST_Z];
  const anim = getAnimation(st.doc, st.doc.json.animations?.length ?? 0);
  addTrack(st.doc, anim, st.checkNode, { path: "translation", interp: "LINEAR", times: [0, opts.dur ?? 1], values: [[cx, cy, REST_Z], [cx, cy, PASS_Z]] });
  const idx = st.doc.json.animations.length - 1;
  st.sim.pointer = `/nodes/${st.checkNode}/translation`;
  st.sim.value = [cx, cy, PASS_Z];
  return { anim: idx, node: st.checkNode, ptr: `/nodes/${st.checkNode}/translation`, rest: [cx, cy, REST_Z] as number[] };
}

/** State of an animation through the int (`[a]`) or reference (`{a}`) template. */
export function state(env: Env, which: string[] = ["isPlaying", "minTime", "maxTime", "playhead", "virtualPlayhead"]): Record<string, Src> {
  const g = env.g;
  const out: Record<string, Src> = {};
  const ref = env.S.form === "ref" ? pget(g, "/animations/[a]", "ref", { a: g.i(env.S.anim) }).v : undefined;
  for (const k of which) {
    const sig: Sig = k === "isPlaying" ? "bool" : "float";
    out[k] = ref ? pget(g, `/animations/{a}/${KI}/${k}`, sig, { a: ref }).v : pget(g, `/animations/[a]/${KI}/${k}`, sig, { a: g.i(env.S.anim) }).v;
  }
  return out;
}
export const animRef = (env: Env): Src => pget(env.g, "/animations/[a]", "ref", { a: env.g.i(env.S.anim) }).v;
export const approx = (g: GraphBuilder, a: Src, b: number, tol = 0.06): Src => g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a, b: g.f(b) }) }), b: g.f(tol) });
/** z progress (0..1) of the plate between rest and pass. */
export const zProgress = (env: Env): Src => {
  const g = env.g;
  const v = pget(g, env.S.ptr, "float3").v;
  const z = g.out(g.node("math/extract3", { values: { a: v } }), "2");
  return g.val("math/div", { a: g.val("math/sub", { a: z, b: g.f(REST_Z) }), b: g.f(PASS_Z - REST_Z) });
};

/** Run `points` (time, capture expression) as a flow/setDelay chain after the current tail; returns readers of the captured values. */
export function timeline(env: Env, points: { t: number; name: string; expr: () => Src }[]): Src[] {
  const { c, g } = env;
  let prev = 0;
  const out: Src[] = [];
  for (const p of points) {
    const d = g.node("flow/setDelay", { values: { duration: g.f(p.t - prev) } });
    c.step(d, "in", "done");
    const v = g.variable("bool", false, `TestResult_${p.name}_${c.id}`);
    c.step(setVar(g, v, p.expr()));
    out.push(g.get(v));
    prev = p.t;
  }
  c.duration = Math.max(c.duration, prev + 0.3);
  return out;
}
export const flag = (env: Env, node: number, socket: string, name: string): Src => {
  const g = env.g;
  const v = g.variable("bool", false, `TestResult_${name}_${env.c.id}`);
  g.link(node, socket, setVar(g, v, g.b(true)));
  return g.get(v);
};
export const startNode = (env: Env, a: number, b: number, speed: number, anim?: Src): number =>
  env.g.node("animation/start", { values: { animation: anim ?? animRef(env), startTime: env.g.f(a), endTime: env.g.f(b), speed: env.g.f(speed) } });
export const finishRevealed = (env: Env, rows: Src[], visible: boolean) => {
  const g = env.g;
  const pass = g.and(rows);
  if (visible) env.c.finish(pass, rows, null, () => pset(g, env.S.ptr, "float3", g.konst("float3", (env.S as unknown as { rest: number[] }).rest)));
  else env.c.finish(pass, rows);
};

/**
 * Cells whose animation moves the check plate itself (rest -> front): a failed row must put the plate back behind the backplate, otherwise a wrong animation
 * (forward instead of backward, no loop, ...) would end in front of the X on its own and show the green check although a row failed (RED MEANS FAIL).
 */
export const finishHidden = (env: Env, rows: Src[]): void => {
  const g = env.g;
  env.c.finish(g.and(rows), rows, undefined, () => pset(g, env.S.ptr, "float3", g.konst("float3", (env.S as unknown as { rest: number[] }).rest)));
};

export function animationCells(): CellDef[] {
  const cells: CellDef[] = [];
  const add = (id: string, label: string[], spec: string, covers: string[], form: "int" | "ref", body: (env: Env) => void, stage: (st: StageApi) => unknown = (st) => stagePlate(st)): void => {
    cells.push({
      id, label, spec, covers: [...PTR_NODES, ...ANIM_NODES, ...covers],
      stage(st) { return { ...(stage(st) as object), form }; },
      emit(c, S) { c.duration = DURATIONS[id] ?? 2; body({ c, g: c.g, S }); }
    });
  };
  const preState = (env: Env): Src[] => {
    const g = env.g;
    const s = state(env);
    const v = g.variable("bool", false, `TestResult_Pre_${env.c.id}`);
    env.c.step(setVar(g, v, g.and([g.not(s.isPlaying), approx(g, s.playhead, 0, 1e-9), approx(g, s.virtualPlayhead, 0, 1e-9), approx(g, s.minTime, 0, 1e-9), approx(g, s.maxTime, 1, 1e-9)])));
    return [g.get(v)];
  };

  add("animation/start", ["animation/start", "[a] template, to the end"], `${SPEC} l.4284-4398: starts at 0, ends at maxTime, speed 1: done after 1 s, the plate ends in front; state pointers l.4820-4854 (before start: not playing, playhead 0; during: playing; after: not playing, playhead = virtualPlayhead = 1)`,
    [N("animation/start"), ...STATE_PTRS("[]"), P("/animations/{}"), P("/animations.length")], "int", (env) => {
      const { g, c } = env;
      const pre = preState(env);
      const st = startNode(env, 0, 1, 1);
      c.step(st, "in", "out");
      const done = flag(env, st, "done", "Done");
      const mid = timeline(env, [{ t: 0.5, name: "Mid", expr: () => { const s = state(env); return g.and([s.isPlaying, approx(g, s.playhead, 0.5), approx(g, s.virtualPlayhead, 0.5), approx(g, zProgress(env), 0.5), g.not(done)]); } }, { t: 1.3, name: "End", expr: () => { const s = state(env); return g.and([done, g.not(s.isPlaying), approx(g, s.playhead, 1, 1e-6), approx(g, s.virtualPlayhead, 1, 1e-6), approx(g, zProgress(env), 1, 1e-4)]); } }]);
      finishRevealed(env, [...pre, ...mid], true);
    });
  add("animation/start speed", ["animation/start", "{a} template, speed 2"], `${SPEC} l.4300, l.4329-4333: speed 2 doubles the playback rate: playhead 0.6 after 0.3 s, done after 0.5 s; state through reference templates {a}`,
    [N("animation/start"), ...STATE_PTRS("{}"), P("/animations/{}")], "ref", (env) => {
      const { g, c } = env;
      const pre = preState(env);
      const st = startNode(env, 0, 1, 2);
      c.step(st, "in", "out");
      const done = flag(env, st, "Done", "Done");
      void done;
      const dn = flag(env, st, "done", "Done2");
      const rows = timeline(env, [{ t: 0.3, name: "Mid", expr: () => { const s = state(env); return g.and([s.isPlaying, approx(g, s.playhead, 0.6), g.not(dn)]); } }, { t: 0.8, name: "End", expr: () => { const s = state(env); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 1, 1e-6)]); } }]);
      finishRevealed(env, [...pre, ...rows], true);
    });
  add("animation/start range", ["animation/start", "start 0.25, end 0.75"], `${SPEC} l.4291-4297, l.4342-4366: only the range [0.25, 0.75] plays (0.5 s): the plate stops at the 75 % pose, playhead = virtualPlayhead = 0.75`,
    [N("animation/start")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 0.25, 0.75, 1);
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [{ t: 0.25, name: "Mid", expr: () => approx(g, state(env, ["playhead"]).playhead, 0.5) }, { t: 0.8, name: "End", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 0.75, 1e-6), approx(g, s.virtualPlayhead, 0.75, 1e-6), approx(g, zProgress(env), 0.75, 1e-4)]); } }]);
      finishHidden(env, rows);
    });
  add("animation/start reverse", ["animation/start", "start 1, end 0 (backwards)"], `${SPEC} l.4349-4352: startTime > endTime plays backwards: at 0.25 s the playhead is 0.75, at the end 0 and the plate is behind the backplate again`,
    [N("animation/start")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 1, 0, 1);
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [{ t: 0.25, name: "Mid", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([s.isPlaying, approx(g, s.playhead, 0.75)]); } }, { t: 1.2, name: "End", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 0, 1e-6), approx(g, s.virtualPlayhead, 0, 1e-6), approx(g, zProgress(env), 0, 1e-4)]); } }]);
      finishHidden(env, rows);
    });
  add("animation/start loop, stop", ["animation/start + stop", "end = Inf; stop keeps pose"], `${SPEC} l.4312 (endTime +Infinity loops), l.4291-4297 (effective timestamp wraps), l.4410-4423 (animation/stop: values kept, done never fires): after 1.5 s the playhead is 0.5 and the virtual playhead 1.5`,
    [N("animation/start"), N("animation/stop")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 0, Infinity, 1);
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const hold = g.variable("float", -1, `TestResult_Hold_${c.id}`);
      const during = timeline(env, [{ t: 1.5, name: "Loop", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([s.isPlaying, approx(g, s.playhead, 0.5), approx(g, s.virtualPlayhead, 1.5), g.not(dn)]); } }]);
      const stop = g.node("animation/stop", { values: { animation: animRef(env) } });
      c.step(stop, "in", "out");
      c.step(setVar(g, hold, state(env, ["playhead"]).playhead));
      const after = timeline(env, [{ t: 1.8, name: "Stopped", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([g.not(s.isPlaying), g.eq(s.playhead, g.get(hold)), g.not(dn)]); } }]);
      void during;
      finishHidden(env, [...during, ...after]);
    });
  add("animation/stopAt", ["animation/stopAt", "loop, stop at 1.5"], `${SPEC} l.4426-4457, l.4361-4366: stopAt(1.5) on a looping animation: the stopAt done flow fires at 1.5 s (the start done never), the animation applies the pose at 1.5 (playhead 0.5, virtualPlayhead 1.5) and stops`,
    [N("animation/start"), N("animation/stopAt")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 0, Infinity, 1);
      c.step(st, "in", "out");
      const startDone = flag(env, st, "done", "StartDone");
      const sa = g.node("animation/stopAt", { values: { animation: animRef(env), stopTime: g.f(1.5) } });
      c.step(sa, "in", "out");
      const stopDone = flag(env, sa, "done", "StopDone");
      const rows = timeline(env, [{ t: 1.3, name: "Before", expr: () => state(env, ["isPlaying"]).isPlaying }, { t: 1.8, name: "After", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([g.not(s.isPlaying), stopDone, g.not(startDone), approx(g, s.playhead, 0.5, 1e-6), approx(g, s.virtualPlayhead, 1.5, 1e-6)]); } }]);
      finishHidden(env, rows);
    });
  add("animation/stop", ["animation/stop", "keeps the current pose"], `${SPEC} l.4399-4425: stopping at 0.4 s keeps the animated property at its current value, the start done flow is never activated`,
    [N("animation/start"), N("animation/stop")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 0, 1, 1);
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const t1 = timeline(env, [{ t: 0.4, name: "Run", expr: () => state(env, ["isPlaying"]).isPlaying }]);
      const stop = g.node("animation/stop", { values: { animation: animRef(env) } });
      c.step(stop, "in", "out");
      const z0 = g.variable("float", -1, `TestResult_Z_${c.id}`);
      c.step(setVar(g, z0, zProgress(env)));
      const t2 = timeline(env, [{ t: 1.4, name: "Held", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([g.not(s.isPlaying), g.not(dn), approx(g, s.playhead, 0.4, 0.07), approx(g, zProgress(env), 0.4, 0.07), g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: zProgress(env), b: g.get(z0) }) }), b: g.f(1e-6) })]); } }]);
      finishHidden(env, [...t1, ...t2]);
    });
  add("animation/start restart", ["animation/start twice", "second replaces the first"], `${SPEC} l.4332-4336 (step 6): a second animation/start of the same animation removes the running entry; the first done flow MUST NOT be activated`,
    [N("animation/start")], "int", (env) => {
      const { g, c } = env;
      const s1 = startNode(env, 0, 1, 1);
      c.step(s1, "in", "out");
      const d1 = flag(env, s1, "done", "Done1");
      timeline(env, [{ t: 0.4, name: "Mid", expr: () => g.b(true) }]);
      const s2 = startNode(env, 0, 1, 1);
      c.step(s2, "in", "out");
      const d2 = flag(env, s2, "done", "Done2");
      const rows = timeline(env, [{ t: 1.0, name: "Second", expr: () => g.and([g.not(d1), g.not(d2), state(env, ["isPlaying"]).isPlaying]) }, { t: 1.7, name: "Done", expr: () => g.and([g.not(d1), d2, g.not(state(env, ["isPlaying"]).isPlaying)]) }]);
      finishHidden(env, rows);
    });
  add("animation/start equal times", ["animation/start", "start = end = 0.5"], `${SPEC} l.4337-4344 (update step 1): startTime = endTime applies the pose at that time once, then done: playhead 0.5, not playing`,
    [N("animation/start")], "int", (env) => {
      const { g, c } = env;
      const st = startNode(env, 0.5, 0.5, 1);
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [{ t: 0.3, name: "Applied", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 0.5, 1e-6), approx(g, s.virtualPlayhead, 0.5, 1e-6), approx(g, zProgress(env), 0.5, 1e-4)]); } }]);
      finishHidden(env, rows);
    });

  // an asset with a behaviour graph: animations never play unless the graph starts them (l.182-186)
  cells.push({
    id: "animation not autoplayed", label: ["animation, no start", "graph-controlled"], covers: [...PTR_NODES, ...PTR_SET, N("flow/setDelay"), N("pointer/set")],
    spec: `${SPEC} l.182-186: in an asset that has a behaviour graph all glTF animations are controlled by the graph and MUST NOT play automatically. The check plate's animation (it keeps the plate behind the backplate for 5 s) is never started by the graph, which writes the plate's translation at 0.4 s: an engine that auto-plays the animation keeps overwriting that write and the red X stays`,
    stage: (st) => {
      const [cx, cy] = st.center;
      st.doc.json.nodes[st.checkNode].translation = [cx, cy, REST_Z];
      const anim = getAnimation(st.doc, st.doc.json.animations?.length ?? 0);
      addTrack(st.doc, anim, st.checkNode, { path: "translation", interp: "LINEAR", times: [0, 5], values: [[cx, cy, REST_Z], [cx, cy, REST_Z]] });
      st.sim.pointer = `/nodes/${st.checkNode}/translation`;
      st.sim.value = [cx, cy, PASS_Z];
      return { anim: st.doc.json.animations.length - 1 };
    },
    emit(c, S) {
      c.duration = 0.7;
      const g = c.g;
      const d = g.node("flow/setDelay", { values: { duration: g.f(0.4) } });
      g.nodes[d].extras = { anim: S.anim } as never;
      c.step(d, "in", "done");
      // the cell's own reveal (pointer/set of the plate's translation) is the check; nothing else to compare
      c.finish(g.b(true));
    }
  });

  // err flows
  cells.push({
    id: "animation err flows", label: ["animation err", "start / stop / stopAt"], covers: [...PTR_NODES, N("animation/start"), N("animation/stop"), N("animation/stopAt")],
    spec: `${SPEC} l.4320-4330 (start: null reference, NaN startTime / endTime, infinite startTime, speed NaN / infinite / <= 0 -> err), l.4409-4412 (stop: null reference -> err), l.4440-4447 (stopAt: null reference, NaN stopTime -> err)`,
    stage: (st) => stagePlate(st),
    emit(c, S) {
      c.duration = 0.4;
      const g = c.g;
      const errs = g.variable("int", 0), outs = g.variable("int", 0);
      const a = pget(g, "/animations/[a]", "ref", { a: g.i(S.anim) }).v;
      const mk = (anim: Src, sT: number, eT: number, sp: number) => () => g.node("animation/start", { values: { animation: anim, startTime: g.f(sT), endTime: g.f(eT), speed: g.f(sp) } });
      const nodes: (() => number)[] = [
        mk(g.nullRef(), 0, 1, 1), mk(a, NaN, 1, 1), mk(a, Infinity, 1, 1), mk(a, 0, NaN, 1), mk(a, 0, 1, 0), mk(a, 0, 1, -1), mk(a, 0, 1, NaN), mk(a, 0, 1, Infinity),
        () => g.node("animation/stop", { values: { animation: g.nullRef() } }),
        () => g.node("animation/stopAt", { values: { animation: g.nullRef(), stopTime: g.f(1) } }),
        () => g.node("animation/stopAt", { values: { animation: a, stopTime: g.f(NaN) } })
      ];
      // none of the 11 calls activates `out` (stop(null), stopAt(null), stopAt(NaN) -> err as well)
      let prev: { node: number; socket: string }[] = [];
      nodes.forEach((make, k) => {
        const n = make();
        if (k === 0) c.step(n, "in", null);
        else for (const t of prev) g.link(t.node, t.socket, n);
        const e = setVar(g, errs, g.val("math/add", { a: g.get(errs), b: g.i(1) }));
        const o = setVar(g, outs, g.val("math/add", { a: g.get(outs), b: g.i(1) }));
        g.link(n, "err", e); g.link(n, "out", o);
        prev = [{ node: e, socket: "out" }, { node: o, socket: "out" }];
      });
      c.setTails(prev);
      const rows = [g.eq(g.get(errs), g.i(nodes.length)), g.eq(g.get(outs), g.i(0))];
      c.finish(g.and(rows), rows);
    }
  });

  // KHR_animation_pointer: animate material properties through pointer channels while the graph reads them
  const pointerAnim = (id: string, label: string[], spec: string, tmpl: string, sig: Sig, from: number[], to: number[], tweak: (m: any) => void, comp: number, rest: number[]): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
    cells.push({
      id, label, spec, covers: [...PTR_NODES, ...ANIM_NODES, P(tmpl), N("flow/setDelay")],
      stage(st) {
        st.uses("KHR_animation_pointer");
        st.doc.json.nodes[st.checkNode].translation = [st.center[0], st.center[1], PASS_Z];
        const m = st.ownMaterial();
        tweak(st.doc.json.materials[m]);
        const ptr = tmpl.replace("{}", String(m));
        const anim = getAnimation(st.doc, st.doc.json.animations?.length ?? 0);
        const track = { path: (sig === "float" ? "weights" : sig === "float3" ? "translation" : "rotation") as "weights", interp: "LINEAR" as const, times: [0, 1], values: [from, to] };
        const s = addSampler(st.doc, anim, track);
        anim.channels.push({ sampler: s, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer: ptr } } } });
        st.sim.pointer = ptr;
        st.sim.value = to.length === 1 ? to[0] : to;
        return { anim: st.doc.json.animations.length - 1, node: st.checkNode, ptr, form: "int" as const, rest };
      },
      emit(c, S) {
        c.duration = 1.7;
        const g = c.g;
        const env: Env = { c, g, S };
        const read = () => { const v = pget(g, S.ptr, sig); return { v: v.v, ok: v.ok }; };
        const progress = (v: Src): Src => g.val("math/div", { a: g.val("math/sub", { a: sig === "float" ? v : g.out(g.node(`math/extract${sig.slice(5)}`, { values: { a: v } }), String(comp)), b: g.f(from[comp]) }), b: g.f(to[comp] - from[comp]) });
        const g0 = read();
        const preV = g.variable("bool", false, `TestResult_Pre_${c.id}`);
        c.step(setVar(g, preV, g.and([g0.ok, close(g, sig, g0.v, sig === "float" ? from[0] : from)])));
        const st = startNode(env, 0, 1, 1);
        c.step(st, "in", "out");
        const dn = flag(env, st, "done", "Done");
        const rows = timeline(env, [
          { t: 0.5, name: "Mid", expr: () => { const r = read(); return g.and([r.ok, approx(g, progress(r.v), 0.5), state(env, ["isPlaying"]).isPlaying, g.not(dn)]); } },
          { t: 1.3, name: "End", expr: () => { const r = read(); return g.and([r.ok, close(g, sig, r.v, sig === "float" ? to[0] : to), dn, g.not(state(env, ["isPlaying"]).isPlaying)]); } }
        ]);
        const all = [g.get(preV), ...rows];
        c.finish(g.and(all), all, null, () => pset(g, S.ptr, sig, g.konst(sig, sig === "float" ? S.rest[0] : S.rest)));
      }
    });
  };
  /**
   * l.3891 "If the property being accessed is also affected by a currently active animation, the animation state MUST be applied before getting and/or setting the
   * property value via pointers" (audit row I24). A KHR_animation_pointer channel drives /materials/{m}/pbrMetallicRoughness/roughnessFactor linearly from 0 to 1 over 1 s (a tick of 1/60 s is 1.7).
   *  t = 0.30  one flow activation: (a) the property equals the playhead within 0.003 (a get that returns the state of an earlier update lags by a tick or more);
   *            (b) pointer/set 0.77 (far from the animated value ~0.3), then get: exactly 0.77 (the animation state is applied BEFORE the write, not over it);
   *  t = 0.45  the active animation drives the property again (value = playhead within 0.003, not 0.77).
   * Mutants (ptr/mutants.ts): anim-state-after-set (the write is overwritten before it is read back), anim-get-stale (get lags one tick), anim-write-sticks (the write detaches the property).
   */
  cells.push({
    id: "KHR_animation_pointer state before get and set", label: ["animation_pointer", "state applied first"],
    spec: `${SPEC} l.3891: an active KHR_animation_pointer animation of /materials/{}/pbrMetallicRoughness/roughnessFactor: pointer/get returns the animation state of the current time (consistent with the playhead), pointer/set is applied on top of that state and reads back as written, the next animation update drives the property again (l.4356-4383)`,
    covers: [...PTR_NODES, ...PTR_SET, ...ANIM_NODES, P("/materials/{}/pbrMetallicRoughness/roughnessFactor"), N("flow/setDelay")],
    stage(st) {
      st.uses("KHR_animation_pointer");
      const m = st.scene.material({ name: `in.anim.${st.index}` });
      const pbr = (st.doc.json.materials[m].pbrMetallicRoughness ??= {});
      pbr.roughnessFactor = 0;
      const ptr = `/materials/${m}/pbrMetallicRoughness/roughnessFactor`;
      const anim = getAnimation(st.doc, st.doc.json.animations?.length ?? 0);
      const sampler = addSampler(st.doc, anim, { path: "weights", interp: "LINEAR", times: [0, 1], values: [[0], [1]] });
      anim.channels.push({ sampler, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer: ptr } } } });
      return { anim: st.doc.json.animations.length - 1, node: st.checkNode, ptr, form: "int" as const };
    },
    emit(c, S) {
      c.duration = 0.9; // declared first: the duration scan (module.ts durationOf) emits without a stage and throws before the end
      const g = c.g;
      const env: Env = { c, g, S };
      const W = 0.77;
      const follows = (): Src => {
        const ph = state(env, ["playhead"]).playhead;
        const v = pget(g, S.ptr, "float");
        g.role(v.node, "anim-get");
        return g.and([v.ok, g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: v.v, b: ph }) }), b: g.f(0.003) }), approx(g, ph, 0.3, 0.1)]);
      };
      const var1 = g.variable("bool", false, `TestResult_Follow1_${c.id}`), var2 = g.variable("bool", false, `TestResult_Written_${c.id}`), var3 = g.variable("bool", false, `TestResult_Follow2_${c.id}`);
      const start = startNode(env, 0, 1, 1);
      c.step(start, "in", "out");
      const d1 = g.node("flow/setDelay", { values: { duration: g.f(0.3) } });
      c.step(d1, "in", "done");
      c.step(setVar(g, var1, follows()));
      const set = pset(g, S.ptr, "float", g.f(W));
      c.step(set);
      const back = pget(g, S.ptr, "float");
      g.role(back.node, "anim-readback");
      c.step(setVar(g, var2, g.and([back.ok, close(g, "float", back.v, W)])));
      const d2 = g.node("flow/setDelay", { values: { duration: g.f(0.15) } });
      c.step(d2, "in", "done");
      const ph2 = state(env, ["playhead"]).playhead;
      const again = pget(g, S.ptr, "float");
      g.role(again.node, "anim-again");
      c.step(setVar(g, var3, g.and([again.ok, g.val("math/le", { a: g.val("math/abs", { a: g.val("math/sub", { a: again.v, b: ph2 }) }), b: g.f(0.003) }, ), approx(g, ph2, 0.45, 0.1)])));
      const rows = [g.get(var1), g.get(var2), g.get(var3)];
      c.finish(g.and(rows), rows);
    }
  });
  const alphaPlate = (m: any) => { m.alphaMode = "MASK"; m.alphaCutoff = 0.5; m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0]; }; // eslint-disable-line @typescript-eslint/no-explicit-any
  pointerAnim("KHR_animation_pointer baseColorFactor", ["animation_pointer", "baseColorFactor alpha"], `${SPEC} l.4278-4366 with KHR_animation_pointer: a pointer channel animates /materials/{}/pbrMetallicRoughness/baseColorFactor from alpha 0 to 1 while pointer/get reads the animated value; the plate appears when the animation completes`,
    "/materials/{}/pbrMetallicRoughness/baseColorFactor", "float4", [1, 1, 1, 0], [1, 1, 1, 1], alphaPlate, 3, [1, 1, 1, 0]);
  pointerAnim("KHR_animation_pointer emissiveFactor", ["animation_pointer", "emissiveFactor"], `${SPEC} l.4278-4366 with KHR_animation_pointer: a pointer channel animates /materials/{}/emissiveFactor from black to white; the black material shows its emissive check texture only when the channel ran`,
    "/materials/{}/emissiveFactor", "float3", [0, 0, 0], [1, 1, 1], (m) => { m.emissiveTexture = m.pbrMetallicRoughness.baseColorTexture; m.pbrMetallicRoughness.baseColorTexture = undefined; m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; m.emissiveFactor = [0, 0, 0]; }, 0, [0, 0, 0]);
  pointerAnim("KHR_animation_pointer alphaCutoff", ["animation_pointer", "alphaCutoff 0.75 -> 0.25"], `${SPEC} l.4278-4366 with KHR_animation_pointer: /materials/{}/alphaCutoff animated from 0.75 to 0.25 (a plate of alpha 0.5 appears when the cutoff drops below it)`,
    "/materials/{}/alphaCutoff", "float", [0.75], [0.25], (m) => { m.alphaMode = "MASK"; m.alphaCutoff = 0.75; m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0.5]; }, 0, [0.75]);
  return cells;
}
