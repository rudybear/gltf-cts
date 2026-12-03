import { colourSpecs, boolSpecs, convertSpecs, floatSpecs, intSpecs, matrixSpecs, mathCell, quatSpecs, swizzleSpecs, trigSpecs, vectorSpecs } from "./mathCases";
import { constantCells, randomCells, selectCells, switchCells } from "./miscCases";
import { graphMutants } from "./mutants";
import { defineGridModule } from "./module";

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
export const interactivityMathVector = defineGridModule({
  id: "interactivity.math.vector", group: "Interactivity_Math_Vector",
  summary: "KHR_interactivity vector, matrix, quaternion and swizzle (combine / extract) math.",
  mutants: (c) => graphMutants(c),
  cells: () => [...vectorSpecs(), ...matrixSpecs(), ...quatSpecs(), ...swizzleSpecs(), ...colourSpecs()].map(mathCell)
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
