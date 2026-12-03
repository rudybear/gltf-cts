/**
 * KHR_materials_clearcoat (ratified). Spec: /KHR_materials_clearcoat/README.md (line numbers below are that file's).
 *
 * Group Material_Clearcoat, "env" staging (src/oracle/env.ts): the coat is a thin specular layer, visible only as a reflection of a bright
 * source, so every swatch is a sphere under the procedural softbox environment and the harness compares the mean colour of the HOT band of
 * the sphere (where the softbox reflects). Reference left, test right; "same" = comparePair, "differ" = mustDiffer.
 *
 * Properties (l.63-67) and the oracle of each:
 *   presence                     differ   coat 1 / roughness 0 over a rough base vs the same base without the extension (l.86-107 layering,
 *                                          l.69 default 0). A viewer that ignores the extension, or the factor, shows two equal swatches.
 *   factor      a                same     clearcoatFactor 1 x clearcoatTexture.r (128) vs factor 128/255 (l.74: strength = factor x texture.r).
 *                                          The texel's G / B carry decoys, so a wrong channel, an ignored factor or an ignored texture breaks it.
 *               b                same     clearcoatFactor 0 (l.69: disables the whole layer) with a full clearcoatTexture vs no extension.
 *   roughness   a / b            same     clearcoatRoughnessTexture.g x factor (l.75) vs the equivalent factor; R / B decoys (a: texture alone, alpha-free; b: factor 0.1 x texel G 1).
 *   texCoord    a / b            same     clearcoatTexture (a) / clearcoatRoughnessTexture (b) read through TEXCOORD_1 (the right texel of the
 *                                          image; TEXCOORD_0 lands on a decoy texel) vs the factor the right texel encodes.
 *   normal      a                differ   clearcoatNormalTexture (a constant tilt) moves the coat's reflection out of the softbox band (l.78, l.93-95:
 *                                          the coat uses ITS normal); reference: same coat without the normal texture.
 *               b                same     clearcoatNormalTexture.scale (the normalTextureInfo `scale`): a steep texel with scale 0 flattens to the
 *                                          geometric normal, so it equals the coat without a normal texture (a viewer that ignores scale tilts the coat).
 * The primitives carry NORMAL and TANGENT (l.80-82). Status: comparePair / mustDiffer prove the decoding and the presence, not the BRDF, so the
 * ids are "weak" in the coverage matrix. Mutants are JSON rewrites applied to both swatches (ignored extension / factor / texture / texCoord /
 * scale, wrong channel).
 */
import { registerFeature } from "../registry";
import { NEAREST_CLAMP } from "../materialCommon";
import { cover, DIELECTRIC, dq, dropExtension, dropProperty, dropScale, ignoreTexCoord, khrModule, mapTexture, setProperty, slot, texels, type Design, type Mat } from "./common";
import type { GltfJson } from "../types";

const EXT = "KHR_materials_clearcoat";
const ROUGH_BASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.9 };
const mat = (cc?: Record<string, unknown>): Mat => ({ base: ROUGH_BASE, ...(cc ? { ext: { [EXT]: cc } } : {}) });
const ROUGH1: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 1 };
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });

