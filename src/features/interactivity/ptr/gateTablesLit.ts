/**
 * Self-verifying gates of the KHR_materials_iridescence and KHR_materials_anisotropy pointers (the same designs as the static light gates of
 * ext.lightGates, src/features/khr/lightGates.ts, whose header documents the light budget; the graph writes the value that opens the gate).
 *
 * Staging "asset": the directional lights below are the only light; the probe is a black glossy dielectric plate (roughness 0.316 for anisotropy (alpha 0.1), 0.5 for iridescence (alpha 0.25)).
 *
 *  ANISOTROPY (lights: GREEN with its half vector tilted 30 degrees along azimuth 0 (the tangent), RED tilted along azimuth 90 (the bitangent); dim red bed)
 *    anisotropyStrength        0 (isotropic: neither lobe reaches the plate, the red bed shows) -> 1 (the lobe is stretched along the tangent: the green light shows).
 *    anisotropyTexture TT      slot texels R,G = direction: left (128, 255) = bitangent (the RED light shows), right (255, 128) = tangent (GREEN); B 255 = full strength.
 *    anisotropyRotation        lights are swapped (GREEN along the bitangent, RED along the tangent): rotation 0 stretches along the tangent (RED), pi/2 along the
 *                              bitangent (GREEN). Its own light set, so its own asset.
 *  IRIDESCENCE (a film of ior 5 on the dielectric: F = (0.17, 0.81, 0.37) at 130 nm and (1.06, 0.34, 0.53) at 100 nm, about 20 times the plain F0 0.04)
 *   "present" staging: one GREEN light on the mirror direction over a dim red bed, thickness 130 nm: the film (F(G) 0.81) shows a saturated green highlight, no film
 *   leaves the 0.04 highlight, which the bed of 0.31 hides (RED).
 *    iridescenceFactor         0 (no film) -> 1.         iridescenceIor   1.3 (the default: F(G) too small) -> 5.
 *    iridescenceTexture TT     R texel: left 0 (no film), right 255.
 *   "cross" staging: a RED and a GREEN light on the mirror direction, no bed: the film thickness decides which light's reflectance wins (100 nm: red, 130 nm: green).
 *    iridescenceThicknessMaximum  100 -> 130 (no thickness texture: the maximum is the thickness; minimum 100).
 *    iridescenceThicknessMinimum  100 -> 130 (a thickness texture of G 0 makes the thickness the minimum; maximum 400).
 *    iridescenceThicknessTexture TT  minimum 100, maximum 130: left texel G 0 (100 nm: red), right G 255 (130 nm: green).
 */
import type { MatSpec } from "../../../cell/materialQuad";
import { extTex } from "../../../cell/materialQuad";
import { rotationTo } from "../../lit/normalGate";
import { GREEN_LIGHT, RED_LIGHT, lightForHalf } from "../../khr/gateKit";
import type { RGBA } from "../../../raster/image";
import { NEAREST_CLAMP } from "../../materialCommon";
import { texels } from "../../khr/common";
import { LIGHTS } from "../../slotCommon";
import { schemaOf } from "./pairTables";
import { sharedLight, type GateDef } from "./gates";
import { ttGates } from "./gateTables";
import type { V } from "./kit";
import type { StageApi } from "../asset";

const px = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a];
const E = (n: string) => `KHR_materials_${n}`;
const M = (p: string) => `/materials/{}/${p}`;
const SPEC = "Specification.adoc l.4022 (pointer/get), l.4096 (pointer/set)";
const note = (tmpl: string, what: string) => `${SPEC}; ${schemaOf(tmpl)} (${tmpl}, mutable). ${what}`;
const AN = E("anisotropy"), IR = E("iridescence");
type V3 = [number, number, number];

const glossy = (name: string, bed: V3, rough: number, ext: Record<string, Record<string, unknown>>): MatSpec => ({
  name, baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: rough, emissiveFactor: bed, extensions: ext
});

const light = (st: StageApi, name: string, color: V3, lux: number, dir: V3): void => {
  const q = rotationTo(dir);
  sharedLight(st, name, { type: "directional", color, intensity: lux }, q[0] || q[1] ? { rotation: q } : {});
};

