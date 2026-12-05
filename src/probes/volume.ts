/**
 * Transmission / volume probes (see types.ts).
 *
 *  VOLUME (furnace + backdrop, transmissive sphere with the marker at its centre)
 *    transmissionFactor      white clear plate over a green backdrop: factor 0 -> opaque white; 1 -> the green backdrop shows.
 *    transmissionTexture TT  slotCommon "transmission" probe (right texel R 0: opaque green, left R 255: transmits the red backdrop).
 *    thicknessFactor / attenuationDistance / attenuationColor / thicknessTexture TT
 *                            transmissive sphere over a RED-ORANGE backdrop (1, 0.3, 0) with attenuationColor (0.2, 1, 0.2): the decoy is thin (thickness 0), far
 *                            (distance 64) or tinted red, so the sphere shows the backdrop's red; the target attenuates to green (0.2^2 = 0.04 on R and B).
 */
import type { MatSpec } from "../cell/materialQuad";
import { extTex } from "../cell/materialQuad";
import { TEXELS } from "../features/slotCommon";
import { E, M, note, px, red, slotMaterial, staged, ttGates, type Def } from "./kit";
import type { Probe, V } from "./types";

/* ---------- VOLUME (furnace, backdrop, transmissive sphere / plate) ---------- */
/**
 * The volume designs' backdrop is RED-ORANGE (1, 0.3, 0): the decoy (thin-walled, far attenuation distance, red attenuationColor) leaves it unattenuated, so the sphere shows the backdrop's
 * own colour, RED. (A WHITE backdrop made every decoy a white sphere, mean 251: not red, so the mutants of these cells were never caught.) The target attenuates the red channel away
 * through attenuationColor (0.2, 1, 0.2)^2 and keeps the green one: GREEN.
 */
const WHITE_BD: Probe["backdrop"] = [1, 0.3, 0];
const CLEAR = { baseColorFactor: [1, 1, 1, 1] as [number, number, number, number], metallicFactor: 0, roughnessFactor: 0 };
/** The transmissionFactor plate: the base tints the transmitted light (spec KHR_materials_transmission), so an orange-red base over a green backdrop is red when opaque and dark green when it transmits. */
const TR_BASE = { baseColorFactor: [1, 0.3, 0, 1] as [number, number, number, number], metallicFactor: 0, roughnessFactor: 0 };
const TR = E("transmission"), VO = E("volume");
const AT_COLOR = [0.2, 1, 0.2];
const sphereVol = (name: string, vol: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}): MatSpec => ({ name, ...CLEAR, extensions: { [E("specular")]: { specularFactor: 0 }, [TR]: { transmissionFactor: 1 }, [VO]: vol, ...extra } });
const volGate = (prop: string, label: string[], V: V, W: V, sig: Probe["sig"], vol: (v: V) => Record<string, unknown>, what: string): Def => ({
  id: M(`extensions/${VO}/${prop}`), tmpl: M(`extensions/${VO}/${prop}`), label,
  spec: note(M(`extensions/${VO}/${prop}`), `Transmissive plate over a red-orange backdrop under the uniform environment. ${what}`),
  material: (name, v) => sphereVol(name, vol(v)), path: ["extensions", VO, prop], sig, V, W, uses: [TR, VO, E("specular")], backdrop: WHITE_BD
});
export const volumeGates = (): Probe[] => staged("furnace", [
  {
    id: M(`extensions/${TR}/transmissionFactor`), tmpl: M(`extensions/${TR}/transmissionFactor`), label: ["transmissionFactor", "0 -> 1 (furnace)"],
    spec: note(M(`extensions/${TR}/transmissionFactor`), "A clear orange-red plate (base (1, 0.3, 0), specular off) over a green backdrop: factor 0 is the opaque orange-red plate (RED), 1 transmits the backdrop through the base tint, (0, 0.3, 0) (GREEN)."),
    material: (name, v) => ({ name, ...TR_BASE, extensions: { [E("specular")]: { specularFactor: 0 }, [TR]: { transmissionFactor: v } } }),
    path: ["extensions", TR, "transmissionFactor"], sig: "float", V: 1, W: 0, uses: [TR, E("specular")], backdrop: [0, 1, 0]
  },
  ...ttGates({
    tmpl: M(`extensions/${TR}/transmissionTexture`), jsonPath: ["extensions", TR, "transmissionTexture"], label: "transmissionTexture", uses: [TR], material: slotMaterial("transmission"), backdrop: red(),
    what: "slotCommon transmission probe over a red backdrop: right texel R 0 is opaque (green), left texel R 255 transmits the red backdrop."
  }, TEXELS.transmission.bad, TEXELS.transmission.good),
  volGate("thicknessFactor", ["thicknessFactor", "0 -> 0.5 (furnace)"], 0.5, 0, "float", (v) => ({ thicknessFactor: v, attenuationDistance: 0.25, attenuationColor: AT_COLOR }),
    "Thickness 0 is thin-walled (no attenuation: the red-orange backdrop), 0.5 attenuates through attenuationColor (0.2, 1, 0.2) to green."),
  volGate("attenuationDistance", ["attenuationDistance", "64 -> 0.25"], 0.25, 64, "float", (v) => ({ thicknessFactor: 0.5, attenuationDistance: v, attenuationColor: AT_COLOR }),
    "Distance 64 barely attenuates (the red-orange backdrop), 0.25 attenuates to green."),
  volGate("attenuationColor", ["attenuationColor", "red -> green"], AT_COLOR, [1, 0.2, 0.2], "float3", (v) => ({ thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: v }),
    "attenuationColor (1, 0.2, 0.2) tints the sphere red, (0.2, 1, 0.2) green."),
  ...ttGates({
    tmpl: M(`extensions/${VO}/thicknessTexture`), jsonPath: ["extensions", VO, "thicknessTexture"], label: "thicknessTexture", uses: [TR, VO, E("specular")], backdrop: WHITE_BD,
    material: (name, t) => sphereVol(name, { thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: AT_COLOR, thicknessTexture: extTex(t) }),
    what: "Transmissive plate over a white backdrop: right texel G 255 is thick (attenuates to green), left texel G 0 is thin (the red-orange backdrop)."
  }, px(0, 0, 0), px(0, 255, 0))
]);