const norm = (deg: number, scale = 1): [number, number, number] => {
  const t = (deg * Math.PI) / 180;
  const v: [number, number, number] = [0, Math.sin(t) * scale, Math.cos(t)];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const texel = (n: [number, number, number]): [number, number, number, number] => [Math.round(((n[0] + 1) / 2) * 255), Math.round(((n[1] + 1) / 2) * 255), Math.round(((n[2] + 1) / 2) * 255), 255];

export const clearcoat = registerFeature(khrModule({
  id: "khr.clearcoat",
  group: "Material_Clearcoat",
  summary: "KHR_materials_clearcoat under the procedural softbox environment: factor, texture (R), roughness (G), texCoord and the coat normal texture, as pairs against equivalent factors or against the plain material.",
  extensions: [EXT],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0 })) },
    factor: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ clearcoatFactor: dq(128), clearcoatRoughnessFactor: 0 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0, clearcoatTexture: slot("cc_strength", [128, 255, 0, 255], [128, 255, 0, 255]) }))
        : pair("same", mat(),
            mat({ clearcoatFactor: 0, clearcoatRoughnessFactor: 0, clearcoatTexture: slot("cc_strength_full", [255, 255, 255, 255], [255, 255, 255, 255]) }))
    },
    roughness: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: dq(64) }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 1, clearcoatRoughnessTexture: slot("cc_rough", [255, 64, 20, 255], [255, 64, 20, 255]) }))
        : pair("same", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0.1 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0.1, clearcoatRoughnessTexture: slot("cc_rough_full", [0, 255, 0, 255], [0, 255, 0, 255]) }))
    },
    texCoord: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0, clearcoatTexture: slot("cc_uv1", [0, 255, 255, 255], [255, 0, 0, 255], 1) }))
        : pair("same", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 1, clearcoatRoughnessTexture: slot("cc_rough_uv1", [0, 255, 0, 255], [255, 0, 255, 255], 1) }))
    },
    baseNormal: {
      variants: ["a"],
      design: () => pair("same", { base: ROUGH1, ext: { [EXT]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 } } },
        { base: { ...ROUGH1, normalTex: { img: { name: "base_normal_tilt", image: texels(texel(norm(-20))) }, sampler: NEAREST_CLAMP } }, ext: { [EXT]: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 } } })
    },
    normal: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("differ", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0, clearcoatNormalTexture: slot("cc_normal", texel(norm(-40)), texel(norm(-40))) }))
        : pair("same", mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }),
            mat({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0, clearcoatNormalTexture: slot("cc_normal_scaled", texel(norm(-60)), texel(norm(-60)), 0, { scale: 0 }) }))
    }
  },
  covers: [
    ...cover(EXT, "clearcoatFactor", "clearcoatTexture", "clearcoatRoughnessFactor", "clearcoatRoughnessTexture", "clearcoatNormalTexture"),
    `${EXT}/behaviour.zero-factor-disables`, `${EXT}/behaviour.intensity-factor-times-texture-r`, `${EXT}/behaviour.roughness-factor-times-texture-g`,
    `${EXT}/behaviour.layered-over-base-and-emission`, `${EXT}/behaviour.no-coat-normal-means-geometric`
  ],
  coverWhere: {
    [`${EXT}/clearcoatFactor`]: { property: ["presence", "factor"] },
    [`${EXT}/clearcoatTexture`]: { property: ["factor", "texCoord"], variant: ["a"] },
    [`${EXT}/clearcoatRoughnessFactor`]: { property: ["roughness"] },
    [`${EXT}/clearcoatRoughnessTexture`]: { property: ["roughness", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/clearcoatNormalTexture`]: { property: ["normal"] },
    [`${EXT}/behaviour.zero-factor-disables`]: { property: ["factor"], variant: ["b"] },
    [`${EXT}/behaviour.intensity-factor-times-texture-r`]: { property: ["factor"], variant: ["a"] },
    [`${EXT}/behaviour.roughness-factor-times-texture-g`]: { property: ["roughness"] },
    [`${EXT}/behaviour.layered-over-base-and-emission`]: { property: ["presence"] },
    [`${EXT}/behaviour.no-coat-normal-means-geometric`]: { property: ["baseNormal"] }
  },
  coverNotes: {
    [`${EXT}/behaviour.layered-over-base-and-emission`]: "mustDiffer only: the look changes, the layering model itself is not measured",
    [`${EXT}/behaviour.no-coat-normal-means-geometric`]: "comparePair: a base normal map that moves the base reflection must leave the coat's softbox reflection where the geometric normal puts it"
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_clearcoat ignored", covers: [`${EXT}/clearcoatFactor`, `${EXT}/behaviour.layered-over-base-and-emission`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" || (p.property === "normal" && p.variant === "a") },
    { id: "ignores-clearcoatFactor", description: "clearcoatFactor ignored (treated as 1)", covers: [`${EXT}/clearcoatFactor`, `${EXT}/behaviour.zero-factor-disables`, `${EXT}/behaviour.intensity-factor-times-texture-r`], rewrite: setProperty(EXT, "clearcoatFactor", 1), appliesTo: (p) => p.property === "presence" ? false : p.property === "factor" },
    { id: "factor-dropped", description: "clearcoatFactor missing (default 0: no coat)", covers: [`${EXT}/clearcoatFactor`], rewrite: dropProperty(EXT, "clearcoatFactor"), appliesTo: (p) => p.property === "presence" },
    { id: "ignores-clearcoatTexture", description: "clearcoatTexture ignored", covers: [`${EXT}/clearcoatTexture`, `${EXT}/behaviour.intensity-factor-times-texture-r`], rewrite: dropProperty(EXT, "clearcoatTexture"), appliesTo: (p) => p.property === "factor" && p.variant === "a" },
    { id: "clearcoat-reads-G", description: "clearcoatTexture read from the G channel instead of R", covers: [`${EXT}/clearcoatTexture`, `${EXT}/behaviour.intensity-factor-times-texture-r`], rewrite: mapTexture(EXT, "clearcoatTexture", (t) => [t[1], t[1], t[1], t[3]]), appliesTo: (p) => p.property === "factor" && p.variant === "a" },
    { id: "ignores-clearcoatRoughnessFactor", description: "clearcoatRoughnessFactor ignored (treated as 1)", covers: [`${EXT}/clearcoatRoughnessFactor`], rewrite: setProperty(EXT, "clearcoatRoughnessFactor", 1, "test"), appliesTo: (p) => p.property === "roughness" && p.variant === "b" },
    { id: "ignores-clearcoatRoughnessTexture", description: "clearcoatRoughnessTexture ignored", covers: [`${EXT}/clearcoatRoughnessTexture`, `${EXT}/behaviour.roughness-factor-times-texture-g`], rewrite: dropProperty(EXT, "clearcoatRoughnessTexture"), appliesTo: (p) => (p.property === "roughness" && p.variant === "a") || (p.property === "texCoord" && p.variant === "b") },
    { id: "roughness-reads-R", description: "clearcoatRoughnessTexture read from the R channel instead of G", covers: [`${EXT}/clearcoatRoughnessTexture`, `${EXT}/behaviour.roughness-factor-times-texture-g`], rewrite: mapTexture(EXT, "clearcoatRoughnessTexture", (t) => [t[0], t[0], t[0], t[3]]), appliesTo: (p) => p.property === "roughness" && p.variant === "a" },
    { id: "ignores-texCoord-clearcoatTexture", description: "clearcoatTexture.texCoord ignored (TEXCOORD_0 read)", covers: [`${EXT}/clearcoatTexture`], rewrite: ignoreTexCoord(EXT, "clearcoatTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "a" },
    { id: "ignores-texCoord-roughnessTexture", description: "clearcoatRoughnessTexture.texCoord ignored (TEXCOORD_0 read)", covers: [`${EXT}/clearcoatRoughnessTexture`], rewrite: ignoreTexCoord(EXT, "clearcoatRoughnessTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "b" },
    { id: "ignores-clearcoatNormalTexture", description: "clearcoatNormalTexture ignored (the coat uses the geometric normal)", covers: [`${EXT}/clearcoatNormalTexture`], rewrite: dropProperty(EXT, "clearcoatNormalTexture"), appliesTo: (p) => p.property === "normal" && p.variant === "a" },
    {
      id: "coat-uses-base-normal", description: "a coat without clearcoatNormalTexture takes the base material's normal map (the coat reflection tilts out of the softbox band)", covers: [`${EXT}/behaviour.no-coat-normal-means-geometric`],
      rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.name === "test" && m.normalTexture) m.extensions[EXT].clearcoatNormalTexture = { index: m.normalTexture.index }; }, appliesTo: (p) => p.property === "baseNormal"
    },
    { id: "ignores-clearcoatNormal-scale", description: "clearcoatNormalTexture.scale ignored (treated as 1)", covers: [`${EXT}/clearcoatNormalTexture`], rewrite: dropScale(EXT, "clearcoatNormalTexture"), appliesTo: (p) => p.property === "normal" && p.variant === "b" }
  ]
}));
