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
 * Status: pairs prove channel / factor decoding and presence, not the Fresnel mix. Mutants: extension, factors, textures ignored, wrong channel
 * (A read from R), colour read as linear, R and B swapped, texCoord ignored.
 */
import { registerFeature } from "../registry";
import { cover, DIELECTRIC, dq, dropExtension, dropProperty, ignoreTexCoord, khrModule, lin3, mapRgb, mapTexture, setProperty, slot, texelOf, asLinearRead, type Design, type Mat } from "./common";

const EXT = "KHR_materials_specular";
const BASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.3 };
const mat = (sp?: Record<string, unknown>): Mat => ({ base: BASE, ...(sp ? { ext: { [EXT]: sp } } : {}) });
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });
const CT = texelOf([0.04, 0.2, 1]); // decodes to ~(0.04, 0.2, 1)
const CD = lin3(CT);

export const specular = registerFeature(khrModule({
  id: "khr.specular",
  group: "Material_Specular",
  summary: "KHR_materials_specular under the softbox environment: strength (factor x texture alpha), colour (factor x sRGB texture), texCoord, as pairs against equivalent factors or the default.",
  extensions: [EXT],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ specularFactor: 0 })) },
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
    `${EXT}/behaviour.zero-specular-pure-diffuse`, `${EXT}/behaviour.factor-times-texture-a`, `${EXT}/behaviour.color-factor-times-texture-rgb`
  ],
  coverWhere: {
    [`${EXT}/specularFactor`]: { property: ["presence", "factor", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/specularTexture`]: { property: ["factor", "texCoord"], variant: ["a"] },
    [`${EXT}/specularColorFactor`]: { property: ["color", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/specularColorTexture`]: { property: ["color", "texCoord"] },
    [`${EXT}/behaviour.zero-specular-pure-diffuse`]: { property: ["presence"] },
    [`${EXT}/behaviour.factor-times-texture-a`]: { property: ["factor"], variant: ["a"] },
    [`${EXT}/behaviour.color-factor-times-texture-rgb`]: { property: ["color"] }
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_specular ignored", covers: [`${EXT}/specularFactor`, `${EXT}/behaviour.zero-specular-pure-diffuse`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" },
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
