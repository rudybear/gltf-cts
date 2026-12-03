/**
 * KHR_materials_sheen (ratified). Spec: /KHR_materials_sheen/README.md (line numbers below are that file's).
 *
 * Group Material_Sheen, "env" staging (src/oracle/env.ts). Sheen is the grazing-angle back-scattering lobe of cloth, layered over a rough
 * base; every swatch is a sphere (the upper limb, where the view is grazing, is compared) over a near-black rough base so the sheen dominates. Sheen colour is chosen
 * cool (blue-ish): a channel swap turns it orange, which only a broken viewer shows (red means fail).
 *
 * Properties (l.66-69) and the oracle of each:
 *   presence           differ   sheenColorFactor (0.3, 0.6, 1) / roughness 0.5 vs the plain base (l.71: sheen layered on the base).
 *   zero               same     sheenColorFactor 0 with roughness and a white colour texture vs no extension (l.71: zero colour disables the layer).
 *   color     a        same     sheenColorFactor 1 x sheenColorTexture.rgb (sRGB-encoded texels; l.67, l.75) vs the factor the texels decode to.
 *             b        same     factor 0.5 x the same texture vs half the decoded colour: the factor multiplies the decoded texture (l.75).
 *   roughness a        same     sheenRoughnessFactor 1 x sheenRoughnessTexture.A (l.69, l.76: ALPHA channel; R / G / B are decoys) vs the factor.
 *             b        same     factor 0.25 x texture alpha 0.8 vs factor 0.2.
 *   texCoord  a / b    same     sheenColorTexture (a) / sheenRoughnessTexture (b) through TEXCOORD_1 (decoy texel on TEXCOORD_0).
 * Mutants (JSON rewrites on both swatches): extension / colour factor / textures ignored, R and B swapped, alpha read from G, texCoord
 * ignored. GAPS: a sheen colour texture read as linear (not sRGB) and an ignored sheenRoughnessFactor move the grazing-angle mean by less than the
 * pair tolerance in the three engines, so no mutant covers them. Status: pairs prove decoding and presence, not the Charlie BRDF (l.94-137) or the albedo scaling
 * (l.143-163), which stay uncovered.
 * Engine note: the Khronos Sample Renderer needs a sheen-E LUT image the npm package does not ship; the harness passes a flat 0.2 one.
 */
import { registerFeature } from "../registry";
import { cover, DIELECTRIC, dropExtension as dropExt, dq, dropExtension, dropProperty, ignoreTexCoord, khrModule, lin3, mapTexture, setProperty, slot, texelOf, type Design, type Mat } from "./common";
import type { GltfJson } from "../types";

const EXT = "KHR_materials_sheen";
const COAT = "KHR_materials_clearcoat";
const BASE: Mat["base"] = { ...DIELECTRIC, baseColorFactor: [0.03, 0.03, 0.05, 1], roughnessFactor: 1 };
const mat = (sh?: Record<string, unknown>): Mat => ({ base: BASE, ...(sh ? { ext: { [EXT]: sh } } : {}) });
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "rim", ref, test });
const C = [0.1, 0.35, 1.0] as const;
const CT = texelOf(C); // the texel that decodes to C
const half = (c: readonly number[]): [number, number, number] => [c[0] / 2, c[1] / 2, c[2] / 2];

