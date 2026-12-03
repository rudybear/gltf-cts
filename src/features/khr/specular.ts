/**
 * KHR_materials_specular (ratified). Spec: /KHR_materials_specular/README.md (line numbers are that file's).
 *
 * Group Material_Specular, "env" staging. A glossy near-black dielectric sphere reflects the softbox; the HOT band of the sphere is compared.
 * Specular strength scales (weight, l.99) and specularColor tints (f0_color, l.97, l.145: F0 = min(0.04 specularColor, 1) specular) that reflection.
 *
 *   presence       differ  specularFactor 0 (l.55: pure diffuse) vs the default specular 1: the softbox reflection disappears.
 *   factor  a/b    same    specularFactor x specularTexture.A (l.83, l.90; a: alpha 0.25, RGB are decoys) vs the equivalent factor.
 *   color   a/b    same    specularColorFactor x specularColorTexture.rgb (sRGB; l.85, l.89) vs the decoded factor. a: factor 4 x texture reaching
 *                          colour (0.16, 0.8, 4.0), above 1 (l.125: allowed, F0 clamped to 1); b: factor 2 x texture vs the decoded factor.
 *   texCoord a/b   same    specularTexture (a) / specularColorTexture (b) through TEXCOORD_1.
 *   metal / f0clamp / ior / mix  same   a metal unchanged by specular 0 (l.55); colour 25 vs 100 clamp to F0 1 before weight 0.04 (l.125, l.150); ior 7/3 x colour 0.25 = 0.04 (l.161);
 *                          weight 0.5 vs colour 0.5 at the hot band (l.92-112).
 * The combinations with transmission / volume (l.170, l.181) are in ext.materialCombos.
 * Status: pairs prove channel / factor decoding and presence, not the Fresnel mix. Mutants: extension, factors, textures ignored, wrong channel
 * (A read from R), colour read as linear, R and B swapped, texCoord ignored.
 */
import { registerFeature } from "../registry";
import { cover, DIELECTRIC, dq, dropExtension, dropProperty, ignoreTexCoord, khrModule, lin3, mapRgb, mapTexture, setProperty, slot, texelOf, asLinearRead, type Design, type Mat } from "./common";
import type { GltfJson } from "../types";

const EXT = "KHR_materials_specular";
const BASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.3 };
const mat = (sp?: Record<string, unknown>): Mat => ({ base: BASE, ...(sp ? { ext: { [EXT]: sp } } : {}) });
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });
const IOR = "KHR_materials_ior";
const METAL: Mat["base"] = { baseColorFactor: [0.9, 0.9, 0.9, 1], metallicFactor: 1, roughnessFactor: 0.3 };
const CT = texelOf([0.04, 0.2, 1]); // decodes to ~(0.04, 0.2, 1)
const CD = lin3(CT);