/* ---------- DIFFUSE TRANSMISSION texture transforms (furnace, no backdrop) ----------
 * A rough RED base with diffuseTransmissionFactor 1 and a GREEN diffuseTransmissionColorFactor: in the uniform environment the plate is green when the diffuse
 * transmission is fully on and red when it is off (furnaceGates `dt-on` / `dt-tex-a`). The texture decides: alpha (the factor's multiplier) 0 -> 1 for the
 * intensity texture, a red -> green texel of the colour texture (colour factor white) for the colour texture.
 */
const DT = E("diffuse_transmission");
const dtMat = (name: string, props: Record<string, unknown>): MatSpec => ({ name, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, extensions: { [DT]: props } });
export const diffuseTransmissionGates = (): Probe[] => staged("furnace", [
  ...ttGates({
    tmpl: M(`extensions/${DT}/diffuseTransmissionTexture`), jsonPath: ["extensions", DT, "diffuseTransmissionTexture"], label: "diffuseTransmissionTex", uses: [DT],
    material: (name, t) => dtMat(name, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0, 1, 0], diffuseTransmissionTexture: extTex(t) }),
    what: "Rough red base, diffuseTransmissionFactor 1, green transmission colour: the right texel A 255 is full diffuse transmission (green plate), the left texel A 0 none (red base)."
  }, px(0, 0, 0, 0), px(0, 0, 0, 255)),
  ...ttGates({
    tmpl: M(`extensions/${DT}/diffuseTransmissionColorTexture`), jsonPath: ["extensions", DT, "diffuseTransmissionColorTexture"], label: "dtColorTexture", uses: [DT],
    material: (name, t) => dtMat(name, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 1, 1], diffuseTransmissionColorTexture: extTex(t) }),
    what: "Rough red base, diffuseTransmissionFactor 1, white colour factor: the transmitted colour is the texel, the right texel (0, 255, 0) a green plate, the left texel (255, 0, 0) a red one."
  }, px(255, 0, 0), px(0, 255, 0))
]);
