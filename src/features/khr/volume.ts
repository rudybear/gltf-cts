/**
 * KHR_materials_volume (ratified). Spec: /KHR_materials_volume/README.md (line numbers are that file's).
 *
 * Group Material_Volume, "furnace" staging (a uniform white environment). A volume needs a CLOSED mesh and a transmission extension (l.41, l.71, l.90): every swatch is a
 * sphere of diameter 0.4 (flat NORMAL / TANGENT / UVs) with KHR_materials_transmission 1, white base, roughness 0, in front of an opaque
 * backdrop. The reference is the same sphere WITHOUT a volume (thin-walled: transmission tinted by baseColor, l.112), so the expected tint of the
 * volume is analytic: Beer-Lambert T = c^(thickness / distance) (l.166). The whole disc is compared.
 *
 *   attenuation a  same    thickness 0.4, attenuationDistance 0.2, attenuationColor (0.6, 1, 0.7): tint c^2 = (0.36, 1, 0.49) vs a thin sphere with
 *                          that baseColor.
 *   thickness   a  same    thicknessFactor 1.6 x thicknessTexture.G 0.25 (= 0.4; R / B decoys 1; l.113) vs the same sphere with thicknessFactor 0.4.
 *               b  same    thicknessTexture through TEXCOORD_1 (the decoy texel on TEXCOORD_0 has G = 0: no attenuation).
 *   distance    a  same    no attenuationDistance (default +infinity, l.114): attenuationColor (0.2, 0.2, 0.2) must not tint, vs a thin sphere.
 *   refraction  a  differ  ior 1.0 vs ior 1.5 (l.129, ior l.131) with thickness 0.4 and a backdrop split into a green and a blue-grey half: a ray
 *                          that is bent by the surface samples the other half. The small marker square sits on the left part of the sphere.
 * Refraction displacement is engine-approximated (a screen-space offset of thickness x refracted direction); the test only demands that IOR changes
 * the picture. Status: attenuation / thickness are exact pairs (weak by oracle kind only); refraction is mustDiffer.
 */
import { registerFeature } from "../registry";
import { addBackdrop, cover, dropExtension, dropProperty, ignoreTexCoord, khrModule, mapTexture, r6, setProperty, slot, Y0, type Design, type Mat } from "./common";
import { BD } from "./transmission";

const TR = "KHR_materials_transmission";
const EXT = "KHR_materials_volume";
const IOR = "KHR_materials_ior";
const GREY: [number, number, number] = [0.3, 0.4, 0.65];
const backdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => addBackdrop(cell, "backdrop", [x, Y0], [0.46, 0.46], BD);
const splitBackdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => {
  addBackdrop(cell, "backdrop_left", [x - 0.145, Y0], [0.17, 0.46], BD); // x-0.23 .. x-0.06
  addBackdrop(cell, "backdrop_right", [x + 0.085, Y0], [0.29, 0.46], GREY); // x-0.06 .. x+0.23
};
const WHITE: Mat["base"] = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 };
const thin = (rgb: readonly number[] = [1, 1, 1], extra: Record<string, Record<string, unknown>> = {}): Mat => ({ base: { ...WHITE, baseColorFactor: [r6(rgb[0]), r6(rgb[1]), r6(rgb[2]), 1] }, ext: { [TR]: { transmissionFactor: 1 }, ...extra } });
const vol = (v: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}): Mat => thin([1, 1, 1], { [EXT]: v, ...extra });
const pair = (kind: Design["kind"], ref: Mat, test: Mat, split = false, region: Design["region"] = "whole"): Design => ({ kind, shape: "sphere", region, ref, test, backdrop: split ? splitBackdrop : backdrop });
const C = [0.6, 1, 0.7];
const TINT = C.map((c) => c * c); // c^(0.4 / 0.2)

