/**
 * The gate definitions (see gates.ts): one self-verifying probe per Object Model pointer template of the glTF material properties and the
 * KHR_materials_* / KHR_lights_punctual extensions. The probe is authored with the decoy W; the graph writes V; the probe shows GREEN only when the
 * engine rendered the write. Each group below names its staging (the module's `lighting`) and the design.
 *
 *  FURNACE (uniform white environment, radiance 1 everywhere: albedo-exact matte shading)
 *    baseColorTexture TT     white base, two-texel image: left BAD (230, 30, 30), right GOOD (0, 200, 60); the transform lands on the right texel.
 *    occlusionTexture TT     slotCommon "occlusion" probe: right texel R 255 (green), left R 0 (fully occluded: only the dark-red tint, RED).
 *    metallicRoughness TT    slotCommon "metallicRoughness" probe: a transmissive plate over a RED backdrop; right texel B 255 (a metal does not transmit: green),
 *                            left B 0 (transmits: red backdrop).
 *    metallicFactor          the same probe, metallicFactor 0 (transmits, RED) -> 1 (metal, GREEN).
 *    occlusionTexture/strength  base RED (1,0,0), emissive green 0.3, a black occlusion texel: strength 0 -> unoccluded (red + green = orange, RED class),
 *                            strength 1 -> the base's indirect light is occluded and only the (unoccluded) emissive green remains: GREEN.
 *  EMISSIVE (asset staging, no light at all)
 *    emissiveTexture TT      slotCommon "emissive" probe: right texel (0, 215, 80), left (230, 30, 30).
 *    emissiveStrength        emissive (0, 0.03, 0): strength 1 -> sRGB 49 (not green), strength 8 -> sRGB 138 (green).
 *  NORMAL (asset staging, one white directional light straight at the plate: slotCommon scenery)
 *    normalTexture TT        slotCommon "normal" probe: right texel flat (lit: green), left texel in-plane (N.L = 0: unlit, RED tint).
 *    normalTexture/scale     base RED (1,0,0) lit, emissive green 0.3, in-plane normal texel: scale 0 -> flat normal, the red diffuse shows (RED);
 *                            scale 1 -> the normal lies in the plane, N.L = 0, only the emissive green remains (GREEN).
 *  VOLUME (furnace + backdrop, transmissive sphere with the marker at its centre)
 *    transmissionFactor      white clear plate over a green backdrop: factor 0 -> opaque white; 1 -> the green backdrop shows.
 *    transmissionTexture TT  slotCommon "transmission" probe (right texel R 0: opaque green, left R 255: transmits the red backdrop).
 *    thicknessFactor / attenuationDistance / attenuationColor / thicknessTexture TT
 *                            transmissive sphere over a WHITE backdrop with attenuationColor (0.2, 1, 0.2): the decoy is thin (thickness 0), far
 *                            (distance 64) or tinted red, so the sphere stays white (or red); the target attenuates to green (0.2^2 = 0.04 on R and B).
 */
import type { MatSpec, TexSlot } from "../../../cell/materialQuad";
import { extTex } from "../../../cell/materialQuad";
import type { RGBA } from "../../../raster/image";
import { NEAREST_CLAMP } from "../../materialCommon";
import { texels } from "../../khr/common";
import { LIGHTS, TEXELS, probeSpec, type Slot } from "../../slotCommon";
import { schemaOf } from "./pairTables";
import { TT_FIELDS, TT_URI, norm, ttSig } from "./pairs";
import { sharedLight, type GateDef } from "./gates";
import type { V } from "./kit";
import type { StageApi } from "../asset";

const px = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a];
const tex = (name: string, bad: RGBA, good: RGBA): TexSlot => ({ img: { name, image: texels(bad, good) }, sampler: NEAREST_CLAMP });
const M = (p: string) => `/materials/{}/${p}`;
const SPEC = "Specification.adoc l.4022 (pointer/get), l.4096 (pointer/set)";
const note = (tmpl: string, what: string) => `${SPEC}; ${schemaOf(tmpl)} (${tmpl}, mutable). ${what}`;
const E = (n: string) => `KHR_materials_${n}`;

