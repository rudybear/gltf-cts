/**
 * Core material probes (glTF material slots, KHR_materials_emissive_strength) written through the Object Model: one self-verifying probe per template. The probe is authored
 * with the decoy W; V makes it GREEN. Each group names its staging.
 *
 *  FURNACE (uniform white environment, radiance 1 everywhere: albedo-exact matte shading)
 *    baseColorTexture TT     white base, two-texel image: left BAD (230, 30, 30), right GOOD (0, 200, 60); the transform lands on the right texel.
 *    occlusionTexture TT     slotCommon "occlusion" probe: right texel R 255 (green), left R 0 (fully occluded: only the dark-red tint, RED).
 *    metallicRoughness TT    slotCommon "metallicRoughness" probe: a transmissive plate over a RED backdrop; right texel B 255 (a metal does not transmit: green),
 *                            left B 0 (transmits: red backdrop).
 *    metallicFactor          the same probe, metallicFactor 0 (transmits, RED) -> 1 (metal, GREEN).
 *    occlusionTexture/strength  base RED (1,0,0), emissive green 0.3, a black occlusion texel: strength 0 -> unoccluded (red + green = orange, RED class),
 *                            strength 1 -> the base's indirect light is occluded and only the (unoccluded) emissive green remains: GREEN.
 *  CORE FACTORS (furnace): baseColorFactor, emissiveFactor, alphaCutoff: see pbrFactors below.
 *  EMISSIVE (asset staging, no light at all)
 *    emissiveTexture TT      slotCommon "emissive" probe: right texel (0, 215, 80), left (230, 30, 30).
 *    emissiveStrength        emissive (0, 0.03, 0): strength 1 -> sRGB 49 (not green), strength 8 -> sRGB 138 (green).
 *  NORMAL (asset staging, one white directional light straight at the plate: slotCommon scenery)
 *    normalTexture TT        slotCommon "normal" probe: right texel flat (lit: green), left texel in-plane (N.L = 0: unlit, RED tint).
 *    normalTexture/scale     base RED (1,0,0) lit, emissive green 0.3, in-plane normal texel: scale 0 -> flat normal, the red diffuse shows (RED);
 *                            scale 1 -> the normal lies in the plane, N.L = 0, only the emissive green remains (GREEN).
 */
import { LIGHTS, TEXELS, probeSpec } from "../features/slotCommon";
import { E, M, note, px, sharedLight, slotMaterial, staged, tex, ttGates, red } from "./kit";
import type { Probe, ProbeStage } from "./types";