/* ---------- ANISOTROPY ---------- */
const ANISO_LUX = 75;
const ANISO_TILT = 30;
/** alpha_b = 0.1: wide enough that the view vector of an engine that takes it from the camera POSITION (up to ~8 degrees off across the grid) keeps the lobe on the plate. */
const ANISO_ROUGH = 0.316;
const aniScenery = (greenPhi: number) => (st: StageApi): void => {
  light(st, `rig.an.green${greenPhi}`, GREEN_LIGHT, ANISO_LUX, lightForHalf(ANISO_TILT, greenPhi));
  light(st, `rig.an.red${greenPhi}`, RED_LIGHT, ANISO_LUX, lightForHalf(ANISO_TILT, greenPhi + 90));
};
const BED_RED: V3 = [0.3, 0, 0];
const aniMat = (name: string, props: Record<string, unknown>): MatSpec => glossy(name, BED_RED, ANISO_ROUGH, { [AN]: props });

/** Strength and texture transforms: the GREEN light along the tangent. */
export const anisotropyGates = (): GateDef[] => {
  const t = (prop: string) => M(`extensions/${AN}/${prop}`);
  return [
    {
      id: t("anisotropyStrength"), tmpl: [t("anisotropyStrength")], label: ["anisotropyStrength", "0 -> 1 (lobe)"],
      spec: note(t("anisotropyStrength"), "Black glossy plate over a dim red bed; a green light whose half vector is 30 degrees along the tangent, a red one 30 degrees along the bitangent: strength 0 is the isotropic lobe (neither light reaches the plate: red bed), strength 1 stretches the lobe along the tangent (the green light shows)."),
      material: (name, v) => aniMat(name, { anisotropyStrength: v, anisotropyRotation: 0 }), path: ["extensions", AN, "anisotropyStrength"], sig: "float", V: 1, W: 0,
      uses: [AN, LIGHTS], tangent: true, scenery: aniScenery(0)
    },
    ...ttGates({
      tmpl: t("anisotropyTexture"), jsonPath: ["extensions", AN, "anisotropyTexture"], label: "anisotropyTexture", uses: [AN, LIGHTS], tangent: true, scenery: aniScenery(0),
      material: (name, tx) => aniMat(name, { anisotropyStrength: 1, anisotropyTexture: extTex(tx) }),
      what: "Black glossy plate, green light along the tangent and red light along the bitangent: the right texel (255, 128, 255) is the tangent direction (green), the left texel (128, 255, 255) the bitangent direction (the red light shows)."
    }, px(128, 255, 255), px(255, 128, 255))
  ];
};
/** Rotation: the lights are swapped (GREEN along the bitangent), so only a rotation of pi / 2 makes the green light show. */
export const anisotropyRotationGates = (): GateDef[] => [{
  id: M(`extensions/${AN}/anisotropyRotation`), tmpl: [M(`extensions/${AN}/anisotropyRotation`)], label: ["anisotropyRotation", "0 -> pi/2 (lobe)"],
  spec: note(M(`extensions/${AN}/anisotropyRotation`), "Black glossy plate over a dim red bed, strength 1; a green light 30 degrees along the bitangent, a red one 30 degrees along the tangent: rotation 0 stretches the lobe along the tangent (the red light shows), rotation pi / 2 (counter-clockwise from the tangent, README anisotropyRotation) along the bitangent (green)."),
  material: (name, v) => aniMat(name, { anisotropyStrength: 1, anisotropyRotation: v }), path: ["extensions", AN, "anisotropyRotation"], sig: "float", V: Math.PI / 2, W: 0,
  uses: [AN, LIGHTS], tangent: true, scenery: aniScenery(90)
}];

/* ---------- IRIDESCENCE ---------- */
/** Roughness 0.5 (alpha 0.25: the peak is 16 times lower than at 0.25, so the lights are 16 times stronger) keeps the highlight on the plate for any view vector. */
const IRID_LUX = 1.6;
const IRID_ROUGH = 0.5;
const T_G = 130, T_R = 100;
const FILM = { iridescenceFactor: 1, iridescenceIor: 5 };
const presentScenery = (st: StageApi): void => light(st, "rig.ir.green", GREEN_LIGHT, IRID_LUX, [0, 0, 1]);
const CROSS_LUX = 0.9;
const crossScenery = (st: StageApi): void => {
  light(st, "rig.ir.red", RED_LIGHT, CROSS_LUX, [0, 0, 1]);
  light(st, "rig.ir.green2", GREEN_LIGHT, CROSS_LUX, [0, 0, 1]);
};
const PRESENT_BED: V3 = [0.4, 0, 0];
const NO_BED: V3 = [0, 0, 0];
const irMat = (name: string, bed: V3, props: Record<string, unknown>): MatSpec => glossy(name, bed, IRID_ROUGH, { [IR]: props });

