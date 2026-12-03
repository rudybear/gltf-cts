/**
 * KHR_materials_transmission (ratified). Spec: /KHR_materials_transmission/README.md (line numbers are that file's).
 *
 * Group Material_Transmission, "furnace" staging (a uniform white environment) (no sun, no environment specular to speak of). Transmission needs something BEHIND
 * the surface (l.233-239: a compliant renderer shows at least the opaque objects through it), so every swatch is a roughness-0 plate in front of
 * an opaque green backdrop plate. Transmitted light is tinted by baseColor (l.116), a fraction `transmission` of the non-reflected light (l.100):
 * under ambient light the plate must look like  t x backdrop x baseColor + (1 - t) x baseColor-lit-diffuse  , which an OPAQUE reference plate with
 * the mixed albedo reproduces exactly (no BRDF needed). The reference (left) is that opaque plate; a viewer that ignores transmission shows the
 * test plate as an opaque white plate instead (not red: baseColor tints transmission, so a white base is the only one that shows the backdrop
 * undimmed, and a red fallback is impossible to build without changing the correct render; the failure is "not the backdrop colour").
 *
 *   factor  a  same  transmissionFactor 0.5 vs the mixed albedo (l.96, l.100).        b  factor 1 vs the plain backdrop colour.
 *   texture a  same  factor 1 x transmissionTexture.R 0.5 (l.97, l.108; G, B decoys) vs the mixed albedo.
 *   texCoord a same  transmissionTexture through TEXCOORD_1 (the decoy texel on TEXCOORD_0 has R = 0 and would stay opaque).
 *   tint    a  same  baseColor (0.4, 1, 0.6) with factor 1 vs the backdrop multiplied by that colour (l.116).
 *   metal   a  same  metallicFactor 1 with factor 1 vs the same metal without the extension (l.137-139: metals block transmission).
 *   zero    a  same  the extension present with no properties (default 0, l.96) vs no extension: opaque.
 *   alpha   a  same    a tinted transmissive plate with MASK alpha 0 vs a white transmissive plate (l.130-131).   ior  a  differ  ior 1 vs ior 100 (l.173).
 *   rough   a  differ  roughness 0 vs 1 over a narrow stripe (l.123). The specular reflection staying put under transmission (l.153-175) is in ext.materialCombos.
 * Status: self-checking by construction (an opaque look-alike), but comparePair, hence "weak" in the matrix. Roughness blur (l.123) and the
 * microfacet BTDF (l.141-231) are not covered.
 */
import { registerFeature } from "../registry";
import { addBackdrop, cover, dropExtension, dropProperty, ignoreTexCoord, khrModule, mapTexture, r6, setProperty, slot, Y0, type Design, type Mat } from "./common";
import type { GltfJson } from "../types";

const EXT = "KHR_materials_transmission";
const IOR = "KHR_materials_ior";
const STRIPE_GREY: [number, number, number] = [0.3, 0.3, 0.35];
/** A narrow green stripe (width 0.03) on grey: a blurred view of it mixes the stripe with the grey. */
const stripeBackdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => {
  addBackdrop(cell, "backdrop_left", [x - 0.12, Y0], [0.21, 0.45], STRIPE_GREY);
  addBackdrop(cell, "backdrop_stripe", [x, Y0], [0.03, 0.45], BD);
  addBackdrop(cell, "backdrop_right", [x + 0.12, Y0], [0.21, 0.45], STRIPE_GREY);
};
export const BD: [number, number, number] = [0.2, 0.75, 0.25]; // backdrop albedo (linear): reads green
const backdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => addBackdrop(cell, "backdrop", [x, Y0], [0.45, 0.45], BD);
const plain = (rgb: readonly number[]): Mat => ({ base: { baseColorFactor: [r6(rgb[0]), r6(rgb[1]), r6(rgb[2]), 1], metallicFactor: 0, roughnessFactor: 0 } });
const trans = (tr?: Record<string, unknown>, base: Mat["base"] = {}): Mat => ({ base: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0, ...base }, ...(tr ? { ext: { [EXT]: tr } } : {}) });
const pair = (ref: Mat, test: Mat): Design => ({ kind: "same", shape: "plate", region: "whole", ref, test, backdrop });
const mix = (t: number): number[] => BD.map((c) => t * c + (1 - t));