/** The texture transform field values of the gates: the decoy keeps the left texel, the target moves every sample point to the right texel (see GATE_UV). */
export const GATE_TT: { field: "offset" | "rotation" | "scale"; V: V; W: V }[] = [
  { field: "offset", V: [0.5, 0], W: [0, 0] },
  { field: "rotation", V: 1.5, W: 0 },
  { field: "scale", V: [6, 1], W: [1, 1] }
];
void TT_FIELDS;

interface TtSlot {
  /** Catalogue template of the textureInfo (`/materials/{}/...`). */
  tmpl: string;
  /** JSON path of the textureInfo inside the material. */
  jsonPath: string[];
  label: string;
  /** Probe material for the slot with a (bad, good) two-texel texture. */
  material(name: string, t: TexSlot): MatSpec;
  uses: string[];
  backdrop?: GateDef["backdrop"];
  sphere?: boolean;
  tangent?: boolean;
  scenery?: GateDef["scenery"];
  what: string;
}
export function ttGates(s: TtSlot, bad: RGBA, good: RGBA): GateDef[] {
  return GATE_TT.map((f) => ({
    id: `${s.tmpl}/extensions/${TT_URI}/${f.field}`, tmpl: [`${s.tmpl}/extensions/${TT_URI}/${f.field}`], label: [s.label, `TT ${f.field}`],
    spec: note(`${s.tmpl}/extensions/${TT_URI}/${f.field}`, `${s.what} The probe reads the LEFT texel (decoy) and shows GREEN only after the written ${f.field} moved the lookup to the RIGHT texel.`),
    material: (name) => s.material(name, tex(`gate_${s.label.replace(/\W+/g, "_")}`, bad, good)),
    post(m, v) { const info = s.jsonPath.reduce((o: any, key) => o[key], m); info.extensions = { [TT_URI]: { [f.field]: v } }; }, // eslint-disable-line @typescript-eslint/no-explicit-any
    path: [...s.jsonPath, "extensions", TT_URI, f.field], sig: ttSig(f.field), V: f.V, W: f.W, uses: [...s.uses, TT_URI],
    textured: true, backdrop: s.backdrop, sphere: s.sphere, tangent: s.tangent, scenery: s.scenery
  }));
}

const slotMaterial = (slot: Slot) => (name: string, t: TexSlot): MatSpec => ({ ...probeSpec(slot, t), name });
const red = (): GateDef["backdrop"] => [1, 0, 0];

/* ---------- FURNACE ---------- */
export const ttFurnace = (): GateDef[] => [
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
];
export const pbrFurnace = (): GateDef[] => [
  {
    id: M("pbrMetallicRoughness/metallicFactor"), tmpl: [M("pbrMetallicRoughness/metallicFactor")], label: ["metallicFactor", "0 -> 1 (furnace)"],
    spec: note(M("pbrMetallicRoughness/metallicFactor"), "A transmissive plate over a red backdrop: metallicFactor 0 transmits the red backdrop, 1 is a metal that does not transmit and reflects its green base (spec KHR_materials_transmission l.137-139)."),
    material: (name, v) => ({ ...probeSpec("metallicRoughness", tex("unused", px(0, 0, 0), px(0, 0, 0))), name, mrTex: undefined, metallicFactor: v as number }),
    path: ["pbrMetallicRoughness", "metallicFactor"], sig: "float", V: 1, W: 0, uses: [E("transmission")], backdrop: red()
  },
  {
    id: M("occlusionTexture/strength"), tmpl: [M("occlusionTexture/strength")], label: ["occlusion strength", "0 -> 1 (furnace)"],
    spec: note(M("occlusionTexture/strength"), "Base red (1,0,0), emissive green 0.3, a black (fully occluded) occlusion texel: strength 0 leaves the red indirect light (RED class), strength 1 occludes it and only the emissive green remains (GREEN)."),
    material: (name, v) => ({ name, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.3, 0], occlusionTex: { ...tex("gate_occ", px(0, 0, 0), px(0, 0, 0)), strength: v as number } }),
    path: ["occlusionTexture", "strength"], sig: "float", V: 1, W: 0, uses: [], textured: true
  }
];

