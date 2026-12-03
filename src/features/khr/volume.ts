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
 *   tint a same  baseColor (0.2, 0.5, 1) x attenuation vs a thin sphere of the product colour (l.172).   thin a same  thickness 0 + attenuation vs a thin sphere (l.90, l.112).
 *   meshspace a same  mesh thickness 0.8 on a node scaled 0.5 vs thickness 0.4 on an unscaled sphere, centre square (l.112, l.114).
 * Refraction displacement is engine-approximated (a screen-space offset of thickness x refracted direction); the test only demands that IOR changes
 * the picture. Status: attenuation / thickness are exact pairs (weak by oracle kind only); refraction is mustDiffer.
 */
import { registerFeature } from "../registry";
import { addBackdrop, cover, dropExtension, dropProperty, ignoreTexCoord, khrModule, mapTexture, r6, setProperty, slot, Y0, type Design, type Mat } from "./common";
import { BD } from "./transmission";
import type { GltfJson } from "../types";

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
const B = [0.2, 0.5, 1]; // a base colour that tints the boundary crossing (l.172)
const MS = { thicknessFactor: 0.4, attenuationDistance: 0.2, attenuationColor: [1, 0.7, 1] }; // mid-range absorber: G 0.49 at thickness 0.4, 0.24 at 0.8
const ATT = { thicknessFactor: 0.4, attenuationDistance: 0.2, attenuationColor: [0.3, 1, 0.5] }; // a strong absorber: c^2 = (0.09, 1, 0.25), c^4 = (0.008, 1, 0.06)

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
    // l.172: the base colour tints at the boundary, the absorption accrues with the path length: both multiply
    tint: { variants: ["a"], design: () => pair("same", thin(ATT.attenuationColor.map((c, i) => c * c * B[i])), thin(B, { [EXT]: ATT })) },
    // l.90, l.112: thicknessFactor 0 (the default) is thin-walled: attenuation does nothing
    thin: { variants: ["a"], design: () => pair("same", thin(), vol({ thicknessFactor: 0, attenuationDistance: 0.2, attenuationColor: C })) },
    // l.112, l.114: thickness is in mesh space, scaled by the node: mesh thickness 0.8 on a node of scale 0.5 is 0.4 in the world
    meshspace: { variants: ["a"], design: () => ({ ...pair("same", vol(MS), vol({ ...MS, thicknessFactor: 0.8 }), false, "centre"), testScale: 0.5 }) },
    distance: { variants: ["a"], design: () => pair("same", thin(), vol({ thicknessFactor: 0.4, attenuationColor: [0.2, 0.2, 0.2] })) },
    refraction: {
      variants: ["a"],
      design: () => pair("differ", vol({ thicknessFactor: 0.4 }, { [IOR]: { ior: 1 } }), vol({ thicknessFactor: 0.4 }, { [IOR]: { ior: 1.5 } }), true, "refractLeft")
    }
  },
  covers: [
    ...cover(EXT, "thicknessFactor", "thicknessTexture", "attenuationDistance", "attenuationColor"),
    `${EXT}/behaviour.attenuation-beer-lambert`, `${EXT}/behaviour.attenuation-defaults`, `${EXT}/behaviour.thickness-factor-times-texture-g`,
    `${EXT}/behaviour.nonzero-thickness-volume-boundary`, `${EXT}/behaviour.refraction-uses-ior`, `${EXT}/behaviour.needs-transmission-to-take-effect`,
    `${EXT}/behaviour.base-color-vs-absorption`, `${EXT}/behaviour.zero-thickness-thin-walled`, `${EXT}/behaviour.thickness-in-mesh-space`,
    "KHR_materials_ior/behaviour.affects-transmission-and-refraction"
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
    [`${EXT}/behaviour.needs-transmission-to-take-effect`]: { property: ["attenuation"] },
    [`${EXT}/behaviour.base-color-vs-absorption`]: { property: ["tint"] },
    [`${EXT}/behaviour.zero-thickness-thin-walled`]: { property: ["thin"] },
    [`${EXT}/behaviour.thickness-in-mesh-space`]: { property: ["meshspace"] },
    "KHR_materials_ior/behaviour.affects-transmission-and-refraction": { property: ["refraction"] }
  },
  coverNotes: {
    "KHR_materials_ior/behaviour.affects-transmission-and-refraction": "mustDiffer: ior 1 vs 1.5 changes where a refracting volume samples the backdrop (the refraction half; the Fresnel half is in Material_Transmission)"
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
    { id: "ignores-baseColor-in-volume", description: "baseColor does not tint a volume boundary (absorption only)", covers: [`${EXT}/behaviour.base-color-vs-absorption`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1]; }, appliesTo: (p) => p.property === "tint" },
    { id: "zero-thickness-as-thick", description: "thicknessFactor 0 is treated as a thick volume (the attenuation applies)", covers: [`${EXT}/behaviour.zero-thickness-thin-walled`], rewrite: setProperty(EXT, "thicknessFactor", 0.4, "test"), appliesTo: (p) => p.property === "thin" },
    { id: "thickness-ignores-node-scale", description: "the thickness is not scaled by the node transform (world thickness 0.8 instead of 0.4)", covers: [`${EXT}/behaviour.thickness-in-mesh-space`], rewrite: setProperty(EXT, "thicknessFactor", 1.6, "test"), appliesTo: (p) => p.property === "meshspace" },
    { id: "ignores-ior-refraction", description: "KHR_materials_ior ignored (refraction always uses 1.5)", covers: [`${EXT}/behaviour.refraction-uses-ior`], rewrite: (j) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[IOR]; }, appliesTo: (p) => p.property === "refraction" }
  ]
}));
