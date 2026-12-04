/**
 * Self-verifying ("gate") cells of the specular-lobe KHR material extensions (ext.lightGates, group Material_LightGates, `lighting: "asset"`):
 * clearcoat, specular, ior, sheen, anisotropy, iridescence. The pair modules (khr.clearcoat, ...) prove decoding with comparePair /
 * mustDiffer ("weak"); a gate has ONE plate and ONE marker that is green when the extension is read as specified and RED when read wrongly.
 *
 * Staging: no environment and no harness light; the asset's KHR_lights_punctual directional lights are the only light (see gateKit.ts for the
 * PRESENT / ABSENT / CROSS-FADE patterns). The plate faces the camera on a black, rough, dielectric base (clearcoat, sheen) or a glossy one
 * (specular, ior, anisotropy, iridescence) whose own lobe is the thing under test. Every gate lists the mutants (JSON rewrites of the wrong
 * reading) that must turn it red.
 *
 * Light budget (GGX, dielectric F0 0.04, roughness 0.25 => alpha 0.0625; plate normal = view = light): the specular peak is
 * F0 * D * Vis = 0.04 * 81.5 * 0.25 = 0.82 per unit lux, so lux 1 gives a bright (231/255) highlight; "bed" = emissive (0.2, 0, 0) / (0, 0.2, 0),
 * 124/255.
 */
import type { CellBuilder } from "../../cell/cell";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { NEAREST_CLAMP } from "../materialCommon";
import { dq, dropExtension, dropProperty, dropScale, ignoreTexCoord, mapTexture, mutants, setProperty, slot, texels, type Mat, type MutantDef } from "./common";
import { addGateMarker, addLights, addPlate, GREEN_BED, GREEN_LIGHT, lightForHalf, RED_BED, RED_LIGHT, unlitDecor, type LightSpec } from "./gateKit";

const CC = "KHR_materials_clearcoat";
const SP = "KHR_materials_specular";
const IOR = "KHR_materials_ior";
const SH = "KHR_materials_sheen";
const AN = "KHR_materials_anisotropy";
const IR = "KHR_materials_iridescence";

type V3 = [number, number, number];
type RGBA = [number, number, number, number];
interface Gate {
  mat: Mat;
  lights: LightSpec[];
  tangent?: boolean;
  /** Spec item ids this gate verifies. */
  covers: string[];
  /** Mutant ids (see MUT) that must render red on it. */
  muts: string[];
}

/* ------------------------------------------------------------------ building blocks */
/** Roughness 1 black dielectric: its own highlight is negligible, so only the layer under test shows (coat). */
const matte = (bed: V3): NonNullable<Mat["base"]> => ({ baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: bed });
/** Roughness 0.25 black dielectric: its own GGX lobe is the thing under test (specular, ior, anisotropy, iridescence). */
/** Black metal, roughness 1: no diffuse and a Fresnel of ~0.0006 at the sheen gates' half-vector angle, so the base adds NO lobe at grazing light (a black dielectric reflects 40% there). */
const blackMetal = (bed: V3): NonNullable<Mat["base"]> => ({ baseColorFactor: [0, 0, 0, 1], metallicFactor: 1, roughnessFactor: 1, emissiveFactor: bed });
const glossy = (bed: V3): NonNullable<Mat["base"]> => ({ baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 0.25, emissiveFactor: bed });

/** Present gate: red bed, a green light on the mirror direction. */
const present = (mat: NonNullable<Mat["base"]>, ext: Mat["ext"], lux: number, over: Partial<Gate> = {}): Pick<Gate, "mat" | "lights"> & Partial<Gate> => ({
  mat: { base: mat, ...(ext ? { ext } : {}) }, lights: [{ color: GREEN_LIGHT, lux }], ...over
});
/** Absent gate: green bed, a red light. */
const absent = (mat: NonNullable<Mat["base"]>, ext: Mat["ext"], lux: number, over: Partial<Gate> = {}): Pick<Gate, "mat" | "lights"> & Partial<Gate> => ({
  mat: { base: mat, ...(ext ? { ext } : {}) }, lights: [{ color: RED_LIGHT, lux }], ...over
});