export const sheen = registerFeature(khrModule({
  id: "khr.sheen",
  group: "Material_Sheen",
  summary: "KHR_materials_sheen under the procedural softbox environment: colour (factor x sRGB texture), roughness (alpha channel), texCoord, as pairs against equivalent factors or against the plain material.",
  extensions: [EXT, COAT],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ sheenColorFactor: [0.5, 0.8, 1], sheenRoughnessFactor: 0.5 })) },
    // l.71: a clearcoat sits ABOVE the sheen, so the sheen still shows through it: coat + sheen must differ from the coat alone
    coat: {
      variants: ["a"],
      design: () => pair("differ", { base: BASE, ext: { [COAT]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 } } },
        { base: BASE, ext: { [COAT]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }, [EXT]: { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.8 } } })
    },
    zero: { variants: ["a"], design: () => pair("same", mat(), mat({ sheenColorFactor: [0, 0, 0], sheenRoughnessFactor: 1, sheenColorTexture: slot("sheen_white", [255, 255, 255, 255], [255, 255, 255, 255]) })) },
    color: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ sheenColorFactor: [...C], sheenRoughnessFactor: 0.5 }),
            mat({ sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.5, sheenColorTexture: slot("sheen_color", CT, CT) }))
        : pair("same", mat({ sheenColorFactor: half(C), sheenRoughnessFactor: 0.5 }),
            mat({ sheenColorFactor: [0.5, 0.5, 0.5], sheenRoughnessFactor: 0.5, sheenColorTexture: slot("sheen_color", CT, CT) }))
    },
    roughness: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ sheenColorFactor: [...C], sheenRoughnessFactor: dq(77) }),
            mat({ sheenColorFactor: [...C], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sheen_rough", [0, 255, 0, 77], [0, 255, 0, 77]) }))
        : pair("same", mat({ sheenColorFactor: [...C], sheenRoughnessFactor: dq(51) }),
            mat({ sheenColorFactor: [...C], sheenRoughnessFactor: 0.25, sheenRoughnessTexture: slot("sheen_rough_hi", [255, 0, 255, 204], [255, 0, 255, 204]) }))
    },
    texCoord: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ sheenColorFactor: [...C], sheenRoughnessFactor: 0.5 }),
            mat({ sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.5, sheenColorTexture: slot("sheen_color_uv1", texelOf([0, 0, 0]), CT, 1) }))
        : pair("same", mat({ sheenColorFactor: [...C], sheenRoughnessFactor: dq(77) }),
            mat({ sheenColorFactor: [...C], sheenRoughnessFactor: 1, sheenRoughnessTexture: slot("sheen_rough_uv1", [0, 0, 0, 255], [0, 0, 0, 77], 1) }))
    }
  },
  covers: [
    ...cover(EXT, "sheenColorFactor", "sheenColorTexture", "sheenRoughnessFactor", "sheenRoughnessTexture"),
    `${EXT}/behaviour.default-black-no-effect`, `${EXT}/behaviour.color-factor-times-texture-rgb`, `${EXT}/behaviour.roughness-factor-times-texture-a`,
    `${EXT}/behaviour.layered-under-clearcoat`
  ],
  coverWhere: {
    [`${EXT}/sheenColorFactor`]: { property: ["presence", "zero", "color"] },
    [`${EXT}/sheenColorTexture`]: { property: ["color", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/sheenRoughnessFactor`]: { property: ["roughness"] },
    [`${EXT}/sheenRoughnessTexture`]: { property: ["roughness", "texCoord"] },
    [`${EXT}/behaviour.default-black-no-effect`]: { property: ["zero"] },
    [`${EXT}/behaviour.color-factor-times-texture-rgb`]: { property: ["color"] },
    [`${EXT}/behaviour.roughness-factor-times-texture-a`]: { property: ["roughness"] },
    [`${EXT}/behaviour.layered-under-clearcoat`]: { property: ["coat"] }
  },
  coverNotes: { [`${EXT}/behaviour.layered-under-clearcoat`]: "mustDiffer: the sheen must still show under a clearcoat; the layer order itself (attenuation by the coat) is not measured" },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_sheen ignored", covers: [`${EXT}/sheenColorFactor`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" },
    { id: "sheen-dropped-under-coat", description: "a viewer drops the sheen layer when a clearcoat is present", covers: [`${EXT}/behaviour.layered-under-clearcoat`], rewrite: (j: GltfJson) => { dropExt(EXT)(j); }, appliesTo: (p) => p.property === "coat" },
    { id: "ignores-sheenColorFactor", description: "sheenColorFactor ignored (treated as 1,1,1)", covers: [`${EXT}/sheenColorFactor`, `${EXT}/behaviour.default-black-no-effect`, `${EXT}/behaviour.color-factor-times-texture-rgb`], rewrite: setProperty(EXT, "sheenColorFactor", [1, 1, 1]), appliesTo: (p) => p.property === "zero" || (p.property === "color" && p.variant === "b") },
    { id: "ignores-sheenColorTexture", description: "sheenColorTexture ignored", covers: [`${EXT}/sheenColorTexture`, `${EXT}/behaviour.color-factor-times-texture-rgb`], rewrite: dropProperty(EXT, "sheenColorTexture"), appliesTo: (p) => p.property === "color" || (p.property === "texCoord" && p.variant === "a") },
    { id: "sheenColor-swaps-R-B", description: "sheenColorTexture read with R and B swapped", covers: [`${EXT}/sheenColorTexture`], rewrite: mapTexture(EXT, "sheenColorTexture", (t) => [t[2], t[1], t[0], t[3]]), appliesTo: (p) => p.property === "color" && p.variant === "a" },
    { id: "ignores-sheenRoughnessTexture", description: "sheenRoughnessTexture ignored", covers: [`${EXT}/sheenRoughnessTexture`, `${EXT}/behaviour.roughness-factor-times-texture-a`], rewrite: dropProperty(EXT, "sheenRoughnessTexture"), appliesTo: (p) => (p.property === "roughness" && p.variant === "a") || (p.property === "texCoord" && p.variant === "b") },
    { id: "sheenRoughness-reads-G", description: "sheenRoughnessTexture read from the G channel instead of alpha", covers: [`${EXT}/sheenRoughnessTexture`, `${EXT}/behaviour.roughness-factor-times-texture-a`], rewrite: mapTexture(EXT, "sheenRoughnessTexture", (t) => [t[0], t[1], t[2], t[1]]), appliesTo: (p) => p.property === "roughness" && p.variant === "a" },
    { id: "ignores-texCoord-sheenColor", description: "sheenColorTexture.texCoord ignored", covers: [`${EXT}/sheenColorTexture`], rewrite: ignoreTexCoord(EXT, "sheenColorTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "a" },
    { id: "ignores-texCoord-sheenRoughness", description: "sheenRoughnessTexture.texCoord ignored", covers: [`${EXT}/sheenRoughnessTexture`], rewrite: ignoreTexCoord(EXT, "sheenRoughnessTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "b" }
  ]
}));
