import { colourSpecs, boolSpecs, convertSpecs, floatSpecs, intSpecs, matrixSpecs, mathCell, quatSpecs, swizzleSpecs, trigSpecs, vectorSpecs } from "./mathCases";
import { constantCells, randomCells, selectCells, switchCells } from "./miscCases";
import { graphMutants, scenarioMutants } from "./mutants";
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
export const interactivityMathMisc = defineGridModule({
  id: "interactivity.math.misc", group: "Interactivity_Math_Misc",
  summary: "KHR_interactivity constants, math/select, math/switch (configuration forms), math/random and ref/eq.",
  mutants: (c) => graphMutants(c),
  cells: () => [...constantCells(), ...selectCells(), ...switchCells(), ...randomCells()]
});
export const interactivityMathEdge = defineGridModule({
  id: "interactivity.math.edge", group: "Interactivity_Math_Edge",
  summary: "Spec-defined overloads some implementations reject at load: scalar float length / normalize / dot, float2 and float3 math/transform.",
  mutants: (c) => graphMutants(c),
  cells: () => cellsOf(vectorSpecs(), true)
});
import "./scenarios";
export const interactivityFlow = defineGridModule({
  id: "interactivity.flow", group: "Interactivity_Flow",
  summary: "KHR_interactivity control flow, state and events: sequence (socket order), branch, switch, while, for, doN, multiGate, waitAll, throttle, setDelay / cancelDelay, variables, variable/interpolate, onTick, onStart order, custom events, debug/log. Order logs and counters are checked inside the graph.",
  mutants: (c) => scenarioMutants(c({ set: "01" }).flatMap((x) => x.covers), c({ set: "01" }).map((x) => x.id), c),
  cells: () => [...flowCells(), ...flowCells2()]
});
export const interactivityDefaults = defineGridModule({
  id: "interactivity.defaults", group: "Interactivity_Defaults",
  summary: "KHR_interactivity JSON syntax defaults: a value reference without `socket` reads `value`, a flow target without `socket` is the `in` input. Kept apart because some engines do not apply the defaults.",
  cells: () => defaultSocketCells()
});