/* ---------- EMISSIVE (asset staging, no light) ---------- */
export const ttEmissive = (): GateDef[] => [
  ...ttGates({
    tmpl: M("emissiveTexture"), jsonPath: ["emissiveTexture"], label: "emissiveTexture", uses: [], material: slotMaterial("emissive"),
    what: "slotCommon emissive probe (no light in the asset): right texel (0, 215, 80) emits green, left texel (230, 30, 30) red."
  }, TEXELS.emissive.bad, TEXELS.emissive.good)
];
export const pbrEmissive = (): GateDef[] => [
  {
    id: M("extensions/KHR_materials_emissive_strength/emissiveStrength"), tmpl: [M("extensions/KHR_materials_emissive_strength/emissiveStrength")], label: ["emissiveStrength", "1 -> 100 (furnace)"],
    spec: note(M("extensions/KHR_materials_emissive_strength/emissiveStrength"), "Furnace staging, base red 0.3 (albedo-exact), emissive (0, 0.03, 0): strength 1 adds sRGB 49 of green to the red base (RED class), strength 100 saturates the green (GREEN class, 255 against the base's 160)."),
    material: (name, v) => ({ name, baseColorFactor: [0.3, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.03, 0], extensions: { [E("emissive_strength")]: { emissiveStrength: v } } }),
    path: ["extensions", E("emissive_strength"), "emissiveStrength"], sig: "float", V: 100, W: 1, uses: [E("emissive_strength")]
  }
];

/* ---------- NORMAL (asset staging, white directional light straight at the plate) ---------- */
const normalScenery = (st: StageApi): void => {
  sharedLight(st, "rig.white", { type: "directional", intensity: Math.round(0.9 * Math.PI * 1000) / 1000 });
};
export const ttNormal = (): GateDef[] => [
  ...ttGates({
    tmpl: M("normalTexture"), jsonPath: ["normalTexture"], label: "normalTexture", uses: [LIGHTS], material: slotMaterial("normal"), tangent: true, scenery: normalScenery,
    what: "slotCommon normal probe: a white directional light straight at the plate; right texel flat normal (lit: green), left texel in-plane (N.L = 0: unlit, RED tint)."
  }, TEXELS.normal.bad, TEXELS.normal.good)
];
export const pbrNormal = (): GateDef[] => [
  {
    id: M("normalTexture/scale"), tmpl: [M("normalTexture/scale")], label: ["normalTexture/scale", "0 -> 1 (light)"],
    spec: note(M("normalTexture/scale"), "A white directional light straight at the plate, base red (1,0,0), emissive green 0.3, an in-plane normal texel: scale 0 is the flat normal (red diffuse: RED class), scale 1 puts the normal in the plane (N.L = 0): only the emissive green remains (GREEN)."),
    material: (name, v) => ({ name, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.3, 0], normalTex: { ...tex("gate_nrm", TEXELS.normal.bad, TEXELS.normal.bad), scale: v as number } }),
    path: ["normalTexture", "scale"], sig: "float", V: 1, W: 0, uses: [LIGHTS], tangent: true, textured: true, scenery: normalScenery
  }
];