export const transmission = registerFeature(khrModule({
  id: "khr.transmission",
  group: "Material_Transmission",
  summary: "KHR_materials_transmission in front of an opaque backdrop: factor, texture (R), texCoord, baseColor tint, metals blocking transmission and the default 0, each against an opaque plate of the equivalent albedo.",
  lighting: "furnace",
  extensions: [EXT, IOR],
  props: {
    factor: {
      variants: ["a", "b"],
      design: (v) => v === "a" ? pair(plain(mix(0.5)), trans({ transmissionFactor: 0.5 })) : pair(plain(BD), trans({ transmissionFactor: 1 }))
    },
    texture: { variants: ["a"], design: () => pair(plain(mix(128 / 255)), trans({ transmissionFactor: 1, transmissionTexture: slot("trans_r", [128, 0, 0, 255], [128, 0, 0, 255]) })) },
    texCoord: { variants: ["a"], design: () => pair(plain(BD), trans({ transmissionFactor: 1, transmissionTexture: slot("trans_uv1", [0, 0, 0, 255], [255, 0, 0, 255], 1) })) },
    tint: { variants: ["a"], design: () => pair(plain(BD.map((c, i) => c * [0.4, 1, 0.6][i])), trans({ transmissionFactor: 1 }, { baseColorFactor: [0.4, 1, 0.6, 1] })) },
    metal: {
      variants: ["a"],
      design: () => pair(trans(undefined, { metallicFactor: 1, roughnessFactor: 1 }), trans({ transmissionFactor: 1 }, { metallicFactor: 1, roughnessFactor: 1 }))
    },
    zero: { variants: ["a"], design: () => pair(trans(), trans({})) },
    // l.130-131: alphaMode stays coverage, independent of transmission. A tinted transmissive plate whose alpha is 0 under MASK is discarded: the backdrop shows UNtinted, like a white transmissive plate
    alpha: {
      variants: ["a"],
      design: () => pair(trans({ transmissionFactor: 1 }), trans({ transmissionFactor: 1 }, { baseColorFactor: [1, 0.2, 1, 0], alphaMode: "MASK", alphaCutoff: 0.5 }))
    },
    // l.173: the Fresnel term of the reflection / transmission split comes from the IOR: ior 1 (F0 0) transmits, ior 100 (F0 0.96) mirrors the white environment
    ior: {
      variants: ["a"],
      design: () => ({ kind: "differ", shape: "plate", region: "whole", ref: trans({ transmissionFactor: 1 }, {}), test: { ...trans({ transmissionFactor: 1 }), ext: { [EXT]: { transmissionFactor: 1 }, [IOR]: { ior: 100 } } }, backdrop })
    },
    // l.123, l.173: roughness blurs the transmitted view: a sharp stripe is diluted by roughness 1
    rough: {
      variants: ["a"],
      design: () => ({ kind: "differ", shape: "plate", region: "stripe", ref: trans({ transmissionFactor: 1 }), test: trans({ transmissionFactor: 1 }, { roughnessFactor: 1 }), backdrop: stripeBackdrop })
    },
  },
  covers: [
    ...cover(EXT, "transmissionFactor", "transmissionTexture"),
    `${EXT}/behaviour.default-zero-opaque`, `${EXT}/behaviour.fraction-of-non-specular-light`, `${EXT}/behaviour.factor-times-texture-r`,
    `${EXT}/behaviour.base-color-tints-transmitted-light`, `${EXT}/behaviour.metallic-blocks-transmission`,
    `${EXT}/behaviour.alpha-mode-independent`, `${EXT}/behaviour.ior-affects-fresnel-split`, `${EXT}/behaviour.roughness-blurs-transmission`
  ],
  coverWhere: {
    [`${EXT}/transmissionFactor`]: { property: ["factor", "texture", "tint", "metal", "zero"] },
    [`${EXT}/transmissionTexture`]: { property: ["texture", "texCoord"] },
    [`${EXT}/behaviour.default-zero-opaque`]: { property: ["zero"] },
    [`${EXT}/behaviour.fraction-of-non-specular-light`]: { property: ["factor"] },
    [`${EXT}/behaviour.factor-times-texture-r`]: { property: ["texture"] },
    [`${EXT}/behaviour.base-color-tints-transmitted-light`]: { property: ["tint"] },
    [`${EXT}/behaviour.metallic-blocks-transmission`]: { property: ["metal"] },
    [`${EXT}/behaviour.alpha-mode-independent`]: { property: ["alpha"] },
    [`${EXT}/behaviour.ior-affects-fresnel-split`]: { property: ["ior"] },
    [`${EXT}/behaviour.roughness-blurs-transmission`]: { property: ["rough"] }
  },
  coverNotes: {
    [`${EXT}/behaviour.ior-affects-fresnel-split`]: "mustDiffer: ior 100 turns the plate into a mirror, ior 1 transmits; the split itself is not measured",
    [`${EXT}/behaviour.roughness-blurs-transmission`]: "mustDiffer: the roughness 1 plate dilutes a sharp stripe; the blur lobe is not measured"
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_transmission ignored (opaque plate)", covers: [`${EXT}/transmissionFactor`, `${EXT}/behaviour.fraction-of-non-specular-light`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "factor" || p.property === "tint" },
    { id: "alpha-ignored-with-transmission", description: "alphaMode / alpha ignored on a transmissive material (the tinted plate stays drawn)", covers: [`${EXT}/behaviour.alpha-mode-independent`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") { delete m.alphaMode; delete m.alphaCutoff; } }, appliesTo: (p) => p.property === "alpha" },
    { id: "ignores-ior-in-split", description: "KHR_materials_ior ignored by the reflection / transmission split (default 1.5)", covers: [`${EXT}/behaviour.ior-affects-fresnel-split`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[IOR]; }, appliesTo: (p) => p.property === "ior" },
    { id: "roughness-ignored-by-transmission", description: "roughness does not blur the transmitted view", covers: [`${EXT}/behaviour.roughness-blurs-transmission`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.pbrMetallicRoughness.roughnessFactor = 0; }, appliesTo: (p) => p.property === "rough" },
    { id: "ignores-transmissionFactor", description: "transmissionFactor ignored (treated as 1)", covers: [`${EXT}/transmissionFactor`, `${EXT}/behaviour.default-zero-opaque`, `${EXT}/behaviour.fraction-of-non-specular-light`], rewrite: setProperty(EXT, "transmissionFactor", 1), appliesTo: (p) => (p.property === "factor" && p.variant === "a") || p.property === "zero" },
    { id: "ignores-transmissionTexture", description: "transmissionTexture ignored", covers: [`${EXT}/transmissionTexture`, `${EXT}/behaviour.factor-times-texture-r`], rewrite: dropProperty(EXT, "transmissionTexture"), appliesTo: (p) => p.property === "texture" },
    { id: "transmission-reads-G", description: "transmissionTexture read from the G channel instead of R", covers: [`${EXT}/transmissionTexture`, `${EXT}/behaviour.factor-times-texture-r`], rewrite: mapTexture(EXT, "transmissionTexture", (t) => [t[1], t[1], t[1], t[3]]), appliesTo: (p) => p.property === "texture" },
    { id: "ignores-texCoord-transmission", description: "transmissionTexture.texCoord ignored", covers: [`${EXT}/transmissionTexture`], rewrite: ignoreTexCoord(EXT, "transmissionTexture"), appliesTo: (p) => p.property === "texCoord" },
    { id: "ignores-baseColor-tint", description: "baseColor does not tint the transmitted light", covers: [`${EXT}/behaviour.base-color-tints-transmitted-light`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1]; }, appliesTo: (p) => p.property === "tint" },
    { id: "metallic-does-not-block", description: "a metallic material still transmits", covers: [`${EXT}/behaviour.metallic-blocks-transmission`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.pbrMetallicRoughness.metallicFactor = 0; }, appliesTo: (p) => p.property === "metal" }
  ]
}));