/** Tangent-space normal tilted `deg` toward azimuth (0.6, 0.8): both components non-zero so that a swap or a mirrored green channel is detectable. */
const tilt = (deg: number): V3 => {
  const s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180);
  return [s * 0.6, s * 0.8, c];
};
const texelOfNormal = (n: V3): RGBA => [Math.round(((n[0] + 1) / 2) * 255), Math.round(((n[1] + 1) / 2) * 255), Math.round(((n[2] + 1) / 2) * 255), 255];
const decodeNormal = (t: RGBA): V3 => {
  const v: V3 = [(2 * t[0]) / 255 - 1, (2 * t[1]) / 255 - 1, (2 * t[2]) / 255 - 1];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** Light direction whose mirror reflection (view +Z) is the unit vector n. */
const mirror = (n: V3): V3 => {
  const r = (x: number) => Math.round(x * 1e9) / 1e9;
  return [r(2 * n[2] * n[0]), r(2 * n[2] * n[1]), r(2 * n[2] * n[2] - 1)];
};

const LUX = { coat: 1, spec: 1, specLow: 0.04, ior: 0.055, sheen: 50, aniso: 14, irid: 0.045 };

/* ------------------------------------------------------------------ the gates */
const gates: Record<string, Gate> = {};
const add = (id: string, g: Omit<Gate, "muts" | "covers"> & Partial<Pick<Gate, "muts" | "covers">>, covers: string[], muts: string[]): void => {
  gates[id] = { ...g, covers, muts };
};
const c = (ext: string, ...ids: string[]): string[] => ids.map((i) => `${ext}/${i}`);

/* ---- clearcoat: a smooth coat (roughness 0.25) over a rough black base; the green light's mirror lobe is the coat */
const COAT = { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.25 };
const NORMAL_TEXEL = texelOfNormal(tilt(32));
const COAT_N = decodeNormal(NORMAL_TEXEL);
add("cc-on", present(matte(RED_BED), { [CC]: COAT }, LUX.coat), c(CC, "clearcoatFactor", "clearcoatRoughnessFactor"), ["cc-drop-ext", "cc-factor-zero"]);
add("cc-factor-zero", absent(matte(GREEN_BED), { [CC]: { ...COAT, clearcoatFactor: 0 } }, LUX.coat), c(CC, "clearcoatFactor", "behaviour.zero-factor-disables"), ["cc-factor-one"]);
add("cc-factor-default", absent(matte(GREEN_BED), { [CC]: { clearcoatRoughnessFactor: 0.25 } }, LUX.coat), c(CC, "clearcoatFactor", "behaviour.zero-factor-disables"), ["cc-factor-default-one"]);
add("cc-tex-r", present(matte(RED_BED), { [CC]: { ...COAT, clearcoatTexture: slot("cc_r_full", [255, 0, 0, 255], [255, 0, 0, 255]) } }, LUX.coat), c(CC, "clearcoatTexture", "behaviour.intensity-factor-times-texture-r"), ["cc-tex-reads-g"]);
add("cc-tex-r0", absent(matte(GREEN_BED), { [CC]: { ...COAT, clearcoatTexture: slot("cc_r_zero", [0, 255, 255, 255], [0, 255, 255, 255]) } }, LUX.coat), c(CC, "clearcoatTexture", "behaviour.intensity-factor-times-texture-r"), ["cc-tex-ignored", "cc-tex-reads-g"]);
add("cc-tex-uv1", present(matte(RED_BED), { [CC]: { ...COAT, clearcoatTexture: slot("cc_r_uv1", [0, 255, 255, 255], [255, 0, 0, 255], 1) } }, LUX.coat), c(CC, "clearcoatTexture"), ["cc-texcoord-ignored"]);
add("cc-factor0-tex", absent(matte(GREEN_BED), { [CC]: { ...COAT, clearcoatFactor: 0, clearcoatTexture: slot("cc_r_one", [255, 255, 255, 255], [255, 255, 255, 255]) } }, LUX.coat), c(CC, "clearcoatFactor", "behaviour.intensity-factor-times-texture-r", "behaviour.zero-factor-disables"), ["cc-factor-one"]);
add("cc-rough-one", absent(matte(GREEN_BED), { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 1 } }, LUX.coat), c(CC, "clearcoatRoughnessFactor"), ["cc-rough-ignored"]);
add("cc-rough-tex-g", present(matte(RED_BED), { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 1, clearcoatRoughnessTexture: slot("cc_g_quarter", [255, 64, 255, 255], [255, 64, 255, 255]) } }, LUX.coat), c(CC, "clearcoatRoughnessTexture", "behaviour.roughness-factor-times-texture-g"), ["cc-rough-tex-ignored", "cc-rough-reads-r"]);
add("cc-rough-tex-uv1", present(matte(RED_BED), { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 1, clearcoatRoughnessTexture: slot("cc_g_uv1", [0, 255, 0, 255], [255, 64, 255, 255], 1) } }, LUX.coat), c(CC, "clearcoatRoughnessTexture"), ["cc-rough-texcoord-ignored"]);
add("cc-rough-factor-tex", present(matte(RED_BED), { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: dq(64), clearcoatRoughnessTexture: slot("cc_g_one", [0, 255, 0, 255], [0, 255, 0, 255]) } }, LUX.coat), c(CC, "clearcoatRoughnessFactor", "behaviour.roughness-factor-times-texture-g"), ["cc-rough-factor-one"]);
add("cc-normal", {
  ...present(matte(RED_BED), { [CC]: { ...COAT, clearcoatNormalTexture: slot("cc_normal_tilt", NORMAL_TEXEL, NORMAL_TEXEL) } }, LUX.coat), tangent: true,
  lights: [{ color: GREEN_LIGHT, lux: LUX.coat, dir: mirror(COAT_N) }]
}, c(CC, "clearcoatNormalTexture", "behaviour.coat-normal-tangent-frame"), ["cc-normal-ignored", "cc-normal-green-flipped", "cc-normal-xy-swapped"]);
add("cc-normal-scale0", {
  ...present(matte(RED_BED), { [CC]: { ...COAT, clearcoatNormalTexture: slot("cc_normal_steep", texelOfNormal(tilt(55)), texelOfNormal(tilt(55)), 0, { scale: 0 }) } }, LUX.coat), tangent: true
}, c(CC, "clearcoatNormalTexture", "behaviour.coat-normal-scale-applies"), ["cc-scale-ignored"]);
add("cc-base-normal", {
  mat: {
    base: { ...matte(RED_BED), normalTex: { img: { name: "base_normal_steep", image: texels(texelOfNormal(tilt(50))) }, sampler: NEAREST_CLAMP } },
    ext: { [CC]: COAT }
  },
  lights: [{ color: GREEN_LIGHT, lux: LUX.coat }], tangent: true
}, c(CC, "behaviour.no-coat-normal-means-geometric"), ["cc-coat-uses-base-normal"]);