/* ---------- FURNACE ---------- */
export const ttFurnace = (): Probe[] => staged("furnace", [
  ...ttGates({
    tmpl: M("pbrMetallicRoughness/baseColorTexture"), jsonPath: ["pbrMetallicRoughness", "baseColorTexture"], label: "baseColorTexture", uses: [],
    material: (name, t) => ({ name, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, baseTex: t }),
    what: "White base, matte, uniform white environment: the probe is the albedo texel (left red, right green)."
  }, px(230, 30, 30), px(0, 200, 60)),
  ...ttGates({
    tmpl: M("occlusionTexture"), jsonPath: ["occlusionTexture"], label: "occlusionTexture", uses: [], material: slotMaterial("occlusion"),
    what: "slotCommon occlusion probe (furnace): right texel unoccluded (green), left texel R 0 fully occluded (only the dark-red tint)."
  }, TEXELS.occlusion.bad, TEXELS.occlusion.good),
  ...ttGates({
    tmpl: M("pbrMetallicRoughness/metallicRoughnessTexture"), jsonPath: ["pbrMetallicRoughness", "metallicRoughnessTexture"], label: "metallicRoughnessTexture", uses: [E("transmission")],
    material: slotMaterial("metallicRoughness"), backdrop: red(),
    what: "A transmissive plate over a red backdrop: right texel B 255 is a metal (no transmission: green), left texel B 0 transmits the red backdrop."
  }, TEXELS.metallicRoughness.bad, TEXELS.metallicRoughness.good)
]);
export const pbrFurnace = (): Probe[] => staged("furnace", [
  {
    id: M("pbrMetallicRoughness/metallicFactor"), tmpl: M("pbrMetallicRoughness/metallicFactor"), label: ["metallicFactor", "0 -> 1 (furnace)"],
    spec: note(M("pbrMetallicRoughness/metallicFactor"), "A transmissive plate over a red backdrop: metallicFactor 0 transmits the red backdrop, 1 is a metal that does not transmit and reflects its green base (spec KHR_materials_transmission l.137-139)."),
    // roughness 0: a ROUGH transmissive plate (roughness 1) blurs the small red backdrop into the white furnace (the decoy rendered white, mean 251, in every engine); the texture probe's decoy texel has G 0 (sharp)
    material: (name, v) => ({ ...probeSpec("metallicRoughness", tex("unused", px(0, 0, 0), px(0, 0, 0))), name, mrTex: undefined, metallicFactor: v as number, roughnessFactor: 0 }),
    path: ["pbrMetallicRoughness", "metallicFactor"], sig: "float", V: 1, W: 0, uses: [E("transmission")], backdrop: red()
  },
  {
    id: M("occlusionTexture/strength"), tmpl: M("occlusionTexture/strength"), label: ["occlusion strength", "0 -> 1 (furnace)"],
    spec: note(M("occlusionTexture/strength"), "Base red (1,0,0), emissive green 0.3, a black (fully occluded) occlusion texel: strength 0 leaves the red indirect light (RED class), strength 1 occludes it and only the emissive green remains (GREEN)."),
    material: (name, v) => ({ name, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.3, 0], occlusionTex: { ...tex("gate_occ", px(0, 0, 0), px(0, 0, 0)), strength: v as number } }),
    path: ["occlusionTexture", "strength"], sig: "float", V: 1, W: 0, uses: [], textured: true
  }
]);

/* ---------- EMISSIVE (asset staging, no light) ---------- */
export const ttEmissive = (): Probe[] => staged("furnace", [
  ...ttGates({
    tmpl: M("emissiveTexture"), jsonPath: ["emissiveTexture"], label: "emissiveTexture", uses: [], material: slotMaterial("emissive"),
    what: "slotCommon emissive probe (no light in the asset): right texel (0, 215, 80) emits green, left texel (230, 30, 30) red."
  }, TEXELS.emissive.bad, TEXELS.emissive.good)
]);
export const pbrEmissive = (): Probe[] => staged("furnace", [
  {
    id: M("extensions/KHR_materials_emissive_strength/emissiveStrength"), tmpl: M("extensions/KHR_materials_emissive_strength/emissiveStrength"), label: ["emissiveStrength", "1 -> 100 (furnace)"],
    spec: note(M("extensions/KHR_materials_emissive_strength/emissiveStrength"), "Furnace staging, base red 0.3 (albedo-exact), emissive (0, 0.03, 0): strength 1 adds sRGB 49 of green to the red base (RED class), strength 100 saturates the green (GREEN class, 255 against the base's 160)."),
    material: (name, v) => ({ name, baseColorFactor: [0.3, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.03, 0], extensions: { [E("emissive_strength")]: { emissiveStrength: v } } }),
    path: ["extensions", E("emissive_strength"), "emissiveStrength"], sig: "float", V: 100, W: 1, uses: [E("emissive_strength")]
  }
]);