export const volume = registerFeature(khrModule({
  id: "khr.volume",
  group: "Material_Volume",
  summary: "KHR_materials_volume on a transmissive sphere: Beer-Lambert attenuation against an analytic tint, the thickness texture, the default infinite attenuation distance, and IOR-dependent refraction.",
  lighting: "furnace",
  extensions: [TR, EXT, IOR],
  props: {
    attenuation: { variants: ["a"], design: () => pair("same", thin(TINT), vol({ thicknessFactor: 0.4, attenuationDistance: 0.2, attenuationColor: C })) },
    thickness: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", vol({ thicknessFactor: 0.4, attenuationDistance: 0.2, attenuationColor: C }),
            vol({ thicknessFactor: 1.6, thicknessTexture: slot("vol_thick", [255, 64, 255, 255], [255, 64, 255, 255]), attenuationDistance: 0.2, attenuationColor: C }))
        : pair("same", vol({ thicknessFactor: 0.4, attenuationDistance: 0.2, attenuationColor: C }),
            vol({ thicknessFactor: 1, thicknessTexture: slot("vol_thick_uv1", [0, 0, 0, 255], [0, 102, 0, 255], 1), attenuationDistance: 0.2, attenuationColor: C }))
    },
    distance: { variants: ["a"], design: () => pair("same", thin(), vol({ thicknessFactor: 0.4, attenuationColor: [0.2, 0.2, 0.2] })) },
    refraction: {
      variants: ["a"],
      design: () => pair("differ", vol({ thicknessFactor: 0.4 }, { [IOR]: { ior: 1 } }), vol({ thicknessFactor: 0.4 }, { [IOR]: { ior: 1.5 } }), true, "refractLeft")
    }
  },
  covers: [
    ...cover(EXT, "thicknessFactor", "thicknessTexture", "attenuationDistance", "attenuationColor"),
    `${EXT}/behaviour.attenuation-beer-lambert`, `${EXT}/behaviour.attenuation-defaults`, `${EXT}/behaviour.thickness-factor-times-texture-g`,
    `${EXT}/behaviour.nonzero-thickness-volume-boundary`, `${EXT}/behaviour.refraction-uses-ior`, `${EXT}/behaviour.needs-transmission-to-take-effect`
  ],
  coverWhere: {
    [`${EXT}/thicknessFactor`]: { property: ["attenuation", "thickness", "distance"] },
    [`${EXT}/thicknessTexture`]: { property: ["thickness"] },
    [`${EXT}/attenuationDistance`]: { property: ["attenuation", "thickness", "distance"] },
    [`${EXT}/attenuationColor`]: { property: ["attenuation", "thickness", "distance"] },
    [`${EXT}/behaviour.attenuation-beer-lambert`]: { property: ["attenuation"] },
    [`${EXT}/behaviour.attenuation-defaults`]: { property: ["distance"] },
    [`${EXT}/behaviour.thickness-factor-times-texture-g`]: { property: ["thickness"] },
    [`${EXT}/behaviour.nonzero-thickness-volume-boundary`]: { property: ["attenuation", "refraction"] },
    [`${EXT}/behaviour.refraction-uses-ior`]: { property: ["refraction"] },
    [`${EXT}/behaviour.needs-transmission-to-take-effect`]: { property: ["attenuation"] }
  },
  mutants: [
    { id: "ignores-volume", description: "KHR_materials_volume ignored (thin-walled)", covers: [`${EXT}/thicknessFactor`, `${EXT}/behaviour.attenuation-beer-lambert`, `${EXT}/behaviour.nonzero-thickness-volume-boundary`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "attenuation" },
    { id: "ignores-thickness", description: "thicknessFactor ignored (thin-walled, no attenuation)", covers: [`${EXT}/thicknessFactor`], rewrite: dropProperty(EXT, "thicknessFactor"), appliesTo: (p) => p.property === "attenuation" },
    { id: "ignores-attenuationColor", description: "attenuationColor ignored (white)", covers: [`${EXT}/attenuationColor`], rewrite: dropProperty(EXT, "attenuationColor"), appliesTo: (p) => p.property === "attenuation" },
    { id: "attenuationDistance-as-one", description: "attenuationDistance ignored (treated as 1)", covers: [`${EXT}/attenuationDistance`, `${EXT}/behaviour.attenuation-beer-lambert`], rewrite: setProperty(EXT, "attenuationDistance", 1), appliesTo: (p) => p.property === "attenuation" },
    { id: "default-distance-finite", description: "missing attenuationDistance treated as finite (0.2)", covers: [`${EXT}/attenuationDistance`, `${EXT}/behaviour.attenuation-defaults`], rewrite: setProperty(EXT, "attenuationDistance", 0.2, "test"), appliesTo: (p) => p.property === "distance" },
    { id: "ignores-thicknessTexture", description: "thicknessTexture ignored", covers: [`${EXT}/thicknessTexture`, `${EXT}/behaviour.thickness-factor-times-texture-g`], rewrite: dropProperty(EXT, "thicknessTexture"), appliesTo: (p) => p.property === "thickness" && p.variant === "a" },
    { id: "thickness-reads-R", description: "thicknessTexture read from the R channel instead of G", covers: [`${EXT}/thicknessTexture`, `${EXT}/behaviour.thickness-factor-times-texture-g`], rewrite: mapTexture(EXT, "thicknessTexture", (t) => [t[0], t[0], t[0], t[3]]), appliesTo: (p) => p.property === "thickness" && p.variant === "a" },
    { id: "ignores-texCoord-thickness", description: "thicknessTexture.texCoord ignored", covers: [`${EXT}/thicknessTexture`], rewrite: ignoreTexCoord(EXT, "thicknessTexture"), appliesTo: (p) => p.property === "thickness" && p.variant === "b" },
    { id: "ignores-ior-refraction", description: "KHR_materials_ior ignored (refraction always uses 1.5)", covers: [`${EXT}/behaviour.refraction-uses-ior`], rewrite: (j) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[IOR]; }, appliesTo: (p) => p.property === "refraction" }
  ]
}));
