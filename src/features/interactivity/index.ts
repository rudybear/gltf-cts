import { colourSpecs, boolSpecs, convertSpecs, floatSpecs, intSpecs, matrixSpecs, mathCell, quatSpecs, swizzleSpecs, trigSpecs, vectorSpecs } from "./mathCases";
import { constantCells, randomCells, selectCells, switchCells } from "./miscCases";
import { defaultSocketMutants, graphMutants, scenarioMutants } from "./mutants";
import { defineGridModule } from "./module";
import { defaultSocketCells, flowCells, flowCells2 } from "./flowCases";

export const interactivityMathFloat = defineGridModule({
  id: "interactivity.math.float", group: "Interactivity_Math_Float",
  summary: "KHR_interactivity float math: arithmetic, rounding, comparison on float / float2-4 / float2x2-4x4 (IEEE binary64), checked inside the graph; the graph moves a green check over the red X only when every row matches.",
  mutants: (c) => graphMutants(c),
  cells: () => floatSpecs().map(mathCell)
});
export const interactivityMathTrig = defineGridModule({
  id: "interactivity.math.trig", group: "Interactivity_Math_Trig",
  summary: "KHR_interactivity angle, trigonometric, hyperbolic and exponential math (float / float2-4).",
  mutants: (c) => graphMutants(c),
  cells: () => trigSpecs().map(mathCell)
});
/**
 * Overloads that the reference interpreter's VALIDATOR rejects although the spec defines them (scalar `float` for length / normalize /
 * dot: floatN includes float, l.416-418; float2 / float3 transform, l.1652-1682). Kept in their own asset so that an engine that rejects
 * the whole graph on an unknown overload (@gltfi/three-adapter validates at load) does not take the other vector cells with it.
 */
