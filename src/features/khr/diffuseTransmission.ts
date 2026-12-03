/**
 * KHR_materials_diffuse_transmission (release candidate). Spec: /KHR_materials_diffuse_transmission/README.md (line numbers are that file's).
 *
 * Group Material_DiffuseTransmission, "furnace" staging (a uniform white environment). The extension moves a fraction of the diffuse reflection to a diffuse BTDF
 * coloured by diffuseTransmissionColor (l.201-212). Under a UNIFORM ambient light the light behind a plate equals the light in front of it, so a
 * plate with transmission t and colour C must look exactly like an opaque plate whose albedo is  (1 - t) baseColor + t C : that opaque plate is the
 * reference (left), no BRDF needed. Base colour is a mid grey (0.7); C is a green (0.15, 0.65, 0.25). A viewer that ignores the extension shows the
 * grey base instead of the mix.
 *
 *   factor   a  same  diffuseTransmissionFactor 1, colour C vs albedo C (l.77, l.84).    b  factor 0.5 vs the 50 % mix.
 *   texture  a  same  factor 1 x diffuseTransmissionTexture.A 0.5 (l.78, l.108, l.111; RGB are decoys) vs the 50 % mix.
 *   color    a  same  colour factor 1 x diffuseTransmissionColorTexture.rgb (sRGB, l.80, l.154) vs the decoded colour.
 *            b  same  colour factor 0.5 grey x the texture vs half the decoded colour.
 *   texCoord a  same  diffuseTransmissionTexture (a) / ColorTexture (b: variant b) through TEXCOORD_1.
 * Status: exact under the uniform staging, comparePair by kind (weak). Mutants: extension / factor / textures ignored, alpha read from G, colour
 * read as linear, R and B swapped, texCoord ignored.
 */
import { registerFeature } from "../registry";
import { asLinearRead, cover, lin3, dropExtension, dropProperty, ignoreTexCoord, khrModule, mapRgb, mapTexture, r6, setProperty, slot, texelOf, type Design, type Mat } from "./common";

const EXT = "KHR_materials_diffuse_transmission";
const B = 0.7;
const C: [number, number, number] = [0.15, 0.65, 0.25];
const plain = (rgb: readonly number[]): Mat => ({ base: { baseColorFactor: [r6(rgb[0]), r6(rgb[1]), r6(rgb[2]), 1], metallicFactor: 0, roughnessFactor: 1 } });
const dt = (e: Record<string, unknown>): Mat => ({ base: { baseColorFactor: [B, B, B, 1], metallicFactor: 0, roughnessFactor: 1 }, ext: { [EXT]: e } });
const pair = (ref: Mat, test: Mat): Design => ({ kind: "same", shape: "plate", region: "whole", ref, test });
const mix = (t: number): number[] => C.map((c) => t * c + (1 - t) * B);
const CT = texelOf(C);
const C2T = texelOf([0.3, 0.9, 0.5]);
const half = lin3(C2T).map((c) => c / 2);