/* ---------- NORMAL (asset staging, white directional light straight at the plate) ---------- */
const normalScenery = (st: ProbeStage): void => {
  sharedLight(st, "rig.white", { type: "directional", intensity: Math.round(0.9 * Math.PI * 1000) / 1000 });
};
export const ttNormal = (): Probe[] => staged("asset", [
  ...ttGates({
    tmpl: M("normalTexture"), jsonPath: ["normalTexture"], label: "normalTexture", uses: [LIGHTS], material: slotMaterial("normal"), tangent: true, scenery: normalScenery,
    what: "slotCommon normal probe: a white directional light straight at the plate; right texel flat normal (lit: green), left texel in-plane (N.L = 0: unlit, RED tint)."
  }, TEXELS.normal.bad, TEXELS.normal.good)
]);
export const pbrNormal = (): Probe[] => staged("asset", [
  {
    id: M("normalTexture/scale"), tmpl: M("normalTexture/scale"), label: ["normalTexture/scale", "0 -> 1 (light)"],
    spec: note(M("normalTexture/scale"), "A white directional light straight at the plate, base red (1,0,0), emissive green 0.3, an in-plane normal texel: scale 0 is the flat normal (red diffuse: RED class), scale 1 puts the normal in the plane (N.L = 0): only the emissive green remains (GREEN)."),
    material: (name, v) => ({ name, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.3, 0], normalTex: { ...tex("gate_nrm", TEXELS.normal.bad, TEXELS.normal.bad), scale: v as number } }),
    path: ["normalTexture", "scale"], sig: "float", V: 1, W: 0, uses: [LIGHTS], tangent: true, textured: true, scenery: normalScenery
  }
]);


/* ---------- CORE FACTORS (furnace, one plate each) ----------
 *  baseColorFactor   matte plate (furnace: albedo-exact): (0.8, 0, 0, 1) is RED, (0, 0.8, 0.1, 1) GREEN.
 *  emissiveFactor    black base, no light: the emission alone, (0.8, 0, 0) RED -> (0, 0.8, 0.1) GREEN.
 *  alphaCutoff       alphaMode MASK, base (0, 0.8, 0.1) with alpha 0.5, a red backdrop behind the plate: cutoff 0.75 discards the plate (the RED backdrop shows),
 *                    cutoff 0.25 keeps it (GREEN) (spec: alpha >= cutoff is rendered, < cutoff discarded, Specification.adoc "Alpha Coverage").
 */
export const pbrFactors = (): Probe[] => staged("furnace", [
  {
    id: M("pbrMetallicRoughness/baseColorFactor"), tmpl: M("pbrMetallicRoughness/baseColorFactor"), label: ["baseColorFactor", "red -> green (furnace)"],
    spec: note(M("pbrMetallicRoughness/baseColorFactor"), "A matte plate in the uniform white environment shows its albedo: baseColorFactor (0.8, 0, 0, 1) is red, (0, 0.8, 0.1, 1) green."),
    material: (name, v) => ({ name, baseColorFactor: v as [number, number, number, number], metallicFactor: 0, roughnessFactor: 1 }),
    path: ["pbrMetallicRoughness", "baseColorFactor"], sig: "float4", V: [0, 0.8, 0.1, 1], W: [0.8, 0, 0, 1], uses: []
  },
  {
    id: M("emissiveFactor"), tmpl: M("emissiveFactor"), label: ["emissiveFactor", "red -> green"],
    spec: note(M("emissiveFactor"), "A black matte plate whose only light is its emission: emissiveFactor (0.8, 0, 0) is red, (0, 0.8, 0.1) green."),
    material: (name, v) => ({ name, baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: v as [number, number, number] }),
    path: ["emissiveFactor"], sig: "float3", V: [0, 0.8, 0.1], W: [0.8, 0, 0], uses: []
  },
  {
    id: M("alphaCutoff"), tmpl: M("alphaCutoff"), label: ["alphaCutoff", "0.75 -> 0.25 (MASK)"],
    spec: note(M("alphaCutoff"), "alphaMode MASK, a green plate of alpha 0.5 over a red backdrop: cutoff 0.75 discards the plate (the red backdrop shows), cutoff 0.25 keeps it (green)."),
    material: (name, v) => ({ name, baseColorFactor: [0, 0.8, 0.1, 0.5], metallicFactor: 0, roughnessFactor: 1, alphaMode: "MASK", alphaCutoff: v as number }),
    path: ["alphaCutoff"], sig: "float", V: 0.25, W: 0.75, uses: [], backdrop: red()
  }
]);
