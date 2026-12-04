/** Specular-peak probes (asset staging, directional light straight at a black dielectric plate): roughness, clearcoat, specular, ior (see types.ts). */
import type { MatSpec } from "../cell/materialQuad";
import { extTex } from "../cell/materialQuad";
import type { RGBA } from "../raster/image";
import { LIGHTS, TEXELS } from "../features/slotCommon";
import { E, M, norm, note, px, sharedLight, staged, tex, ttGates, type Def } from "./kit";
import type { Probe, ProbeStage, V } from "./types";

/* ---------- PEAK (asset staging, one GREEN directional light straight at the plate) ----------
 * The probe is a black dielectric plate with the dark-red tint (emissive 0.2): the only light it can show is the SPECULAR PEAK of the green light, which a
 * flat plate shows uniformly (every point has the same half vector, aligned with the normal). A smooth lobe (roughness 0.5, alpha 0.25) saturates it to green; a rough
 * lobe, a missing layer or a zero F0 leaves only the red tint (RED). So every property that changes the specular lobe of the plate makes it green or red:
 *   roughnessFactor   0.5 (green) / 1 (red);   clearcoatFactor 1 (coat peak, green) / 0;   clearcoatRoughnessFactor 0.5 (green) / 1;
 *   specularFactor    1 / 0;  specularColorFactor (1,1,1) / (0,0,0);   KHR_materials_ior 1.5 (F0 0.04) / 1.0 (F0 0);   textures: the same through R / G / A / RGB / flat normal.
 */
const peakScenery = (st: ProbeStage): void => {
  sharedLight(st, "rig.green", { type: "directional", color: [0, 1, 0], intensity: PEAK_LUX });
};
export const PEAK_LUX = 30;
const TINT_EMISSIVE: [number, number, number] = [0.28, 0, 0];
const PEAK_BASE = { baseColorFactor: [0, 0, 0, 1] as [number, number, number, number], metallicFactor: 0, emissiveFactor: TINT_EMISSIVE };
export const peak = (name: string, rough: number, ext: Record<string, Record<string, unknown>> = {}): MatSpec => ({ name, ...PEAK_BASE, roughnessFactor: rough, ...(Object.keys(ext).length ? { extensions: ext } : {}) });
const peakGate = (o: { tmpl: string; label: string[]; V: V; W: V; sig: Probe["sig"]; path: string[]; uses: string[]; what: string; material: Probe["material"]; tangent?: boolean }): Def => ({
  id: o.tmpl, tmpl: o.tmpl, label: o.label, spec: note(o.tmpl, `Black dielectric plate with a dark-red tint under a green directional light straight at it: ${o.what}`),
  material: o.material, path: o.path, sig: o.sig, V: o.V, W: o.W, uses: [...o.uses, LIGHTS], scenery: peakScenery, tangent: o.tangent
});
const CC = E("clearcoat"), SP = E("specular"), IO = E("ior");
/** Lobe roughness of the peak designs: alpha 0.25 (a lobe about 14 degrees wide: Babylon.js computes the view vector from the camera POSITION even for the orthographic harness camera, so the outer columns of the grid are seen from up to ~17 degrees), 16 times the peak of roughness 1. */
const ROUGH = 0.5;

export const pbrPeak = (): Probe[] => staged("asset", [
  peakGate({ tmpl: M("pbrMetallicRoughness/roughnessFactor"), label: ["roughnessFactor", "1 -> 0.5 (peak)"], V: ROUGH, W: 1, sig: "float", path: ["pbrMetallicRoughness", "roughnessFactor"], uses: [],
    what: "roughness 1 spreads the lobe (only the red tint), 0.5 shows the green peak.", material: (name, v) => peak(name, v as number) })
]);

const coatTt = (slotName: string, label: string, bad: RGBA, good: RGBA, props: Record<string, unknown>, what: string, tangent = false): Def[] =>
  ttGates({
    tmpl: M(`extensions/${CC}/${slotName}`), jsonPath: ["extensions", CC, slotName], label, uses: [CC, LIGHTS], tangent, scenery: peakScenery,
    material: (name, t) => peak(name, 1, { [CC]: { ...props, [slotName]: extTex(t) } }), what
  }, bad, good);
export const clearcoatGates = (): Probe[] => staged("asset", [
  peakGate({ tmpl: M(`extensions/${CC}/clearcoatFactor`), label: ["clearcoatFactor", "0 -> 1 (peak)"], V: 1, W: 0, sig: "float", path: ["extensions", CC, "clearcoatFactor"], uses: [CC],
    what: "the rough base shows no peak; the smooth clear coat (roughness 0.5) adds the saturated green peak.", material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: v, clearcoatRoughnessFactor: ROUGH } }) }),
  peakGate({ tmpl: M(`extensions/${CC}/clearcoatRoughnessFactor`), label: ["coat roughness", "1 -> 0.5 (peak)"], V: ROUGH, W: 1, sig: "float", path: ["extensions", CC, "clearcoatRoughnessFactor"], uses: [CC],
    what: "a rough coat spreads its lobe (red tint only), a smooth coat shows the green peak.", material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: v } }) }),
  ...coatTt("clearcoatTexture", "clearcoatTexture", px(0, 255, 255), px(255, 255, 255), { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH }, "right texel R 255 is a full coat (green peak), left texel R 0 no coat (red tint)."),
  ...coatTt("clearcoatRoughnessTexture", "coat roughnessTex", px(255, 255, 255), px(255, 128, 255), { clearcoatFactor: 1, clearcoatRoughnessFactor: 1 }, "right texel G 128 (0.5) makes the coat smooth (green peak), left texel G 255 rough (red tint)."),
  ...coatTt("clearcoatNormalTexture", "coat normalTex", norm(25), TEXELS.normal.good, { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH }, "right texel flat normal (peak aligned: green), left texel a normal tilted by 25 degrees (the peak leaves the 7-degree lobe: red tint; an in-plane normal would give the coat a grazing Fresnel of 1).", true)
]);

