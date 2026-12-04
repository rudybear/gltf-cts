/**
 * `interactivity.audit.anim`: animation rows of docs/gap-audit.md B11: animation/start timestamps outside [0, T] (start beyond T, negative start,
 * endTime -Infinity) and animation/stopAt edge cases. Same staging as ptr/animation.ts (the check plate owns a two-key animation moving it from behind
 * the backplate to the front, T = 1; state pointers and timeline samples through flow/setDelay chains), graph-rewrite mutants of their own.
 */
import type { CellDef } from "./asset";
import { graphOf } from "./mutants";
import { TABLE_MUTANT_IDS } from "./mutantsTable";
import type { Mutant, Params } from "../types";
import { N } from "./ptr/kit";
import { animRef, approx, flag, finishHidden, startNode, stagePlate, state, timeline, type Env } from "./ptr/animation";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const B = (slug: string) => `KHR_interactivity/behaviour.${slug}`;
const SPEC = "Specification.adoc";
const ANIM_NODES = [N("animation/start"), N("event/onStart"), N("flow/setDelay"), N("variable/set"), N("variable/get"), N("flow/branch"), N("pointer/get")];

export const ANIM_AUDIT_IDS = {
  beyond: "animation/start start beyond T",
  negative: "animation/start negative start",
  negInf: "animation/start endTime -Infinity",
  stopAtEdge: "animation/stopAt edge cases"
} as const;

export function auditAnimCells(): CellDef[] {
  const cells: CellDef[] = [];
  const add = (id: string, label: string[], spec: string, covers: string[], dur: number, body: (env: Env) => void): void => {
    cells.push({
      id, label, spec, covers: [...ANIM_NODES, ...covers],
      stage(st) { return { ...stagePlate(st), form: "int" }; },
      emit(c, S) { c.duration = dur; body({ c, g: c.g, S }); }
    });
  };

  add(ANIM_AUDIT_IDS.beyond, ["animation/start", "start 1.25 > T = 1"], `${SPEC} l.4302-4318 (requested timestamps map into [0, T] modulo T): start 1.25, end 2 with T = 1: after 0.25 s the requested time is 1.5, the effective playhead 0.5; done after 0.75 s with the pose of time 1`,
    [N("animation/start"), B("animation-start-time-wrap")], 1.4, (env) => {
      const { g, c } = env;
      const st = startNode(env, 1.25, 2, 1);
      g.role(st, "wrap-start");
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [
        { t: 0.25, name: "Mid", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([s.isPlaying, approx(g, s.playhead, 0.5), approx(g, s.virtualPlayhead, 1.5), g.not(dn)]); } },
        { t: 1.0, name: "End", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 1)]); } }
      ]);
      finishHidden(env, rows);
    });

  add(ANIM_AUDIT_IDS.negative, ["animation/start", "start -0.25 < 0"], `${SPEC} l.4302-4318 (r <= 0: s = floor(r / T), t = r - s * T): start -0.25, end 0.5: after 0.1 s r = -0.15 and the effective playhead 0.85, after 0.4 s r = 0.15 and playhead 0.15`,
    [N("animation/start"), B("animation-start-time-wrap")], 1.3, (env) => {
      const { g, c } = env;
      const st = startNode(env, -0.25, 0.5, 1);
      g.role(st, "wrap-start");
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [
        { t: 0.1, name: "Neg", expr: () => { const s = state(env, ["isPlaying", "playhead", "virtualPlayhead"]); return g.and([s.isPlaying, approx(g, s.playhead, 0.85), approx(g, s.virtualPlayhead, -0.15)]); } },
        { t: 0.4, name: "Pos", expr: () => approx(g, state(env, ["playhead"]).playhead, 0.15) },
        { t: 1.0, name: "End", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([dn, g.not(s.isPlaying), approx(g, s.playhead, 0.5)]); } }
      ]);
      finishHidden(env, rows);
    });

  add(ANIM_AUDIT_IDS.negInf, ["animation/start", "end = -Infinity"], `${SPEC} l.4322-4328 authoring tips ("to loop infinitely in reverse direction, set the endTime to negative infinity"): start 0.25 plays backwards for ever: playhead 0.15 after 0.1 s, 0.75 after 0.5 s (r = -0.25), still playing after 1.3 s, done never`,
    [N("animation/start"), N("animation/stop"), B("animation-start-time-wrap"), B("animation-direction-and-speed")], 1.8, (env) => {
      const { g, c } = env;
      const st = startNode(env, 0.25, -Infinity, 1);
      g.role(st, "wrap-start");
      c.step(st, "in", "out");
      const dn = flag(env, st, "done", "Done");
      const rows = timeline(env, [
        { t: 0.1, name: "Back", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([s.isPlaying, approx(g, s.playhead, 0.15)]); } },
        { t: 0.5, name: "Wrapped", expr: () => { const s = state(env, ["playhead", "virtualPlayhead"]); return g.and([approx(g, s.playhead, 0.75), approx(g, s.virtualPlayhead, -0.25)]); } },
        { t: 1.3, name: "Looping", expr: () => g.and([state(env, ["isPlaying"]).isPlaying, g.not(dn)]) }
      ]);
      const stop = g.node("animation/stop", { values: { animation: animRef(env) } });
      c.step(stop, "in", "out");
      finishHidden(env, rows);
    });

  add(ANIM_AUDIT_IDS.stopAtEdge, ["animation/stopAt", "not playing, beyond end"], `${SPEC} l.4451-4456 (stopAt of an animation that is not playing only activates out), l.4368-4375 (a stop time at or beyond the end time never stops: the animation completes and the START done fires, the stopAt done never): stopAt(0.5) before the start, then start(0, 1) + stopAt(2)`,
    [N("animation/start"), N("animation/stopAt"), B("animation-stopat-edge-cases")], 1.8, (env) => {
      const { g, c } = env;
      const early = g.node("animation/stopAt", { values: { animation: animRef(env), stopTime: g.f(0.5) } });
      c.step(early, "in", "out");
      const earlyDone = flag(env, early, "done", "EarlyDone");
      const earlyOut = flag(env, early, "out", "EarlyOut");
      void earlyOut;
      const st = startNode(env, 0, 1, 1);
      c.step(st, "in", "out");
      const startDone = flag(env, st, "done", "StartDone");
      const late = g.node("animation/stopAt", { values: { animation: animRef(env), stopTime: g.f(2) } });
      g.role(late, "stopat-beyond");
      c.step(late, "in", "out");
      const lateDone = flag(env, late, "done", "LateDone");
      const rows = timeline(env, [
        { t: 0.5, name: "Running", expr: () => state(env, ["isPlaying"]).isPlaying },
        { t: 1.4, name: "Completed", expr: () => { const s = state(env, ["isPlaying", "playhead"]); return g.and([startDone, g.not(lateDone), g.not(earlyDone), g.not(s.isPlaying), approx(g, s.playhead, 1)]); } }
      ]);
      finishHidden(env, rows);
    });

  return cells;
}