/* ---------- VOLUME (furnace, backdrop, transmissive sphere / plate) ---------- */
const WHITE_BD: GateDef["backdrop"] = [1, 1, 1];
const CLEAR = { baseColorFactor: [1, 1, 1, 1] as [number, number, number, number], metallicFactor: 0, roughnessFactor: 0 };
const TR = E("transmission"), VO = E("volume");
const AT_COLOR = [0.2, 1, 0.2];
const sphereVol = (name: string, vol: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}): MatSpec => ({ name, ...CLEAR, extensions: { [TR]: { transmissionFactor: 1 }, [VO]: vol, ...extra } });
const volGate = (prop: string, label: string[], V: V, W: V, sig: GateDef["sig"], vol: (v: V) => Record<string, unknown>, what: string): GateDef => ({
  id: M(`extensions/${VO}/${prop}`), tmpl: [M(`extensions/${VO}/${prop}`)], label,
  spec: note(M(`extensions/${VO}/${prop}`), `Transmissive plate over a white backdrop under the uniform environment. ${what}`),
  material: (name, v) => sphereVol(name, vol(v)), path: ["extensions", VO, prop], sig, V, W, uses: [TR, VO], backdrop: WHITE_BD
});
export const volumeGates = (): GateDef[] => [
  {
    id: M(`extensions/${TR}/transmissionFactor`), tmpl: [M(`extensions/${TR}/transmissionFactor`)], label: ["transmissionFactor", "0 -> 1 (furnace)"],
    spec: note(M(`extensions/${TR}/transmissionFactor`), "A clear white plate over a green backdrop: factor 0 is opaque white, 1 reveals the green backdrop (ext.materialGates `transmission`)."),
    material: (name, v) => ({ name, ...CLEAR, extensions: { [TR]: { transmissionFactor: v } } }),
    path: ["extensions", TR, "transmissionFactor"], sig: "float", V: 1, W: 0, uses: [TR], backdrop: [0, 0.35, 0.06]
  },
  ...ttGates({
    tmpl: M(`extensions/${TR}/transmissionTexture`), jsonPath: ["extensions", TR, "transmissionTexture"], label: "transmissionTexture", uses: [TR], material: slotMaterial("transmission"), backdrop: red(),
    what: "slotCommon transmission probe over a red backdrop: right texel R 0 is opaque (green), left texel R 255 transmits the red backdrop."
  }, TEXELS.transmission.bad, TEXELS.transmission.good),
  volGate("thicknessFactor", ["thicknessFactor", "0 -> 0.5 (furnace)"], 0.5, 0, "float", (v) => ({ thicknessFactor: v, attenuationDistance: 0.25, attenuationColor: AT_COLOR }),
    "Thickness 0 is thin-walled (no attenuation: white), 0.5 attenuates through attenuationColor (0.2, 1, 0.2) to green."),
  volGate("attenuationDistance", ["attenuationDistance", "64 -> 0.25"], 0.25, 64, "float", (v) => ({ thicknessFactor: 0.5, attenuationDistance: v, attenuationColor: AT_COLOR }),
    "Distance 64 barely attenuates (white), 0.25 attenuates to green."),
  volGate("attenuationColor", ["attenuationColor", "red -> green"], AT_COLOR, [1, 0.2, 0.2], "float3", (v) => ({ thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: v }),
    "attenuationColor (1, 0.2, 0.2) tints the sphere red, (0.2, 1, 0.2) green."),
  ...ttGates({
    tmpl: M(`extensions/${VO}/thicknessTexture`), jsonPath: ["extensions", VO, "thicknessTexture"], label: "thicknessTexture", uses: [TR, VO], backdrop: WHITE_BD,
    material: (name, t) => sphereVol(name, { thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: AT_COLOR, thicknessTexture: extTex(t) }),
    what: "Transmissive plate over a white backdrop: right texel G 255 is thick (attenuates to green), left texel G 0 is thin (white)."
  }, px(0, 0, 0), px(0, 255, 0))
];

/* ---------- PEAK (asset staging, one GREEN directional light straight at the plate) ----------
 * The probe is a black dielectric plate with the dark-red tint (emissive 0.2): the only light it can show is the SPECULAR PEAK of the green light, which a
 * flat plate shows uniformly (every point has the same half vector, aligned with the normal). A smooth lobe (roughness 0.5, alpha 0.25) saturates it to green; a rough
 * lobe, a missing layer or a zero F0 leaves only the red tint (RED). So every property that changes the specular lobe of the plate makes it green or red:
 *   roughnessFactor   0.5 (green) / 1 (red);   clearcoatFactor 1 (coat peak, green) / 0;   clearcoatRoughnessFactor 0.5 (green) / 1;
 *   specularFactor    1 / 0;  specularColorFactor (1,1,1) / (0,0,0);   KHR_materials_ior 1.5 (F0 0.04) / 1.0 (F0 0);   textures: the same through R / G / A / RGB / flat normal.
 */