/**
 * clearcoatNormalTexture/scale: the light is a GREEN directional light 60 degrees off the plate normal (rotation -60 degrees about X), so a FLAT coat normal has its
 * half vector 30 degrees away from the normal (far outside the 14-degree lobe: only the red tint, RED) and a coat normal map tilted by 30 degrees towards the light
 * (norm(NORMAL_TILT)) aligns the lobe with the light: scale 0 is the flat normal (RED), scale 1 applies the tilt (the green peak: GREEN).
 */
const green60Scenery = (st: ProbeStage): void => {
  const half = (-60 * Math.PI) / 360;
  sharedLight(st, "rig.green60", { type: "directional", color: [0, 1, 0], intensity: PEAK_LUX }, { rotation: [Math.round(Math.sin(half) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(half) * 1e6) / 1e6] });
};
const NORMAL_TILT = 30;
export const clearcoatScaleGates = (): Probe[] => staged("asset", [{
  id: M(`extensions/${CC}/clearcoatNormalTexture/scale`), tmpl: M(`extensions/${CC}/clearcoatNormalTexture/scale`), label: ["coat normal scale", "0 -> 1 (peak)"],
  spec: note(M(`extensions/${CC}/clearcoatNormalTexture/scale`), "Black dielectric plate with a dark-red tint under a green directional light 60 degrees off the plate normal; a smooth clear coat whose normal map is tilted by +30 degrees towards the light (green channel above 128 is +Y): scale 0 is the flat coat normal (the peak is 30 degrees away: red tint), scale 1 applies the tilt (the green peak shows)."),
  material: (name, v) => peak(name, 1, { [CC]: { clearcoatFactor: 1, clearcoatRoughnessFactor: ROUGH, clearcoatNormalTexture: extTex({ ...tex("gate_ccn_scale", norm(NORMAL_TILT), norm(NORMAL_TILT)), scale: v as number }) } }),
  path: ["extensions", CC, "clearcoatNormalTexture", "scale"], sig: "float", V: 1, W: 0, uses: [CC, LIGHTS], tangent: true, textured: true, scenery: green60Scenery
}]);

export const specularGates = (): Probe[] => {
  const sp = (name: string, props: Record<string, unknown>) => peak(name, ROUGH, { [SP]: props });
  return staged("asset", [
    peakGate({ tmpl: M(`extensions/${SP}/specularFactor`), label: ["specularFactor", "0 -> 1 (peak)"], V: 1, W: 0, sig: "float", path: ["extensions", SP, "specularFactor"], uses: [SP],
      what: "specularFactor 0 removes the dielectric specular (red tint), 1 shows the green peak.", material: (name, v) => sp(name, { specularFactor: v }) }),
    peakGate({ tmpl: M(`extensions/${SP}/specularColorFactor`), label: ["specularColorFactor", "black -> white"], V: [1, 1, 1], W: [0, 0, 0], sig: "float3", path: ["extensions", SP, "specularColorFactor"], uses: [SP],
      what: "specularColorFactor (0,0,0) removes the specular F0 (red tint), (1,1,1) shows the green peak.", material: (name, v) => sp(name, { specularColorFactor: v }) }),
    ...ttGates({ tmpl: M(`extensions/${SP}/specularTexture`), jsonPath: ["extensions", SP, "specularTexture"], label: "specularTexture", uses: [SP, LIGHTS], scenery: peakScenery,
      material: (name, t) => sp(name, { specularFactor: 1, specularTexture: extTex(t) }), what: "right texel A 255 keeps the specular (green peak), left texel A 0 removes it (red tint)." }, px(0, 0, 0, 0), px(0, 0, 0, 255)),
    ...ttGates({ tmpl: M(`extensions/${SP}/specularColorTexture`), jsonPath: ["extensions", SP, "specularColorTexture"], label: "specularColorTexture", uses: [SP, LIGHTS], scenery: peakScenery,
      material: (name, t) => sp(name, { specularColorFactor: [1, 1, 1], specularColorTexture: extTex(t) }), what: "right texel white keeps the specular colour (green peak), left texel black removes it (red tint)." }, px(0, 0, 0), px(255, 255, 255))
  ]);
};

export const iorGates = (): Probe[] => staged("asset", [
  peakGate({ tmpl: M(`extensions/${IO}/ior`), label: ["ior", "1 -> 1.5 (peak)"], V: 1.5, W: 1, sig: "float", path: ["extensions", IO, "ior"], uses: [IO],
    what: "ior 1 has F0 0 (no specular: red tint), 1.5 has F0 0.04 (the green peak shows).", material: (name, v) => peak(name, ROUGH, { [IO]: { ior: v } }) })
]);