// ---- graph rewrites -----------------------------------------------------------------------------------------------------------------
interface AnimMut { id: string; description: string; cell: string; covers: string[]; rewrite(g: J): void }
const idxOf = (g: J, role: string): number[] => (g.nodes as J[]).map((n, i) => (n.extras?.sem === role ? i : -1)).filter((i) => i >= 0);
const typeIdx = (g: J, sig: string): number => { let i = g.types.findIndex((t: J) => t.signature === sig); if (i < 0) i = g.types.push({ signature: sig }) - 1; return i; };
const lit = (g: J, sig: string, v: number[]): J => ({ type: typeIdx(g, sig), value: v });

const ANIM_MUTS: AnimMut[] = [
  { id: "anim-start-time-clamped", description: "animation/start clamps the requested timestamps into [0, T] instead of wrapping them (start 1.25 -> 1, -0.25 -> 0)", cell: ANIM_AUDIT_IDS.beyond, covers: [B("animation-start-time-wrap")],
    rewrite: (g) => { for (const i of idxOf(g, "wrap-start")) { const n = g.nodes[i]; if (n.values.startTime.value) n.values.startTime = lit(g, "float", [Math.min(1, Math.max(0, n.values.startTime.value[0]))]); } } },
  { id: "anim-negative-start-clamped", description: "animation/start clamps a negative start time to 0 (no wrap to the end of the animation)", cell: ANIM_AUDIT_IDS.negative, covers: [B("animation-start-time-wrap")],
    rewrite: (g) => { for (const i of idxOf(g, "wrap-start")) { const n = g.nodes[i]; if (n.values.startTime.value) n.values.startTime = lit(g, "float", [Math.min(1, Math.max(0, n.values.startTime.value[0]))]); } } },
  { id: "anim-neg-infinity-ends", description: "animation/start with endTime -Infinity plays back to time 0 once and finishes instead of looping in reverse", cell: ANIM_AUDIT_IDS.negInf, covers: [B("animation-start-time-wrap"), B("animation-direction-and-speed")],
    rewrite: (g) => { for (const i of idxOf(g, "wrap-start")) g.nodes[i].values.endTime = lit(g, "float", [0]); } },
  { id: "anim-stopat-beyond-end-stops", description: "animation/stopAt with a stop time beyond the end time stops the animation at the end (start done never fires, the stopAt done does)", cell: ANIM_AUDIT_IDS.stopAtEdge, covers: [B("animation-stopat-edge-cases")],
    rewrite: (g) => { for (const i of idxOf(g, "stopat-beyond")) g.nodes[i].values.stopTime = lit(g, "float", [0.5]); } }
];
for (const m of ANIM_MUTS) TABLE_MUTANT_IDS.add(m.id);

export function auditAnimMutants(cells: (p: Params) => CellDef[]): Mutant[] {
  return ANIM_MUTS.map((m) => ({
    id: m.id, description: m.description, covers: m.covers,
    mutate: (p: Params) => ({ ...p, mutant: m.id }),
    appliesTo: (p: Params) => (cells(p) ?? []).some((c) => c.id === m.cell),
    rewrite: (json: J) => m.rewrite(graphOf(json))
  }));
}