const peakScenery = (st: StageApi): void => {
  sharedLight(st, "rig.green", { type: "directional", color: [0, 1, 0], intensity: PEAK_LUX });
};
export const PEAK_LUX = 30;
const TINT_EMISSIVE: [number, number, number] = [0.28, 0, 0];
const PEAK_BASE = { baseColorFactor: [0, 0, 0, 1] as [number, number, number, number], metallicFactor: 0, emissiveFactor: TINT_EMISSIVE };
const peak = (name: string, rough: number, ext: Record<string, Record<string, unknown>> = {}): MatSpec => ({ name, ...PEAK_BASE, roughnessFactor: rough, ...(Object.keys(ext).length ? { extensions: ext } : {}) });
const peakGate = (o: { tmpl: string; label: string[]; V: V; W: V; sig: GateDef["sig"]; path: string[]; uses: string[]; what: string; material: GateDef["material"]; tangent?: boolean }): GateDef => ({
  id: o.tmpl, tmpl: [o.tmpl], label: o.label, spec: note(o.tmpl, `Black dielectric plate with a dark-red tint under a green directional light straight at it: ${o.what}`),
  material: o.material, path: o.path, sig: o.sig, V: o.V, W: o.W, uses: [...o.uses, LIGHTS], scenery: peakScenery, tangent: o.tangent
});
const CC = E("clearcoat"), SP = E("specular"), IO = E("ior");
/** Lobe roughness of the peak designs: alpha 0.25 (a lobe about 14 degrees wide: Babylon.js computes the view vector from the camera POSITION even for the orthographic harness camera, so the outer columns of the grid are seen from up to ~17 degrees), 16 times the peak of roughness 1. */
const ROUGH = 0.5;

export const pbrPeak = (): GateDef[] => [
  peakGate({ tmpl: M("pbrMetallicRoughness/roughnessFactor"), label: ["roughnessFactor", "1 -> 0.5 (peak)"], V: ROUGH, W: 1, sig: "float", path: ["pbrMetallicRoughness", "roughnessFactor"], uses: [],
    what: "roughness 1 spreads the lobe (only the red tint), 0.5 shows the green peak.", material: (name, v) => peak(name, v as number) })
];

const coatTt = (slotName: string, label: string, bad: RGBA, good: RGBA, props: Record<string, unknown>, what: string, tangent = false): GateDef[] =>
  ttGates({
    tmpl: M(`extensions/${CC}/${slotName}`), jsonPath: ["extensions", CC, slotName], label, uses: [CC, LIGHTS], tangent, scenery: peakScenery,
    material: (name, t) => peak(name, 1, { [CC]: { ...props, [slotName]: extTex(t) } }), what
  }, bad, good);
export const clearcoatGates = (): GateDef[] => [
  peakGate({ tmpl: M(`extensions/${CC}/clearcoatFactor`), label: ["clearcoatFactor", "0 -> 1 (peak)"], V: 1, W: 0, sig: "float", path: ["extensions", CC, "clearcoatFactor"], uses: [CC],
    what: "the rough base shows no peak; the smooth clear coat (roughness 0.5) adds the saturated green peak.", material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: v, clearcoatRoughnessFactor: ROUGH } }) }),
  peakGate({ tmpl: M(`extensions/${CC}/clearcoatRoughnessFactor`), label: ["coat roughness", "1 -> 0.5 (peak)"], V: ROUGH, W: 1, sig: "float", path: ["extensions", CC, "clearcoatRoughnessFactor"], uses: [CC],
    what: "a rough coat spreads its lobe (red tint only), a smooth coat shows the green peak.", material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: v } }) }),
  ...coatTt("clearcoatTexture", "clearcoatTexture", px(0, 255, 255), px(255, 255, 255), { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH }, "right texel R 255 is a full coat (green peak), left texel R 0 no coat (red tint)."),
  ...coatTt("clearcoatRoughnessTexture", "coat roughnessTex", px(255, 255, 255), px(255, 128, 255), { clearcoatFactor: 1, clearcoatRoughnessFactor: 1 }, "right texel G 128 (0.5) makes the coat smooth (green peak), left texel G 255 rough (red tint)."),
  ...coatTt("clearcoatNormalTexture", "coat normalTex", norm(25), TEXELS.normal.good, { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH }, "right texel flat normal (peak aligned: green), left texel a normal tilted by 25 degrees (the peak leaves the 7-degree lobe: red tint; an in-plane normal would give the coat a grazing Fresnel of 1).", true)
];