const EDGE = new Set(["math/length#float", "math/normalize#float", "math/dot#float", "math/transform#float2", "math/transform#float3"]);
const cellsOf = (specs: ReturnType<typeof vectorSpecs>, edge: boolean) => specs.filter((s) => EDGE.has(`${s.op}#${s.overload}`) === edge).map(mathCell);
export const interactivityMathVector = defineGridModule({
  id: "interactivity.math.vector", group: "Interactivity_Math_Vector",
  summary: "KHR_interactivity vector, matrix, quaternion and swizzle (combine / extract) math.",
  mutants: (c) => graphMutants(c),
  cells: () => [...cellsOf(vectorSpecs(), false), ...matrixSpecs().map(mathCell), ...quatSpecs().map(mathCell), ...swizzleSpecs().map(mathCell), ...colourSpecs().map(mathCell)]
});
export const interactivityMathInt = defineGridModule({
  id: "interactivity.math.int", group: "Interactivity_Math_Int",
  summary: "KHR_interactivity int32 (wrap-around, shifts, bit counts), bool and type-conversion math.",
  mutants: (c) => graphMutants(c),
  cells: () => [...intSpecs(), ...boolSpecs(), ...convertSpecs()].map(mathCell)
});
const REF_CELLS = ["math/select#ref", "math/switch#ref"];
export const interactivityMathMisc = defineGridModule({
  id: "interactivity.math.misc", group: "Interactivity_Math_Misc",
  summary: "KHR_interactivity constants, math/select, math/switch (configuration forms), math/random and ref/eq.",
  mutants: (c) => graphMutants(c),
  cells: () => [...constantCells(), ...selectCells(), ...switchCells(), ...randomCells()],
  // the reference-typed select / switch (real objects) are their own asset: Babylon.js fails them (expected-failures.json) and must not hide the other cells
  groups: [
    { cells: () => [...constantCells(), ...selectCells(), ...switchCells(), ...randomCells()].filter((c) => !REF_CELLS.includes(c.id)) },
    { cells: () => [...selectCells(), ...switchCells()].filter((c) => REF_CELLS.includes(c.id)) }
  ]
});
export const interactivityMathEdge = defineGridModule({
  id: "interactivity.math.edge", group: "Interactivity_Math_Edge",
  summary: "Spec-defined overloads some implementations reject at load: scalar float length / normalize / dot, float2 and float3 math/transform.",
  mutants: (c) => graphMutants(c),
  cells: () => cellsOf(vectorSpecs(), true)
});
import "./scenarios";
import "./inputSmoke";
export const interactivityFlow = defineGridModule({
  id: "interactivity.flow", group: "Interactivity_Flow",
  summary: "KHR_interactivity control flow, state and events: sequence (socket order), branch, switch, while, for, doN, multiGate, waitAll, throttle, setDelay / cancelDelay, variables, variable/interpolate, onTick, onStart order, custom events, debug/log. Order logs and counters are checked inside the graph.",
  mutants: (c) => scenarioMutants(c({ set: "01" }).flatMap((x) => x.covers), c({ set: "01" }).map((x) => x.id), c),
  coverNotes: {
    "KHR_interactivity/node:flow/multiGate.config:isRandom": "statistical oracle: 16 rounds must each fire every output once and must not all be sequential (6^-16 false-failure rate for a uniform random engine)",
    "KHR_interactivity/node:debug/log": "the log text and severity are output in an implementation-defined manner (l.4660): only that the flow continues is observable",
    "KHR_interactivity/node:debug/log.config:severity": "only the fallback to the default configuration for an invalid severity is observable (the flow continues); the severity itself is not",
    "KHR_interactivity/node:debug/log.config:message": "only the fallback to the default configuration for an invalid message is observable (the flow continues); the text itself is not"
  },
  cells: () => [...flowCells(), ...flowCells2()]
});
export const interactivityDefaults = defineGridModule({
  id: "interactivity.defaults", group: "Interactivity_Defaults",
  summary: "KHR_interactivity JSON syntax defaults: a value reference without `socket` reads `value`, a flow target without `socket` is the `in` input. Kept apart because some engines do not apply the defaults.",
  mutants: () => defaultSocketMutants(),
  cells: () => defaultSocketCells()
});
import "./ptr";
import { degenerateCells } from "./degenerateCases";
import { degenerateMutants } from "./mutantsTable";
export const interactivityMathDegenerate = defineGridModule({
  id: "interactivity.math.degenerate", group: "Interactivity_Math_Degenerate",
  summary: "KHR_interactivity degenerate inputs whose result the spec defines: quatFromDirections (parallel, antiparallel), quatToAxisAngle (identity, non-unit), slerp (zero-length, parallel, antipodal), matDecompose (zero scale, negative determinant, shear), normalize and inverse of zero / NaN / infinite input, smoothStep with a >= b, clamp with b > c, and invalid (NaN / infinite / negative) durations. Implementation-defined results are checked through the invariants the spec guarantees.",
  mutants: (c) => degenerateMutants(c),
  cells: () => degenerateCells()
});
import "./events";
import "./graphDefects";
import { semanticsCells, semanticsMutants } from "./semanticsCases";
export const interactivitySemantics = defineGridModule({
  id: "interactivity.semantics", group: "Interactivity_Semantics",
  summary: "Cross-cutting KHR_interactivity behaviours: onStart before the first tick and one event reference, unconnected / unknown flow sockets, extra flows / values / unknown configuration, a custom event loop, unique delay references, variable/interpolate argument checks, easing and restart, pointer/interpolate restart and pointer/set cancel, an unsupported operation as a no-op, socket id scopes and per-activation branch conditions.",
  mutants: (c) => semanticsMutants(c),
  cells: () => semanticsCells()
});
export const interactivitySemanticsEdge = defineGridModule({
  id: "interactivity.semantics.edge", group: "Interactivity_Semantics_Edge",
  summary: "Semantics some engines reject as a whole graph at load, kept apart from interactivity.semantics: an operation of an unsupported extension (a no-op whose output reads the type default) and template parameter ids with ~1 / ~0 escapes.",
  mutants: (c) => semanticsMutants(c),
  cells: () => semanticsCells(true)
});

import { auditAnimCells, auditAnimMutants } from "./auditAnim";
export const interactivityAuditAnim = defineGridModule({
  id: "interactivity.audit.anim", group: "Interactivity_AuditAnim",
  summary: "KHR_interactivity animation audit rows (docs/gap-audit.md B11): animation/start with a start time beyond the animation length, a negative start time and endTime -Infinity (modulo-T timeline), animation/stopAt of an animation that is not playing and with a stop time beyond the end time.",
  mutants: (c) => auditAnimMutants(c),
  cells: () => auditAnimCells(),
  extraExtensions: []
});

import "./customType";

import { auditCells, auditMutants } from "./auditCases";
export const interactivityAudit = defineGridModule({
  id: "interactivity.audit", group: "Interactivity_Audit",
  summary: "KHR_interactivity audit rows (docs/gap-audit.md B11): invalid / omitted configuration of flow/switch, flow/for, flow/waitAll and flow/multiGate, evaluation order (variable/set swap, flow/for endIndex, flow/doN n), flow/throttle lastRemainingTime, delay ordering and overflow, custom event queues and receivers, variable/interpolate types / zero duration / overshoot, effective-pointer identity and the dynamic delay limit.",
  mutants: (c) => auditMutants(c),
  cells: () => auditCells()
});