/** One light, red bed: the film makes the green highlight. */
export const iridescencePresentGates = (): GateDef[] => {
  const t = (prop: string) => M(`extensions/${IR}/${prop}`);
  const g = (prop: string, label: string[], V: V, W: V, props: (v: V) => Record<string, unknown>, what: string): GateDef => ({
    id: t(prop), tmpl: [t(prop)], label,
    spec: note(t(prop), `Black glossy plate over a dim red bed under one green light on the mirror direction: the thin film (ior 5, 130 nm) lifts the reflectance about 20 times (saturated green highlight), without it the 0.04 highlight stays far below the bed (RED). ${what}`),
    material: (name, v) => irMat(name, PRESENT_BED, props(v)), path: ["extensions", IR, prop], sig: "float", V, W, uses: [IR, LIGHTS], scenery: presentScenery
  });
  return [
    g("iridescenceFactor", ["iridescenceFactor", "0 -> 1 (film)"], 1, 0, (v) => ({ ...FILM, iridescenceFactor: v, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G }), "Factor 0 is no film, 1 the full film."),
    g("iridescenceIor", ["iridescenceIor", "1.3 -> 5 (film)"], 5, 1.3, (v) => ({ ...FILM, iridescenceIor: v, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G }), "The film's own ior 1.3 (the default) makes too weak a film, 5 the strong one."),
    ...ttGates({
      tmpl: t("iridescenceTexture"), jsonPath: ["extensions", IR, "iridescenceTexture"], label: "iridescenceTexture", uses: [IR, LIGHTS], scenery: presentScenery,
      material: (name, tx) => irMat(name, PRESENT_BED, { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G, iridescenceTexture: extTex(tx) }),
      what: "Black glossy plate over a dim red bed under one green light: the right texel R 255 is the full film (green highlight), the left texel R 0 no film (red bed)."
    }, px(0, 255, 255), px(255, 0, 0))
  ];
};

/** A red and a green light, no bed: the film thickness decides which light's reflectance wins. */
export const iridescenceCrossGates = (): GateDef[] => {
  const t = (prop: string) => M(`extensions/${IR}/${prop}`);
  const g = (prop: string, label: string[], props: (v: V) => Record<string, unknown>, what: string, textured = false): GateDef => ({
    id: t(prop), tmpl: [t(prop)], label, textured,
    spec: note(t(prop), `Black glossy plate under a red and a green light on the mirror direction: a film of ior 5 reflects the green light 4.8 times better than the red at 130 nm (green plate) and the red 3.1 times better at 100 nm (red plate). ${what}`),
    material: (name, v) => irMat(name, NO_BED, props(v)), path: ["extensions", IR, prop], sig: "float", V: T_G, W: T_R, uses: [IR, LIGHTS], scenery: crossScenery
  });
  const THICK_G0 = extTex({ img: { name: "gate_ir_thick_g0", image: texels(px(255, 0, 255), px(255, 0, 255)) }, sampler: NEAREST_CLAMP });
  return [
    g("iridescenceThicknessMaximum", ["thickness max", "100 -> 130 nm"], (v) => ({ ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: v }), "Without a thickness texture the film is the maximum thick: 100 nm (red) -> 130 nm (green)."),
    g("iridescenceThicknessMinimum", ["thickness min", "100 -> 130 nm"], (v) => ({ ...FILM, iridescenceThicknessMinimum: v, iridescenceThicknessMaximum: 400, iridescenceThicknessTexture: THICK_G0 }), "A thickness texture of G 0 makes the thickness the minimum (the maximum is 400 nm): 100 nm (red) -> 130 nm (green).", true),
    ...ttGates({
      tmpl: t("iridescenceThicknessTexture"), jsonPath: ["extensions", IR, "iridescenceThicknessTexture"], label: "thicknessTexture", uses: [IR, LIGHTS], scenery: crossScenery,
      material: (name, tx) => irMat(name, NO_BED, { ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_G, iridescenceThicknessTexture: extTex(tx) }),
      what: "Thickness texture G between 100 nm (minimum) and 130 nm (maximum): the right texel G 255 is 130 nm (green plate), the left texel G 0 is 100 nm (red plate)."
    }, px(255, 0, 255), px(255, 255, 255))
  ];
};