/* ---- specular: the glossy dielectric's own lobe; F0 = 0.04 * specularColor, weight = specularFactor * texture.a */
add("sp-default", present(glossy(RED_BED), { [SP]: {} }, LUX.spec), c(SP, "specularFactor", "specularColorFactor"), ["sp-default-zero"]);
add("sp-zero", absent(glossy(GREEN_BED), { [SP]: { specularFactor: 0 } }, LUX.spec), c(SP, "specularFactor", "behaviour.zero-specular-pure-diffuse"), ["sp-factor-dropped"]);
add("sp-tex-a", present(glossy(RED_BED), { [SP]: { specularTexture: slot("sp_a_full", [0, 0, 0, 255], [0, 0, 0, 255]) } }, LUX.spec), c(SP, "specularTexture", "behaviour.factor-times-texture-a"), ["sp-tex-reads-r"]);
add("sp-tex-a0", absent(glossy(GREEN_BED), { [SP]: { specularTexture: slot("sp_a_zero", [255, 255, 255, 0], [255, 255, 255, 0]) } }, LUX.spec), c(SP, "specularTexture", "behaviour.factor-times-texture-a"), ["sp-tex-ignored", "sp-tex-reads-r"]);
add("sp-tex-uv1", present(glossy(RED_BED), { [SP]: { specularTexture: slot("sp_a_uv1", [255, 255, 255, 0], [0, 0, 0, 255], 1) } }, LUX.spec), c(SP, "specularTexture"), ["sp-texcoord-ignored"]);
add("sp-factor0-tex", absent(glossy(GREEN_BED), { [SP]: { specularFactor: 0, specularTexture: slot("sp_a_one", [0, 0, 0, 255], [0, 0, 0, 255]) } }, LUX.spec), c(SP, "specularFactor", "behaviour.factor-times-texture-a"), ["sp-factor-one"]);
add("sp-color0", absent(glossy(GREEN_BED), { [SP]: { specularColorFactor: [0, 0, 0] } }, LUX.spec), c(SP, "specularColorFactor", "behaviour.weight-and-f0-color-in-fresnel-mix"), ["sp-color-dropped"]);
/** Cross-fade: the (0,1,0) specular colour lets only the GREEN light's lobe through; ignoring it hands the plate to the (much stronger) red light. */
const CROSS_SP: LightSpec[] = [{ color: RED_LIGHT, lux: 1 }, { color: GREEN_LIGHT, lux: 0.37 }];
const crossBed = (bed: V3): NonNullable<Mat["base"]> => glossy(bed);
add("sp-color-cross", { mat: { base: crossBed([0.06, 0, 0]), ext: { [SP]: { specularColorFactor: [0, 1, 0] } } }, lights: CROSS_SP }, c(SP, "specularColorFactor", "behaviour.weight-and-f0-color-in-fresnel-mix"), ["sp-color-dropped", "sp-color-red"]);
add("sp-colortex-a", { mat: { base: crossBed([0.06, 0, 0]), ext: { [SP]: { specularColorFactor: [0, 1, 1], specularColorTexture: slot("sp_col_a", [255, 255, 0, 255], [255, 255, 0, 255]) } } }, lights: CROSS_SP }, c(SP, "specularColorTexture", "behaviour.color-factor-times-texture-rgb"), ["sp-colortex-factor-ignored"]);
add("sp-colortex-b", { mat: { base: crossBed([0.06, 0, 0]), ext: { [SP]: { specularColorFactor: [1, 1, 0], specularColorTexture: slot("sp_col_b", [0, 255, 255, 255], [0, 255, 255, 255]) } } }, lights: CROSS_SP }, c(SP, "specularColorTexture", "behaviour.color-factor-times-texture-rgb"), ["sp-colortex-ignored"]);
add("sp-colortex-uv1", { mat: { base: crossBed([0.06, 0, 0]), ext: { [SP]: { specularColorTexture: slot("sp_col_uv1", [255, 255, 0, 255], [0, 255, 0, 255], 1) } } }, lights: CROSS_SP }, c(SP, "specularColorTexture"), ["sp-colortex-texcoord-ignored"]);
add("sp-metal", present({ baseColorFactor: [0, 1, 0, 1], metallicFactor: 1, roughnessFactor: 0.25, emissiveFactor: RED_BED }, { [SP]: { specularFactor: 0 } }, LUX.spec), c(SP, "behaviour.dielectric-only"), ["sp-metal-weighted"]);
add("sp-f0-clamp", absent(glossy(GREEN_BED), { [SP]: { specularColorFactor: [1000, 1000, 1000], specularFactor: 0.05 } }, LUX.specLow), c(SP, "behaviour.f0-clamped-before-weight"), ["sp-f0-unclamped"]);

/* ---- ior: F0 = ((ior - 1) / (ior + 1))^2; default 1.5 (F0 0.04); 0 = F fixed at 1 */
add("ior-default", { mat: { base: glossy([0.15, 0, 0]) }, lights: [{ color: GREEN_LIGHT, lux: LUX.spec }] }, c(IOR, "behaviour.default-1-5"), ["ior-one-added"]);
add("ior-empty", present(glossy([0.15, 0, 0]), { [IOR]: {} }, LUX.spec), c(IOR, "behaviour.default-1-5", "ior"), ["ior-one"]);
add("ior-one", absent(glossy(GREEN_BED), { [IOR]: { ior: 1 } }, LUX.spec), c(IOR, "ior", "behaviour.ior-drives-dielectric-fresnel", "behaviour.ior-one-no-reflection"), ["ior-dropped"]);
add("ior-high", present(glossy([0.31, 0, 0]), { [IOR]: { ior: 10 } }, LUX.ior), c(IOR, "ior", "behaviour.ior-drives-dielectric-fresnel"), ["ior-dropped"]);
add("ior-zero", present(glossy([0.31, 0, 0]), { [IOR]: { ior: 0 } }, LUX.ior), c(IOR, "behaviour.zero-is-specgloss-compat-mode"), ["ior-dropped", "ior-zero-as-one"]);
add("ior-specular", present(glossy([0.31, 0, 0]), { [IOR]: { ior: 10 }, [SP]: { specularFactor: 0.5 } }, LUX.ior * 2), [...c(IOR, "behaviour.scales-specular-fresnel"), ...c(SP, "behaviour.ior-replaces-0-04")], ["ior-dropped"]);