/**
 * clearcoatNormalTexture/scale: the light is a GREEN directional light 60 degrees off the plate normal (rotation -60 degrees about X), so a FLAT coat normal has its
 * half vector 30 degrees away from the normal (far outside the 14-degree lobe: only the red tint, RED) and a coat normal map tilted by 30 degrees towards the light
 * (norm(NORMAL_TILT)) aligns the lobe with the light: scale 0 is the flat normal (RED), scale 1 applies the tilt (the green peak: GREEN).
 */
const green60Scenery = (st: StageApi): void => {
  const half = (-60 * Math.PI) / 360;
  sharedLight(st, "rig.green60", { type: "directional", color: [0, 1, 0], intensity: PEAK_LUX }, { rotation: [Math.round(Math.sin(half) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(half) * 1e6) / 1e6] });
};
const NORMAL_TILT = 30;
export const clearcoatScaleGates = (): GateDef[] => [{
  id: M(`extensions/${CC}/clearcoatNormalTexture/scale`), tmpl: [M(`extensions/${CC}/clearcoatNormalTexture/scale`)], label: ["coat normal scale", "0 -> 1 (peak)"],
  spec: note(M(`extensions/${CC}/clearcoatNormalTexture/scale`), "Black dielectric plate with a dark-red tint under a green directional light 60 degrees off the plate normal; a smooth clear coat whose normal map is tilted by +30 degrees towards the light (green channel above 128 is +Y): scale 0 is the flat coat normal (the peak is 30 degrees away: red tint), scale 1 applies the tilt (the green peak shows)."),
  material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH, clearcoatNormalTexture: extTex({ ...tex("gate_ccn_scale", norm(NORMAL_TILT), norm(NORMAL_TILT)), scale: v as number }) } }),
  path: ["extensions", CC, "clearcoatNormalTexture", "scale"], sig: "float", V: 1, W: 0, uses: [CC, LIGHTS], tangent: true, textured: true, scenery: green60Scenery
}];

export const specularGates = (): GateDef[] => {
  const sp = (name: string, props: Record<string, unknown>) => peak(name, ROUGH, { [SP]: props });
  return [
    peakGate({ tmpl: M(`extensions/${SP}/specularFactor`), label: ["specularFactor", "0 -> 1 (peak)"], V: 1, W: 0, sig: "float", path: ["extensions", SP, "specularFactor"], uses: [SP],
      what: "specularFactor 0 removes the dielectric specular (red tint), 1 shows the green peak.", material: (name, v) => sp(name, { specularFactor: v }) }),
    peakGate({ tmpl: M(`extensions/${SP}/specularColorFactor`), label: ["specularColorFactor", "black -> white"], V: [1, 1, 1], W: [0, 0, 0], sig: "float3", path: ["extensions", SP, "specularColorFactor"], uses: [SP],
      what: "specularColorFactor (0,0,0) removes the specular F0 (red tint), (1,1,1) shows the green peak.", material: (name, v) => sp(name, { specularColorFactor: v }) }),
    ...ttGates({ tmpl: M(`extensions/${SP}/specularTexture`), jsonPath: ["extensions", SP, "specularTexture"], label: "specularTexture", uses: [SP, LIGHTS], scenery: peakScenery,
      material: (name, t) => sp(name, { specularFactor: 1, specularTexture: extTex(t) }), what: "right texel A 255 keeps the specular (green peak), left texel A 0 removes it (red tint)." }, px(0, 0, 0, 0), px(0, 0, 0, 255)),
    ...ttGates({ tmpl: M(`extensions/${SP}/specularColorTexture`), jsonPath: ["extensions", SP, "specularColorTexture"], label: "specularColorTexture", uses: [SP, LIGHTS], scenery: peakScenery,
      material: (name, t) => sp(name, { specularColorFactor: [1, 1, 1], specularColorTexture: extTex(t) }), what: "right texel white keeps the specular colour (green peak), left texel black removes it (red tint)." }, px(0, 0, 0), px(255, 255, 255))
  ];
};

