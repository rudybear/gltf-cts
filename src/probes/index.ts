/**
 * The probe registry: every Object Model property whose value a test can make visible (see types.ts). Writers (static asset, KHR_animation_pointer,
 * KHR_interactivity pointer/set, ...) and the coverage test read it; the families below are the single source of the probe data.
 */
import { clearcoatGates, clearcoatScaleGates, iorGates, pbrPeak, specularGates } from "./peak";
import { pbrEmissive, pbrFactors, pbrFurnace, pbrNormal, ttEmissive, ttFurnace, ttNormal } from "./core";
import { cameraGates } from "./cameras";
import { nodeGates } from "./nodes";
import { retroreflectionGates } from "./retro";
import { anisotropyGates, anisotropyRotationGates, iridescenceCrossGates, iridescencePresentGates } from "./lit";
import { lightGates } from "./lights";
import { sheenGates } from "./sheen";
import { diffuseTransmissionGates, volumeGates } from "./volume";
import { invalidTargets } from "./invalid";
import type { Lighting, Probe } from "./types";

export { PROBE_GAPS } from "./gaps";
export { invalidTargets } from "./invalid";
export * from "./types";
export { clearcoatGates, clearcoatScaleGates, iorGates, pbrPeak, specularGates } from "./peak";
export { pbrEmissive, pbrFactors, pbrFurnace, pbrNormal, ttEmissive, ttFurnace, ttNormal } from "./core";
export { cameraGates } from "./cameras";
export { nodeGates } from "./nodes";
export { retroreflectionGates } from "./retro";
export { OBJECT_MODEL, mutableTemplates, omEntry, type OmEntry, type OmType } from "./objectModel";
export { anisotropyGates, anisotropyRotationGates, iridescenceCrossGates, iridescencePresentGates } from "./lit";
export { lightGates } from "./lights";
export { sheenGates } from "./sheen";
export { diffuseTransmissionGates, volumeGates } from "./volume";

/** The probe families, by name: the grouping the coverage report and the feature modules use. */
const FAMILIES: Record<string, () => Probe[]> = {
  "material.core": () => [...pbrFurnace(), ...pbrEmissive(), ...pbrNormal(), ...pbrPeak(), ...pbrFactors()],
  "material.textureTransform": () => [...ttFurnace(), ...ttEmissive(), ...ttNormal()],
  "ext.clearcoat": () => [...clearcoatGates(), ...clearcoatScaleGates()],
  "ext.iridescence": () => [...iridescencePresentGates(), ...iridescenceCrossGates()],
  "ext.sheen": sheenGates,
  "ext.specular": specularGates,
  "ext.ior": iorGates,
  "ext.anisotropy": () => [...anisotropyGates(), ...anisotropyRotationGates()],
  "ext.volume": volumeGates,
  "ext.diffuseTransmission": diffuseTransmissionGates,
  "ext.retroreflection": retroreflectionGates,
  "nodes": nodeGates,
  "cameras": cameraGates,
  "lights": lightGates
};

let all: Probe[] | undefined;
/** Every probe. Built once: the tables are pure, but each probe allocates its texel images. */
export function probes(): Probe[] {
  return (all ??= Object.values(FAMILIES).flatMap((f) => f()));
}
/** Probes by family (see FAMILIES). */
export const probeFamilies = (): Record<string, Probe[]> => Object.fromEntries(Object.entries(FAMILIES).map(([k, f]) => [k, f()]));
export const probeById = (id: string): Probe | undefined => probes().find((p) => p.id === id) ?? invalidTargets().find((p) => p.id === id);
/** The Object Model pointer of a probe's template for the given indices (`/materials/{}/x` -> `/materials/2/x`). */
export const pointerOf = (tmpl: string, ...index: number[]): string => { let k = 0; return tmpl.replace(/\{\}/g, () => String(index[k++])); };
/** The lighting the module of `defs` is staged with (every probe of a module shares it). */
export function lightingOf(defs: Probe[]): Lighting {
  const l = new Set(defs.map((d) => d.lighting));
  if (l.size !== 1) throw new Error(`probes of one module must share their lighting: ${[...l].join(", ") || "none"}`);
  return defs[0].lighting;
}