export const specular = registerFeature(khrModule({
  id: "khr.specular",
  group: "Material_Specular",
  summary: "KHR_materials_specular under the softbox environment: strength (factor x texture alpha), colour (factor x sRGB texture), texCoord, as pairs against equivalent factors or the default.",
  extensions: [EXT, IOR],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ specularFactor: 0 })) },
    // l.55, l.92: only the dielectric BRDF changes, a metal looks the same with specular 0
    metal: { variants: ["a"], design: () => pair("same", { base: METAL }, { base: METAL, ext: { [EXT]: { specularFactor: 0 } } }) },
    // l.125, l.150: F0 = min(0.04 specularColor, 1) specular: colours 25 and 100 both clamp to 1 BEFORE the weight 0.04 (small, so the reflection does not saturate)
    f0clamp: { variants: ["a"], design: () => pair("same", mat({ specularFactor: 0.04, specularColorFactor: [25, 25, 25] }), mat({ specularFactor: 0.04, specularColorFactor: [100, 100, 100] })) },
    // l.161: ior 7/3 (F0 0.16) times specularColor 0.25 equals the default 0.04
    ior: { variants: ["a"], design: () => pair("same", mat(), { base: BASE, ext: { [IOR]: { ior: 7 / 3 }, [EXT]: { specularColorFactor: [0.25, 0.25, 0.25] } } }) },
    // l.92-112: specular is the weight of the Fresnel mix, specularColor scales F0: at the hot band (F ~ F0) weight 0.5 and colour 0.5 look alike
    mix: { variants: ["a"], design: () => pair("same", mat({ specularFactor: 0.5 }), mat({ specularColorFactor: [0.5, 0.5, 0.5] })) },
    factor: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ specularFactor: dq(64) }), mat({ specularFactor: 1, specularTexture: slot("spec_a", [0, 0, 0, 64], [0, 0, 0, 64]) }))
        : pair("same", mat({ specularFactor: dq(64) }), mat({ specularFactor: 0.5, specularTexture: slot("spec_a_half", [255, 255, 255, 128], [255, 255, 255, 128]) }))
    },
    color: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ specularColorFactor: CD.map((c) => c * 4) }), mat({ specularColorFactor: [4, 4, 4], specularColorTexture: slot("spec_color", CT, CT) }))
        : pair("same", mat({ specularColorFactor: CD.map((c) => c * 2) }), mat({ specularColorFactor: [2, 2, 2], specularColorTexture: slot("spec_color", CT, CT) }))
    },
    texCoord: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ specularFactor: 1 }), mat({ specularFactor: 1, specularTexture: slot("spec_uv1", [0, 0, 0, 0], [0, 0, 0, 255], 1) }))
        : pair("same", mat({ specularColorFactor: CD.map((c) => c * 4) }), mat({ specularColorFactor: [4, 4, 4], specularColorTexture: slot("spec_color_uv1", [255, 255, 255, 255], CT, 1) }))
    }
  },
  covers: [
    ...cover(EXT, "specularFactor", "specularTexture", "specularColorFactor", "specularColorTexture"),
    `${EXT}/behaviour.zero-specular-pure-diffuse`, `${EXT}/behaviour.factor-times-texture-a`, `${EXT}/behaviour.color-factor-times-texture-rgb`,
    `${EXT}/behaviour.dielectric-only`, `${EXT}/behaviour.f0-clamped-before-weight`, `${EXT}/behaviour.ior-replaces-0-04`, `${EXT}/behaviour.weight-and-f0-color-in-fresnel-mix`
  ],
  coverWhere: {
    [`${EXT}/specularFactor`]: { property: ["presence", "factor", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/specularTexture`]: { property: ["factor", "texCoord"], variant: ["a"] },
    [`${EXT}/specularColorFactor`]: { property: ["color", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/specularColorTexture`]: { property: ["color", "texCoord"] },
    [`${EXT}/behaviour.zero-specular-pure-diffuse`]: { property: ["presence"] },
    [`${EXT}/behaviour.factor-times-texture-a`]: { property: ["factor"], variant: ["a"] },
    [`${EXT}/behaviour.color-factor-times-texture-rgb`]: { property: ["color"] },
    [`${EXT}/behaviour.dielectric-only`]: { property: ["metal"] },
    [`${EXT}/behaviour.f0-clamped-before-weight`]: { property: ["f0clamp"] },
    [`${EXT}/behaviour.ior-replaces-0-04`]: { property: ["ior"] },
    [`${EXT}/behaviour.weight-and-f0-color-in-fresnel-mix`]: { property: ["mix"] }
  },
  coverNotes: {
    [`${EXT}/behaviour.weight-and-f0-color-in-fresnel-mix`]: "the weight and the F0 colour are compared where F is about F0 (the hot band); that F90 stays 1 is not measured"
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_specular ignored", covers: [`${EXT}/specularFactor`, `${EXT}/behaviour.zero-specular-pure-diffuse`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" },
    { id: "specular-applies-to-metal", description: "specularFactor 0 also removes the reflection of a metal (the metal turns black)", covers: [`${EXT}/behaviour.dielectric-only`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test") m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; }, appliesTo: (p) => p.property === "metal" },
    { id: "clamps-f0-after-weight", description: "F0 is clamped after the specular weight (colour 100 x 0.04 gives F0 0.16 instead of 0.04)", covers: [`${EXT}/behaviour.f0-clamped-before-weight`], rewrite: setProperty(EXT, "specularFactor", 0.16, "test"), appliesTo: (p) => p.property === "f0clamp" },
    { id: "ior-ignored-in-f0", description: "KHR_materials_ior ignored when the specular F0 is built (constant 0.04)", covers: [`${EXT}/behaviour.ior-replaces-0-04`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[IOR]; }, appliesTo: (p) => p.property === "ior" },
    { id: "ignores-weight-in-mix", description: "specularFactor ignored in the Fresnel mix (weight 1)", covers: [`${EXT}/behaviour.weight-and-f0-color-in-fresnel-mix`], rewrite: setProperty(EXT, "specularFactor", 1), appliesTo: (p) => p.property === "mix" },
    { id: "ignores-color-in-mix", description: "specularColorFactor ignored in the Fresnel mix (F0 colour 1)", covers: [`${EXT}/behaviour.weight-and-f0-color-in-fresnel-mix`], rewrite: setProperty(EXT, "specularColorFactor", [1, 1, 1]), appliesTo: (p) => p.property === "mix" },
    { id: "ignores-specularFactor", description: "specularFactor ignored (treated as 1)", covers: [`${EXT}/specularFactor`], rewrite: setProperty(EXT, "specularFactor", 1), appliesTo: (p) => (p.property === "factor" && p.variant === "b") || p.property === "presence" },
    { id: "ignores-specularTexture", description: "specularTexture ignored", covers: [`${EXT}/specularTexture`, `${EXT}/behaviour.factor-times-texture-a`], rewrite: dropProperty(EXT, "specularTexture"), appliesTo: (p) => p.property === "factor" },
    { id: "specular-reads-R", description: "specularTexture read from the R channel instead of alpha", covers: [`${EXT}/specularTexture`, `${EXT}/behaviour.factor-times-texture-a`], rewrite: mapTexture(EXT, "specularTexture", (t) => [t[0], t[1], t[2], t[0]]), appliesTo: (p) => p.property === "factor" && p.variant === "a" },
    { id: "ignores-specularColorFactor", description: "specularColorFactor ignored (treated as 1,1,1)", covers: [`${EXT}/specularColorFactor`], rewrite: setProperty(EXT, "specularColorFactor", [1, 1, 1]), appliesTo: (p) => p.property === "color" },
    { id: "ignores-specularColorTexture", description: "specularColorTexture ignored", covers: [`${EXT}/specularColorTexture`, `${EXT}/behaviour.color-factor-times-texture-rgb`], rewrite: dropProperty(EXT, "specularColorTexture"), appliesTo: (p) => p.property === "color" || (p.property === "texCoord" && p.variant === "b") },
    { id: "specularColor-read-linear", description: "specularColorTexture (sRGB) read as linear data", covers: [`${EXT}/specularColorTexture`], rewrite: mapTexture(EXT, "specularColorTexture", mapRgb(asLinearRead)), appliesTo: (p) => p.property === "color" },
    { id: "specularColor-swaps-R-B", description: "specularColorTexture read with R and B swapped", covers: [`${EXT}/specularColorTexture`], rewrite: mapTexture(EXT, "specularColorTexture", (t) => [t[2], t[1], t[0], t[3]]), appliesTo: (p) => p.property === "color" },
    { id: "ignores-texCoord-specular", description: "specularTexture.texCoord ignored", covers: [`${EXT}/specularTexture`], rewrite: ignoreTexCoord(EXT, "specularTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "a" },
    { id: "ignores-texCoord-specularColor", description: "specularColorTexture.texCoord ignored", covers: [`${EXT}/specularColorTexture`], rewrite: ignoreTexCoord(EXT, "specularColorTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "b" }
  ]
}));