/* ---- sheen: Charlie lobe, strongest at grazing light: the light is 80 degrees off the normal, the half vector 40 */
const GRAZE = lightForHalf(40, 0);
const sheenLight = (color: V3, lux = LUX.sheen): LightSpec => ({ color, lux, dir: GRAZE });
const GREEN_BED_HI: V3 = [0, 0.3, 0];
const SHEEN_CROSS: LightSpec[] = [sheenLight(RED_LIGHT, 84), sheenLight(GREEN_LIGHT, 20)];
const SHEEN = { sheenColorFactor: [0, 1, 0] as V3, sheenRoughnessFactor: 1 };
add("sh-on", { mat: { base: blackMetal(RED_BED), ext: { [SH]: SHEEN } }, lights: [sheenLight(GREEN_LIGHT)] }, c(SH, "sheenColorFactor", "sheenRoughnessFactor", "behaviour.roughness-widens-lobe"), ["sh-drop-ext", "sh-rough-zero"]);
/** Sheen sits UNDER a clearcoat (sheen README l.71): the active coat must not remove the sheen lobe. */
add("sh-under-coat", { mat: { base: blackMetal(RED_BED), ext: { [SH]: SHEEN, [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.25 } } }, lights: [sheenLight(GREEN_LIGHT)] }, c(SH, "behaviour.layered-under-clearcoat"), ["sh-drop-ext"]);
add("sh-default", { mat: { base: blackMetal(GREEN_BED_HI), ext: { [SH]: { sheenRoughnessFactor: 1 } } }, lights: [sheenLight(RED_LIGHT, 70)] }, c(SH, "behaviour.default-black-no-effect", "sheenColorFactor"), ["sh-default-white"]);
add("sh-color-a", { mat: { base: { ...blackMetal([0, 0, 0]) }, ext: { [SH]: { sheenColorFactor: [1, 1, 0], sheenRoughnessFactor: 1, sheenColorTexture: slot("sh_col_a", [0, 255, 255, 255], [0, 255, 255, 255]) } } }, lights: SHEEN_CROSS }, c(SH, "sheenColorTexture", "behaviour.color-factor-times-texture-rgb"), ["sh-colortex-ignored"]);
add("sh-color-b", { mat: { base: { ...blackMetal([0, 0, 0]) }, ext: { [SH]: { sheenColorFactor: [0, 1, 1], sheenRoughnessFactor: 1, sheenColorTexture: slot("sh_col_b", [255, 255, 0, 255], [255, 255, 0, 255]) } } }, lights: SHEEN_CROSS }, c(SH, "sheenColorTexture", "sheenColorFactor", "behaviour.color-factor-times-texture-rgb"), ["sh-colortex-factor-ignored"]);
add("sh-color-uv1", { mat: { base: { ...blackMetal([0, 0, 0]) }, ext: { [SH]: { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 1, sheenColorTexture: slot("sh_col_uv1", [255, 255, 0, 255], [0, 255, 0, 255], 1) } } }, lights: SHEEN_CROSS }, c(SH, "sheenColorTexture"), ["sh-colortex-texcoord-ignored"]);
add("sh-rough-tex-a", { mat: { base: blackMetal(RED_BED), ext: { [SH]: { sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sh_a_full", [13, 13, 13, 255], [13, 13, 13, 255]) } } }, lights: [sheenLight(GREEN_LIGHT)] }, c(SH, "sheenRoughnessTexture", "behaviour.roughness-factor-times-texture-a"), ["sh-rough-reads-r"]);
add("sh-rough-tex-a-low", { mat: { base: blackMetal(GREEN_BED_HI), ext: { [SH]: { sheenColorFactor: [1, 0, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sh_a_low", [255, 255, 255, 26], [255, 255, 255, 26]) } } }, lights: [sheenLight(RED_LIGHT, 70)] }, c(SH, "sheenRoughnessTexture", "behaviour.roughness-factor-times-texture-a"), ["sh-rough-reads-r", "sh-rough-tex-ignored"]);
/** Sheen roughness exactly 0 (texture alpha 0): the lobe is a needle, invisible at this angle. three.js multiplies the texture after its roughness clamp, divides by 0 and renders NaN (black). */
add("sh-rough-tex-a0", { mat: { base: blackMetal(GREEN_BED_HI), ext: { [SH]: { sheenColorFactor: [1, 0, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sh_a_zero", [255, 255, 255, 0], [255, 255, 255, 0]) } } }, lights: [sheenLight(RED_LIGHT, 70)] }, c(SH, "sheenRoughnessTexture", "behaviour.roughness-factor-times-texture-a", "behaviour.roughness-zero-valid"), ["sh-rough-reads-r", "sh-rough-tex-ignored"]);
add("sh-rough-uv1", { mat: { base: blackMetal(RED_BED), ext: { [SH]: { sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sh_a_uv1", [255, 255, 255, 26], [13, 13, 13, 255], 1) } } }, lights: [sheenLight(GREEN_LIGHT)] }, c(SH, "sheenRoughnessTexture"), ["sh-rough-texcoord-ignored"]);
add("sh-rough-factor0", { mat: { base: blackMetal(GREEN_BED_HI), ext: { [SH]: { sheenColorFactor: [1, 0, 0], sheenRoughnessFactor: dq(26), sheenRoughnessTexture: slot("sh_a_one", [0, 0, 0, 255], [0, 0, 0, 255]) } } }, lights: [sheenLight(RED_LIGHT, 70)] }, c(SH, "sheenRoughnessFactor", "behaviour.roughness-factor-times-texture-a"), ["sh-rough-factor-one"]);

/* ---- anisotropy: highlights stretch along the anisotropy direction. The half vector of the GREEN light is tilted 20 degrees along the expected direction, the
 * RED light's perpendicular to it: only the expected one shows (alpha_t = 1 along it, alpha_b = 0.0625 across: ~1000x). */
const aniLights = (phi: number): LightSpec[] => [{ color: GREEN_LIGHT, lux: LUX.aniso, dir: lightForHalf(20, phi) }, { color: RED_LIGHT, lux: LUX.aniso, dir: lightForHalf(20, phi + 90) }];
const aniMat = (ext: Record<string, unknown>, bed: V3 = [0.2, 0, 0]): Mat => ({ base: glossy(bed), ext: { [AN]: ext } });
const aniTex = (name: string, texel: RGBA) => slot(name, texel, texel);
add("an-default", { mat: aniMat({ anisotropyStrength: 1 }), lights: aniLights(0), tangent: true }, c(AN, "anisotropyStrength", "behaviour.default-direction-is-tangent", "behaviour.strength-raises-directional-roughness", "behaviour.anisotropic-ggx-distribution"), ["an-drop-ext", "an-strength-zero", "an-rot-quarter"]);
add("an-rot90", { mat: aniMat({ anisotropyStrength: 1, anisotropyRotation: Math.PI / 2 }), lights: aniLights(90), tangent: true }, c(AN, "anisotropyRotation", "behaviour.rotation-ccw-from-tangent"), ["an-rot-dropped"]);
add("an-rot45", { mat: aniMat({ anisotropyStrength: 1, anisotropyRotation: Math.PI / 4 }), lights: aniLights(45), tangent: true }, c(AN, "anisotropyRotation", "behaviour.rotation-ccw-from-tangent"), ["an-rot-clockwise", "an-rot-dropped"]);
add("an-strength0", { mat: aniMat({ anisotropyStrength: 0, anisotropyRotation: 0 }, [0, 0.2, 0]), lights: [{ color: RED_LIGHT, lux: 24, dir: lightForHalf(20, 0) }], tangent: true }, c(AN, "anisotropyStrength", "behaviour.strength-raises-directional-roughness", "behaviour.anisotropic-ggx-distribution"), ["an-strength-one"]);
add("an-tex-b0", { mat: aniMat({ anisotropyStrength: 1, anisotropyTexture: aniTex("an_b0", [255, 128, 0, 255]) }, [0, 0.2, 0]), lights: [{ color: RED_LIGHT, lux: 24, dir: lightForHalf(20, 0) }], tangent: true }, c(AN, "anisotropyTexture", "behaviour.strength-factor-times-texture-b"), ["an-tex-ignored", "an-tex-b-from-r"]);
add("an-tex-dir45", { mat: aniMat({ anisotropyStrength: 1, anisotropyTexture: aniTex("an_dir45", [255, 255, 255, 255]) }), lights: aniLights(45), tangent: true }, c(AN, "anisotropyTexture", "behaviour.texture-rg-direction-b-strength"), ["an-tex-ignored", "an-tex-g-inverted"]);
add("an-tex-rot", { mat: aniMat({ anisotropyStrength: 1, anisotropyRotation: Math.PI / 4, anisotropyTexture: aniTex("an_dir90", [128, 255, 255, 255]) }), lights: aniLights(135), tangent: true }, c(AN, "anisotropyTexture", "anisotropyRotation", "behaviour.texture-rg-direction-b-strength", "behaviour.texture-direction-then-rotation"), ["an-rot-dropped", "an-tex-ignored"]);
add("an-tex-uv1", { mat: aniMat({ anisotropyStrength: 1, anisotropyTexture: slot("an_uv1", [255, 128, 255, 255], [128, 255, 255, 255], 1) }), lights: aniLights(90), tangent: true }, c(AN, "anisotropyTexture"), ["an-texcoord-ignored"]);

/* ---- iridescence: a film of ior 5 on the dielectric gives F(G) = 0.81 at 130 nm and F(R) = 1.06 at 100 nm (the spec's Belcour/Barla model, README l.162-215, evaluated
 * by tests/pbrGates.test.ts): ~20x the plain F0 0.04. The thickness picks which of the two lights wins. */
const FILM = { iridescenceFactor: 1, iridescenceIor: 5 };
const T_G = 130, T_R = 100; // F = (0.17, 0.81, 0.37) / (1.06, 0.34, 0.53)
const T_R2 = 160; // F = (0.94, 0.29, 0.74)
const irCross: LightSpec[] = [{ color: RED_LIGHT, lux: LUX.irid }, { color: GREEN_LIGHT, lux: LUX.irid }];
const irMat = (ext: Record<string, unknown>, bed: V3 = [0, 0, 0]): Mat => ({ base: glossy(bed), ext: { [IR]: ext } });
add("ir-on", present(glossy([0.31, 0, 0]), { [IR]: { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G } }, LUX.irid), c(IR, "iridescenceFactor", "iridescenceIor", "behaviour.thinfilm-ior-independent", "behaviour.replaces-metal-and-dielectric-fresnel"), ["ir-drop-ext", "ir-film-ior-default"]);
/** The metal branch: a metal of base colour 0.04 has the same F0 as the dielectric, so the same film gives the same F (the model derives the base IOR from F0 for both). */
add("ir-metal", present({ baseColorFactor: [0.04, 0.04, 0.04, 1], metallicFactor: 1, roughnessFactor: 0.25, emissiveFactor: [0.31, 0, 0] }, { [IR]: { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G } }, LUX.irid), c(IR, "behaviour.replaces-metal-and-dielectric-fresnel"), ["ir-drop-ext"]);
add("ir-factor0", absent(glossy(GREEN_BED), { [IR]: { ...FILM, iridescenceFactor: 0, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_R } }, LUX.irid), c(IR, "iridescenceFactor", "behaviour.zero-factor-no-effect"), ["ir-factor-one"]);
add("ir-default", absent(glossy(GREEN_BED), { [IR]: { iridescenceIor: 5, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_R } }, LUX.irid), c(IR, "iridescenceFactor", "behaviour.zero-factor-no-effect"), ["ir-factor-one"]);
add("ir-tex-r", present(glossy([0.31, 0, 0]), { [IR]: { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G, iridescenceTexture: slot("ir_r_full", [255, 0, 0, 255], [255, 0, 0, 255]) } }, LUX.irid), c(IR, "iridescenceTexture", "behaviour.intensity-factor-times-texture-r"), ["ir-tex-reads-g"]);
add("ir-tex-r0", absent(glossy(GREEN_BED), { [IR]: { ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_R, iridescenceTexture: slot("ir_r_zero", [0, 255, 255, 255], [0, 255, 255, 255]) } }, LUX.irid), c(IR, "iridescenceTexture", "behaviour.intensity-factor-times-texture-r"), ["ir-tex-ignored", "ir-tex-reads-g"]);
add("ir-tex-uv1", present(glossy([0.31, 0, 0]), { [IR]: { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G, iridescenceTexture: slot("ir_r_uv1", [0, 255, 255, 255], [255, 0, 0, 255], 1) } }, LUX.irid), c(IR, "iridescenceTexture"), ["ir-texcoord-ignored"]);
add("ir-thick-max", { mat: irMat({ ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_G }), lights: irCross }, c(IR, "iridescenceThicknessMaximum", "behaviour.no-thickness-texture-uses-maximum"), ["ir-thick-min-used"]);
add("ir-thick-minmax", { mat: irMat({ ...FILM, iridescenceThicknessMinimum: T_R2, iridescenceThicknessMaximum: T_G }), lights: irCross }, c(IR, "iridescenceThicknessMinimum", "iridescenceThicknessMaximum", "behaviour.no-thickness-texture-uses-maximum", "behaviour.minimum-may-exceed-maximum"), ["ir-thick-min-used", "ir-thick-sorted"]);
add("ir-thick-tex", { mat: irMat({ ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_R2, iridescenceThicknessTexture: slot("ir_g_half", [255, 128, 255, 255], [255, 128, 255, 255]) }), lights: irCross }, c(IR, "iridescenceThicknessTexture", "iridescenceThicknessMinimum", "behaviour.thickness-interpolated-min-max"), ["ir-thicktex-ignored", "ir-thicktex-reads-r"]);
add("ir-thick-uv1", { mat: irMat({ ...FILM, iridescenceThicknessMinimum: T_R, iridescenceThicknessMaximum: T_R2, iridescenceThicknessTexture: slot("ir_g_uv1", [255, 255, 255, 255], [255, 128, 255, 255], 1) }), lights: irCross }, c(IR, "iridescenceThicknessTexture"), ["ir-thicktex-texcoord-ignored"]);
add("ir-ior-film", present(glossy([0.31, 0, 0]), { [IR]: { ...FILM, iridescenceThicknessMinimum: T_G, iridescenceThicknessMaximum: T_G }, [IOR]: { ior: 1.5 } }, LUX.irid), c(IR, "iridescenceIor", "behaviour.thinfilm-ior-independent"), ["ir-film-ior-default", "ir-film-ior-base"]);
/**
 * The film's substrate: the spec derives the base IOR from the dielectric F0 (KHR_materials_ior, x KHR_materials_specular's colour, README l.155-166). With the DEFAULT film index 1.3 the response depends
 * strongly on it (tests/pbrGates.test.ts thinFilm): at 140 nm F(G) is 0.56 over a base of ior 10 and 0.27 over F0 0.4 (specularColorFactor 10 clamps F0 = 0.4), but 0.01 over the default ior 1.5.
 * A viewer whose film ignores the base's ior / specular colour shows no highlight over the red bed.
 */
const T_B = 140;
add("ir-base-ior", present(glossy([0.31, 0, 0]), { [IR]: { iridescenceFactor: 1, iridescenceThicknessMinimum: T_B, iridescenceThicknessMaximum: T_B }, [IOR]: { ior: 10 } }, 0.08), c(IR, "behaviour.uses-ior-and-specular"), ["ir-base-ior-dropped"]);
add("ir-base-specular", present(glossy([0.31, 0, 0]), { [IR]: { iridescenceFactor: 1, iridescenceThicknessMinimum: T_B, iridescenceThicknessMaximum: T_B }, [SP]: { specularColorFactor: [10, 10, 10] } }, 0.13), c(IR, "behaviour.uses-ior-and-specular"), ["ir-base-specular-dropped"]);

/* ------------------------------------------------------------------ mutants (JSON rewrites of the broken reading) */
const testMat = (fn: (m: any, j: GltfJson) => void) => (j: GltfJson): void => { for (const m of j.materials ?? []) if (m.name === "test") fn(m, j); }; // eslint-disable-line @typescript-eslint/no-explicit-any
const addExt = (name: string, value: Record<string, unknown>) => testMat((m, j) => {
  (m.extensions ??= {})[name] = value;
  const used = (j.extensionsUsed ??= []) as string[];
  if (!used.includes(name)) used.push(name);
});
const setSlotImage = (ext: string, slotName: string, fn: (t: RGBA) => RGBA) => mapTexture(ext, slotName, fn);
const flipG = (t: RGBA): RGBA => [t[0], 255 - t[1], t[2], t[3]];
const swapRG = (t: RGBA): RGBA => [t[1], t[0], t[2], t[3]];
const readG = (t: RGBA): RGBA => [t[1], t[1], t[1], t[3]];
const readR = (t: RGBA): RGBA => [t[0], t[0], t[0], t[3]];
const alphaFromR = (t: RGBA): RGBA => [t[0], t[1], t[2], t[0]];
const dropRotation = (ext: string) => dropProperty(ext, "anisotropyRotation");
const negRotation = testMat((m) => { const e = m.extensions[AN]; e.anisotropyRotation = -e.anisotropyRotation; });
const normalFromBase = testMat((m) => { m.extensions[CC].clearcoatNormalTexture = { index: m.normalTexture.index }; });
const dropTexInfo = (ext: string, slotName: string) => dropProperty(ext, slotName);

const M: Record<string, { description: string; rewrite: (j: GltfJson, p: Params) => void }> = {
  "cc-drop-ext": { description: "KHR_materials_clearcoat ignored (no coat lobe)", rewrite: dropExtension(CC) },
  "cc-factor-zero": { description: "clearcoatFactor read as 0", rewrite: setProperty(CC, "clearcoatFactor", 0) },
  "cc-factor-one": { description: "clearcoatFactor ignored (treated as 1)", rewrite: setProperty(CC, "clearcoatFactor", 1) },
  "cc-factor-default-one": { description: "a missing clearcoatFactor is read as 1 instead of the default 0", rewrite: setProperty(CC, "clearcoatFactor", 1) },
  "cc-tex-reads-g": { description: "clearcoatTexture read from the G channel instead of R", rewrite: setSlotImage(CC, "clearcoatTexture", readG) },
  "cc-tex-ignored": { description: "clearcoatTexture ignored", rewrite: dropTexInfo(CC, "clearcoatTexture") },
  "cc-texcoord-ignored": { description: "clearcoatTexture.texCoord ignored (TEXCOORD_0: the decoy texel)", rewrite: ignoreTexCoord(CC, "clearcoatTexture") },
  "cc-rough-ignored": { description: "clearcoatRoughnessFactor ignored (a smooth 0.25 coat instead of roughness 1)", rewrite: setProperty(CC, "clearcoatRoughnessFactor", 0.25) },
  "cc-rough-tex-ignored": { description: "clearcoatRoughnessTexture ignored", rewrite: dropTexInfo(CC, "clearcoatRoughnessTexture") },
  "cc-rough-reads-r": { description: "clearcoatRoughnessTexture read from the R channel instead of G", rewrite: setSlotImage(CC, "clearcoatRoughnessTexture", readR) },
  "cc-rough-texcoord-ignored": { description: "clearcoatRoughnessTexture.texCoord ignored", rewrite: ignoreTexCoord(CC, "clearcoatRoughnessTexture") },
  "cc-rough-factor-one": { description: "clearcoatRoughnessFactor ignored (treated as 1)", rewrite: setProperty(CC, "clearcoatRoughnessFactor", 1) },
  "cc-normal-ignored": { description: "clearcoatNormalTexture ignored (the coat uses the geometric normal)", rewrite: dropTexInfo(CC, "clearcoatNormalTexture") },
  "cc-normal-green-flipped": { description: "clearcoatNormalTexture green channel inverted (DirectX convention)", rewrite: setSlotImage(CC, "clearcoatNormalTexture", flipG) },
  "cc-normal-xy-swapped": { description: "clearcoatNormalTexture red and green swapped", rewrite: setSlotImage(CC, "clearcoatNormalTexture", swapRG) },
  "cc-scale-ignored": { description: "clearcoatNormalTexture.scale ignored (treated as 1)", rewrite: dropScale(CC, "clearcoatNormalTexture") },
  "cc-coat-uses-base-normal": { description: "a coat without clearcoatNormalTexture takes the base material's normal map", rewrite: normalFromBase },

  "sp-default-zero": { description: "the default specularFactor is read as 0", rewrite: setProperty(SP, "specularFactor", 0) },
  "sp-factor-dropped": { description: "specularFactor 0 ignored (default 1: the dielectric lobe stays)", rewrite: dropProperty(SP, "specularFactor") },
  "sp-tex-reads-r": { description: "specularTexture read from the R channel instead of alpha", rewrite: setSlotImage(SP, "specularTexture", alphaFromR) },
  "sp-tex-ignored": { description: "specularTexture ignored", rewrite: dropTexInfo(SP, "specularTexture") },
  "sp-texcoord-ignored": { description: "specularTexture.texCoord ignored", rewrite: ignoreTexCoord(SP, "specularTexture") },
  "sp-factor-one": { description: "specularFactor ignored (treated as 1)", rewrite: setProperty(SP, "specularFactor", 1) },
  "sp-color-dropped": { description: "specularColorFactor ignored (white)", rewrite: dropProperty(SP, "specularColorFactor") },
  "sp-color-red": { description: "specularColorFactor channels rotated (1,0,0)", rewrite: setProperty(SP, "specularColorFactor", [1, 0, 0]) },
  "sp-colortex-factor-ignored": { description: "specularColorFactor ignored (the texture alone)", rewrite: dropProperty(SP, "specularColorFactor") },
  "sp-colortex-ignored": { description: "specularColorTexture ignored (the factor alone)", rewrite: dropTexInfo(SP, "specularColorTexture") },
  "sp-colortex-texcoord-ignored": { description: "specularColorTexture.texCoord ignored", rewrite: ignoreTexCoord(SP, "specularColorTexture") },
  "sp-metal-weighted": { description: "the specular weight scales a metal's reflectance too (specularFactor 0 kills the metal lobe)", rewrite: testMat((m) => { m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; }) },
  "sp-f0-unclamped": { description: "F0 is not clamped to 1 before the weight (effective F0 1 instead of 0.05)", rewrite: setProperty(SP, "specularFactor", 1) },

  "ior-one-added": { description: "the default IOR is read as 1 (F0 0)", rewrite: addExt(IOR, { ior: 1 }) },
  "ior-one": { description: "an empty KHR_materials_ior is read as ior 1 (F0 0)", rewrite: setProperty(IOR, "ior", 1) },
  "ior-dropped": { description: "KHR_materials_ior ignored (default 1.5, F0 0.04)", rewrite: dropExtension(IOR) },
  "ior-zero-as-one": { description: "ior 0 read as 1 (F0 0) instead of the specular-glossiness mode (Fresnel 1)", rewrite: setProperty(IOR, "ior", 1) },

  "sh-drop-ext": { description: "KHR_materials_sheen ignored", rewrite: dropExtension(SH) },
  "sh-rough-zero": { description: "sheenRoughnessFactor read as 0 (a needle lobe at grazing)", rewrite: setProperty(SH, "sheenRoughnessFactor", 0) },
  "sh-default-white": { description: "the default sheenColorFactor is read as white instead of black", rewrite: setProperty(SH, "sheenColorFactor", [1, 1, 1]) },
  "sh-colortex-ignored": { description: "sheenColorTexture ignored (the factor alone)", rewrite: dropTexInfo(SH, "sheenColorTexture") },
  "sh-colortex-factor-ignored": { description: "sheenColorFactor ignored (treated as white: the texture alone)", rewrite: setProperty(SH, "sheenColorFactor", [1, 1, 1]) },
  "sh-colortex-texcoord-ignored": { description: "sheenColorTexture.texCoord ignored", rewrite: ignoreTexCoord(SH, "sheenColorTexture") },
  "sh-rough-reads-r": { description: "sheenRoughnessTexture read from R instead of alpha", rewrite: setSlotImage(SH, "sheenRoughnessTexture", alphaFromR) },
  "sh-rough-tex-ignored": { description: "sheenRoughnessTexture ignored", rewrite: dropTexInfo(SH, "sheenRoughnessTexture") },
  "sh-rough-texcoord-ignored": { description: "sheenRoughnessTexture.texCoord ignored", rewrite: ignoreTexCoord(SH, "sheenRoughnessTexture") },
  "sh-rough-factor-one": { description: "sheenRoughnessFactor ignored (treated as 1)", rewrite: setProperty(SH, "sheenRoughnessFactor", 1) },

  "an-drop-ext": { description: "KHR_materials_anisotropy ignored (isotropic lobe)", rewrite: dropExtension(AN) },
  "an-strength-zero": { description: "anisotropyStrength read as 0", rewrite: setProperty(AN, "anisotropyStrength", 0) },
  "an-strength-one": { description: "anisotropyStrength 0 ignored (treated as 1)", rewrite: setProperty(AN, "anisotropyStrength", 1) },
  "an-rot-quarter": { description: "a stray rotation of 90 degrees is applied although anisotropyRotation is absent", rewrite: setProperty(AN, "anisotropyRotation", Math.PI / 2) },
  "an-rot-dropped": { description: "anisotropyRotation ignored", rewrite: dropRotation(AN) },
  "an-rot-clockwise": { description: "anisotropyRotation measured clockwise instead of counter-clockwise", rewrite: negRotation },
  "an-tex-ignored": { description: "anisotropyTexture ignored", rewrite: dropTexInfo(AN, "anisotropyTexture") },
  "an-tex-b-from-r": { description: "the anisotropy strength is read from the red channel instead of blue", rewrite: setSlotImage(AN, "anisotropyTexture", (t) => [t[0], t[1], t[0], t[3]]) },
  "an-tex-g-inverted": { description: "anisotropyTexture green (the bitangent component) inverted", rewrite: setSlotImage(AN, "anisotropyTexture", flipG) },
  "an-texcoord-ignored": { description: "anisotropyTexture.texCoord ignored", rewrite: ignoreTexCoord(AN, "anisotropyTexture") },

  "ir-drop-ext": { description: "KHR_materials_iridescence ignored (plain F0 0.04)", rewrite: dropExtension(IR) },
  "ir-film-ior-default": { description: "iridescenceIor ignored (default 1.3)", rewrite: dropProperty(IR, "iridescenceIor") },
  "ir-film-ior-base": { description: "the film takes the base material's IOR 1.5 instead of its own iridescenceIor", rewrite: setProperty(IR, "iridescenceIor", 1.5) },
  "ir-factor-one": { description: "iridescenceFactor 0 / default read as 1", rewrite: setProperty(IR, "iridescenceFactor", 1) },
  "ir-tex-reads-g": { description: "iridescenceTexture read from G instead of R", rewrite: setSlotImage(IR, "iridescenceTexture", readG) },
  "ir-tex-ignored": { description: "iridescenceTexture ignored", rewrite: dropTexInfo(IR, "iridescenceTexture") },
  "ir-texcoord-ignored": { description: "iridescenceTexture.texCoord ignored", rewrite: ignoreTexCoord(IR, "iridescenceTexture") },
  "ir-base-ior-dropped": { description: "the film ignores KHR_materials_ior of the base (substrate index 1.5)", rewrite: dropExtension(IOR) },
  "ir-base-specular-dropped": { description: "the film ignores KHR_materials_specular's specularColorFactor (base F0 0.04)", rewrite: dropExtension(SP) },
  "ir-thick-min-used": { description: "without a thickness texture the film takes iridescenceThicknessMinimum instead of the maximum", rewrite: testMat((m) => { const e = m.extensions[IR]; e.iridescenceThicknessMaximum = e.iridescenceThicknessMinimum; }) },
  "ir-thick-sorted": { description: "minimum and maximum are re-sorted (the larger is the maximum) although the minimum MAY exceed the maximum", rewrite: testMat((m) => { const e = m.extensions[IR]; const a = e.iridescenceThicknessMinimum, b = e.iridescenceThicknessMaximum; e.iridescenceThicknessMinimum = Math.min(a, b); e.iridescenceThicknessMaximum = Math.max(a, b); }) },
  "ir-thicktex-ignored": { description: "iridescenceThicknessTexture ignored (thickness = maximum)", rewrite: dropTexInfo(IR, "iridescenceThicknessTexture") },
  "ir-thicktex-reads-r": { description: "iridescenceThicknessTexture read from R instead of G", rewrite: setSlotImage(IR, "iridescenceThicknessTexture", (t) => [t[0], t[0], t[0], t[3]]) },
  "ir-thicktex-texcoord-ignored": { description: "iridescenceThicknessTexture.texCoord ignored", rewrite: ignoreTexCoord(IR, "iridescenceThicknessTexture") }
};

/* ------------------------------------------------------------------ module */
const ids = Object.keys(gates);
const gatesUsing = (mut: string): string[] => ids.filter((g) => gates[g].muts.includes(mut));
const defs: MutantDef[] = Object.keys(M)
  .filter((m) => gatesUsing(m).length > 0)
  .map((m) => ({
    id: m, description: M[m].description, rewrite: M[m].rewrite,
    covers: [...new Set(gatesUsing(m).flatMap((g) => gates[g].covers))],
    appliesTo: (p: Params) => gates[String(p.gate)].muts.includes(m)
  }));
const unusedMuts = Object.keys(M).filter((m) => gatesUsing(m).length === 0);
if (unusedMuts.length) throw new Error(`lightGates: unused mutants ${unusedMuts.join(", ")}`);
for (const g of ids) for (const m of gates[g].muts) if (!M[m]) throw new Error(`lightGates: gate ${g} uses unknown mutant ${m}`);

const coverIds = [...new Set(ids.flatMap((g) => gates[g].covers))];
const coverWhere: NonNullable<FeatureModule["coverWhere"]> = {};
for (const id of coverIds) coverWhere[id] = { gate: ids.filter((g) => gates[g].covers.includes(id)) };

function build(p: Params, cell: CellBuilder): void {
  const g = gates[String(p.gate)];
  addPlate(cell, g.mat, { tangent: !!g.tangent });
  addLights(cell, g.lights);
  addGateMarker(cell);
}

export const lightGates: FeatureModule = registerFeature({
  id: "ext.lightGates",
  group: "Material_LightGates",
  summary: "Self-verifying cells of KHR_materials_clearcoat / specular / ior / sheen / anisotropy / iridescence: one plate under the asset's own directional lights, green when the extension is read as specified, a red highlight (or a missing one over a red bed) when read wrongly.",
  axes: [{ name: "gate", values: ids }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  minVersion: "2.0",
  extensionsUsed: [CC, SP, IOR, SH, AN, IR],
  covers: coverIds,
  coverWhere,
  mutants: mutants(defs) as Mutant[],
  finalize: (_p, doc) => unlitDecor(doc),
  build
});