export const diffuseTransmission = registerFeature(khrModule({
  id: "khr.diffuseTransmission",
  group: "Material_DiffuseTransmission",
  summary: "KHR_materials_diffuse_transmission under uniform ambient light: factor, texture (A), colour (factor x sRGB texture), texCoord, each against an opaque plate of the equivalent mixed albedo.",
  lighting: "furnace",
  extensions: [EXT],
  props: {
    factor: { variants: ["a", "b"], design: (v) => v === "a" ? pair(plain(C), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: C })) : pair(plain(mix(0.5)), dt({ diffuseTransmissionFactor: 0.5, diffuseTransmissionColorFactor: C })) },
    texture: { variants: ["a"], design: () => pair(plain(mix(128 / 255)), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: C, diffuseTransmissionTexture: slot("dt_a", [0, 0, 0, 128], [0, 0, 0, 128]) })) },
    color: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair(plain(C), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorTexture: slot("dt_color", CT, CT) }))
        : pair(plain(half), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0.5, 0.5, 0.5], diffuseTransmissionColorTexture: slot("dt_color2", C2T, C2T) }))
    },
    texCoord: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair(plain(C), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: C, diffuseTransmissionTexture: slot("dt_uv1", [0, 0, 0, 0], [0, 0, 0, 255], 1) }))
        : pair(plain(C), dt({ diffuseTransmissionFactor: 1, diffuseTransmissionColorTexture: slot("dt_color_uv1", [255, 255, 255, 255], CT, 1) }))
    }
  },
  covers: [
    ...cover(EXT, "diffuseTransmissionFactor", "diffuseTransmissionTexture", "diffuseTransmissionColorFactor", "diffuseTransmissionColorTexture"),
    `${EXT}/behaviour.factor-fraction-of-nonspecular`, `${EXT}/behaviour.factor-times-texture-alpha`, `${EXT}/behaviour.color-modulates-transmitted-light`,
    `${EXT}/behaviour.energy-moved-from-diffuse-reflection`
  ],
  coverWhere: {
    [`${EXT}/diffuseTransmissionFactor`]: { property: ["factor", "texture", "color", "texCoord"] },
    [`${EXT}/diffuseTransmissionTexture`]: { property: ["texture", "texCoord"], variant: ["a"] },
    [`${EXT}/diffuseTransmissionColorFactor`]: { property: ["factor", "texture", "color", "texCoord"] },
    [`${EXT}/diffuseTransmissionColorTexture`]: { property: ["color", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/behaviour.factor-fraction-of-nonspecular`]: { property: ["factor"] },
    [`${EXT}/behaviour.factor-times-texture-alpha`]: { property: ["texture"] },
    [`${EXT}/behaviour.color-modulates-transmitted-light`]: { property: ["color"] },
    [`${EXT}/behaviour.energy-moved-from-diffuse-reflection`]: { property: ["factor"], variant: ["b"] }
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_diffuse_transmission ignored", covers: [`${EXT}/diffuseTransmissionFactor`, `${EXT}/behaviour.factor-fraction-of-nonspecular`, `${EXT}/behaviour.energy-moved-from-diffuse-reflection`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "factor" },
    { id: "ignores-diffuseTransmissionFactor", description: "diffuseTransmissionFactor ignored (treated as 1)", covers: [`${EXT}/diffuseTransmissionFactor`, `${EXT}/behaviour.energy-moved-from-diffuse-reflection`], rewrite: setProperty(EXT, "diffuseTransmissionFactor", 1), appliesTo: (p) => p.property === "factor" && p.variant === "b" },
    { id: "ignores-diffuseTransmissionTexture", description: "diffuseTransmissionTexture ignored", covers: [`${EXT}/diffuseTransmissionTexture`, `${EXT}/behaviour.factor-times-texture-alpha`], rewrite: dropProperty(EXT, "diffuseTransmissionTexture"), appliesTo: (p) => p.property === "texture" },
    { id: "diffuseTransmission-reads-R", description: "diffuseTransmissionTexture read from the R channel instead of alpha", covers: [`${EXT}/diffuseTransmissionTexture`, `${EXT}/behaviour.factor-times-texture-alpha`], rewrite: mapTexture(EXT, "diffuseTransmissionTexture", (t) => [t[0], t[1], t[2], t[0]]), appliesTo: (p) => p.property === "texture" },
    { id: "ignores-colorTexture", description: "diffuseTransmissionColorTexture ignored", covers: [`${EXT}/diffuseTransmissionColorTexture`, `${EXT}/behaviour.color-modulates-transmitted-light`], rewrite: dropProperty(EXT, "diffuseTransmissionColorTexture"), appliesTo: (p) => p.property === "color" || (p.property === "texCoord" && p.variant === "b") },
    { id: "colorTexture-read-linear", description: "diffuseTransmissionColorTexture (sRGB) read as linear data", covers: [`${EXT}/diffuseTransmissionColorTexture`], rewrite: mapTexture(EXT, "diffuseTransmissionColorTexture", mapRgb(asLinearRead)), appliesTo: (p) => p.property === "color" },
    { id: "ignores-colorFactor", description: "diffuseTransmissionColorFactor ignored (white)", covers: [`${EXT}/diffuseTransmissionColorFactor`, `${EXT}/behaviour.color-modulates-transmitted-light`], rewrite: dropProperty(EXT, "diffuseTransmissionColorFactor"), appliesTo: (p) => p.property === "factor" || (p.property === "color" && p.variant === "b") },
    { id: "ignores-texCoord-dt", description: "diffuseTransmissionTexture.texCoord ignored", covers: [`${EXT}/diffuseTransmissionTexture`], rewrite: ignoreTexCoord(EXT, "diffuseTransmissionTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "a" },
    { id: "ignores-texCoord-dtColor", description: "diffuseTransmissionColorTexture.texCoord ignored", covers: [`${EXT}/diffuseTransmissionColorTexture`], rewrite: ignoreTexCoord(EXT, "diffuseTransmissionColorTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "b" }
  ]
}));