export const iorGates = (): GateDef[] => [
  peakGate({ tmpl: M(`extensions/${IO}/ior`), label: ["ior", "1 -> 1.5 (peak)"], V: 1.5, W: 1, sig: "float", path: ["extensions", IO, "ior"], uses: [IO],
    what: "ior 1 has F0 0 (no specular: red tint), 1.5 has F0 0.04 (the green peak shows).", material: (name, v) => peak(name, ROUGH, { [IO]: { ior: v } }) })
];


/* ---------- SHEEN (asset staging, one white directional light at 75 degrees) ----------
 * The sheen lobe (Charlie distribution) is zero where the half vector equals the normal, so the light comes from 75 degrees (rotation -75 degrees about X: the light
 * travels down and slightly into the plate). Black dielectric plate with the dark-red tint: the sheen colour decides what shows: green sheen -> GREEN, red sheen
 * (decoy) or no sheen (zero roughness lobe) -> RED.  sheenRoughnessFactor: roughness 1 (a wide lobe: visible at 75 degrees) against 0.1 (alpha 0.01: no sheen at that angle).
 */
const SHEEN = E("sheen");
const SHEEN_LUX = 80;
const sheenScenery = (st: StageApi): void => {
  const half = (-75 * Math.PI) / 360;
  sharedLight(st, "rig.sheen", { type: "directional", intensity: SHEEN_LUX }, { rotation: [Math.round(Math.sin(half) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(half) * 1e6) / 1e6] });
};
const sheen = (name: string, props: Record<string, unknown>): MatSpec => peak(name, 1, { [SHEEN]: props });
export const sheenGates = (): GateDef[] => {
  const g = (tmpl: string, label: string[], V: V, W: V, sig: GateDef["sig"], prop: string, props: (v: V) => Record<string, unknown>, what: string): GateDef => ({
    id: M(`extensions/${SHEEN}/${prop}`), tmpl: [M(`extensions/${SHEEN}/${prop}`)], label,
    spec: note(M(`extensions/${SHEEN}/${prop}`), `Black dielectric plate with a dark-red tint under a white directional light at 75 degrees: ${what}`),
    material: (name, v) => sheen(name, props(v)), path: ["extensions", SHEEN, prop], sig, V, W, uses: [SHEEN, LIGHTS], scenery: sheenScenery
  });
    return [
    g("", ["sheenColorFactor", "red -> green"], [0, 1, 0], [1, 0, 0], "float3", "sheenColorFactor", (v) => ({ sheenColorFactor: v, sheenRoughnessFactor: 1 }), "a red sheen tints the plate red, a green sheen green."),
    g("", ["sheenRoughness", "0.1 -> 1"], 1, 0.1, "float", "sheenRoughnessFactor", (v) => ({ sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: v }), "roughness 0.1 has no sheen at this angle (red tint only), roughness 1 shows the green sheen."),
    ...ttGates({ tmpl: M(`extensions/${SHEEN}/sheenColorTexture`), jsonPath: ["extensions", SHEEN, "sheenColorTexture"], label: "sheenColorTexture", uses: [SHEEN, LIGHTS], scenery: sheenScenery,
      material: (name, t) => sheen(name, { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 1, sheenColorTexture: extTex(t) }), what: "right texel (0, 255, 0) is a green sheen, left texel (255, 0, 0) a red sheen." }, px(255, 0, 0), px(0, 255, 0)),
    ...ttGates({ tmpl: M(`extensions/${SHEEN}/sheenRoughnessTexture`), jsonPath: ["extensions", SHEEN, "sheenRoughnessTexture"], label: "sheenRoughnessTex", uses: [SHEEN, LIGHTS], scenery: sheenScenery,
      material: (name, t) => sheen(name, { sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: extTex(t) }), what: "right texel A 255 is sheen roughness 1 (green sheen), left texel A 26 (0.1) no sheen at this angle." }, px(0, 0, 0, 26), px(0, 0, 0, 255))
  ];
};

