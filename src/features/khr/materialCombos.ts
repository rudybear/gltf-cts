/**
 * Combinations of KHR_materials_specular / KHR_materials_transmission / KHR_materials_volume (ext.materialCombos, group Material_Combinations).
 * Pair swatches like the Material_* groups (comparePair / mustDiffer, hence "weak"), but the cells need different stagings, so there is no sheet.
 *
 *   specTransmission  differ  "furnace": a transmissive plate (white, roughness 0) over a green backdrop; specularColorFactor 25 gives F0 = 1 (a mirror),
 *                             so the plate turns white. The reflection / transmission split uses the specular-adjusted F0 / F90 (specular l.170).
 *   specRefraction    same    "furnace": a refracting volume sphere (ior 1.5, thickness 0.4) over a split backdrop with and without specularFactor 0:
 *                             the refraction angle does not depend on the specular settings (specular l.181). Mutant: the sphere stops bending (ior 1).
 *   transReflect      same    "env": the softbox reflection of a glossy black dielectric sphere is the same with and without transmission 1:
 *                             transmission replaces the diffuse layer only (transmission l.153-175). Mutant: the specular reflection vanishes.
 */
import { registerFeature } from "../registry";
import type { GltfJson } from "../types";
import { addBackdrop, DIELECTRIC, dropExtension, khrModule, Y0, type Design, type Mat } from "./common";
import { BD } from "./transmission";

const SPEC = "KHR_materials_specular";
const TR = "KHR_materials_transmission";
const VOL = "KHR_materials_volume";
const IOR = "KHR_materials_ior";
const GREY: [number, number, number] = [0.3, 0.4, 0.65];
const CLEAR: Mat["base"] = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 };
const plateBackdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => addBackdrop(cell, "backdrop", [x, Y0], [0.45, 0.45], BD);
const splitBackdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => {
  addBackdrop(cell, "backdrop_left", [x - 0.145, Y0], [0.17, 0.46], BD);
  addBackdrop(cell, "backdrop_right", [x + 0.085, Y0], [0.29, 0.46], GREY);
};
/** A transmissive plate / sphere (thin, or refracting: volume + ior 1.5) with optional KHR_materials_specular properties. */
const clear = (sp?: Record<string, unknown>, refracting = false): Mat => ({
  base: CLEAR,
  ext: { [TR]: { transmissionFactor: 1 }, ...(refracting ? { [VOL]: { thicknessFactor: 0.4 }, [IOR]: { ior: 1.5 } } : {}), ...(sp ? { [SPEC]: sp } : {}) }
});
const BLACK_GLOSSY: Mat["base"] = { ...DIELECTRIC, baseColorFactor: [0, 0, 0, 1], roughnessFactor: 0.2 };

export const materialCombos = registerFeature(khrModule({
  id: "ext.materialCombos",
  group: "Material_Combinations",
  summary: "Combinations of specular, transmission and volume: the specular-adjusted F0 in the reflection / transmission split, specular not bending the refraction, transmission leaving the specular reflection alone.",
  extensions: [SPEC, TR, VOL, IOR],
  lighting: (p) => (p.property === "transReflect" ? "env" : "furnace"),
  sheet: false,
  props: {
    specTransmission: { variants: ["a"], design: () => ({ kind: "differ", shape: "plate", region: "whole", ref: clear(), test: clear({ specularColorFactor: [25, 25, 25] }), backdrop: plateBackdrop }) },
    specRefraction: { variants: ["a"], design: () => ({ kind: "same", shape: "sphere", region: "refractLeft", ref: clear(undefined, true), test: clear({ specularFactor: 0 }, true), backdrop: splitBackdrop }) },
    transReflect: { variants: ["a"], design: () => ({ kind: "same", shape: "sphere", region: "hot", ref: { base: BLACK_GLOSSY }, test: { base: BLACK_GLOSSY, ext: { [TR]: { transmissionFactor: 1 } } } }) }
  },
  covers: [
    `${SPEC}/behaviour.transmission-ratio-uses-f0-f90`, `${SPEC}/behaviour.no-effect-on-refraction-angle`, `${TR}/behaviour.specular-reflection-unchanged`
  ],
  coverWhere: {
    [`${SPEC}/behaviour.transmission-ratio-uses-f0-f90`]: { property: ["specTransmission"] },
    [`${SPEC}/behaviour.no-effect-on-refraction-angle`]: { property: ["specRefraction"] },
    [`${TR}/behaviour.specular-reflection-unchanged`]: { property: ["transReflect"] }
  },
  coverNotes: {
    [`${SPEC}/behaviour.transmission-ratio-uses-f0-f90`]: "mustDiffer: a mirror F0 turns the transmissive plate white; the split itself is not measured"
  },
  mutants: [
    { id: "specular-ignored-by-transmission", description: "the reflection / transmission split of a transmissive plate ignores KHR_materials_specular", covers: [`${SPEC}/behaviour.transmission-ratio-uses-f0-f90`], rewrite: dropExtension(SPEC), appliesTo: (p) => p.property === "specTransmission" },
    { id: "specular-bends-refraction", description: "specular settings change the refraction (the refracting sphere stops bending: ior 1)", covers: [`${SPEC}/behaviour.no-effect-on-refraction-angle`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.extensions[IOR].ior = 1; }, appliesTo: (p) => p.property === "specRefraction" },
    {
      id: "transmission-removes-specular", description: "a transmissive material loses its specular reflection (the viewer replaces the whole base layer)", covers: [`${TR}/behaviour.specular-reflection-unchanged`],
      rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.extensions[SPEC] = { specularFactor: 0 }; }, appliesTo: (p) => p.property === "transReflect"
    }
  ]
}));