/* ---------- LIGHTS (asset staging, a light per probe, matte plate with a dark-red tint) ----------
 * A probe plate (0.3 x 0.3, base white 1, emissive tint 0.2 red) lit by its OWN light 0.22 in front of it; the pointer addresses that light. Lit by a GREEN
 * light the plate is green; unlit (intensity 0, beyond the range, outside the cone) only the tint shows (RED); lit by a RED light it is red.
 *   color       point light (1,0,0) -> (0,1,0);  intensity  point light 0 -> 0.4;  range  point light 0.125 (< 0.22, nothing reaches the plate) -> 64.
 *   spot cone   the spot sits 0.8 in front of a 0.16 plate and its axis is tilted by 0.7 rad away from the plate centre (the plate spans 0.6 to 0.8 rad off the axis):
 *               inner 0 -> 0.85 (penumbra only -> inside the inner cone); outer 0.55 (plate outside the cone) -> 1.3 (inside); smooth angular attenuation: KHR_lights_punctual README.
 */
const LIGHT_PLATE = 0.3;
const SPOT_PLATE = 0.16;
const SPOT_Z = 0.8;
const litProbe = (name: string): MatSpec => ({ name, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0.2, 0, 0] });
const SPOT_TILT = 0.7;
const spotRot: [number, number, number, number] = [Math.round(Math.sin(SPOT_TILT / 2) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(SPOT_TILT / 2) * 1e6) / 1e6];
export const lightGates = (): GateDef[] => {
  const L = (prop: string, label: string[], V: V, W: V, sig: GateDef["sig"], type: "point" | "spot", props: (v: V) => Record<string, unknown>, what: string): GateDef => ({
    id: `/extensions/KHR_lights_punctual/lights/{}/${prop}`, tmpl: [`/extensions/KHR_lights_punctual/lights/{}/${prop}`], label,
    spec: note(`/extensions/KHR_lights_punctual/lights/{}/${prop}`, `Each probe is lit by its own light; ${what}`),
    material: (name) => litProbe(name), path: prop.split("/"), sig, V, W, uses: ["KHR_lights_punctual"], size: type === "spot" ? SPOT_PLATE : LIGHT_PLATE,
    light: { type, props, ...(type === "spot" ? { rotation: spotRot, pos: [0, 0, SPOT_Z] as [number, number, number] } : {}) }
  });
  return [
    L("color", ["light color", "red -> green"], [0, 1, 0], [1, 0, 0], "float3", "point", (v) => ({ color: v, intensity: 0.4 }), "a red light makes the white plate red, a green light green."),
    L("intensity", ["light intensity", "0 -> 0.4"], 0.4, 0, "float", "point", (v) => ({ color: [0, 1, 0], intensity: v }), "intensity 0 leaves only the red tint, 0.4 lights the plate green."),
    L("range", ["light range", "0.125 -> 64"], 64, 0.125, "float", "point", (v) => ({ color: [0, 1, 0], intensity: 0.4, range: v }), "a range of 0.125 does not reach the plate (0.22 away), 64 does."),
    L("spot/innerConeAngle", ["spot innerCone", "0 -> 0.85"], 0.85, 0, "float", "spot", (v) => ({ color: [0, 1, 0], intensity: 2.6, spot: { innerConeAngle: v, outerConeAngle: 0.9 } }), "the plate (0.6 to 0.8 rad off the cone axis) is in the penumbra for inner 0 (attenuation 0.04 to 0.29) and inside the inner cone for inner 0.85 (full intensity)."),
    L("spot/outerConeAngle", ["spot outerCone", "0.55 -> 1.3"], 1.3, 0.55, "float", "spot", (v) => ({ color: [0, 1, 0], intensity: 2.6, spot: { innerConeAngle: 0.5, outerConeAngle: v } }), "the plate (0.6 to 0.8 rad off the axis) is outside the cone for outer 0.55 (unlit) and inside it for 1.3 (attenuation 0.5 to 0.84).")
  ];
};
