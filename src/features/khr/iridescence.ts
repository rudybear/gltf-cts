/**
 * KHR_materials_iridescence (ratified). Spec: /KHR_materials_iridescence/README.md (line numbers are that file's).
 *
 * Group Material_Iridescence, "env" staging: a glossy dark metal sphere, HOT band compared. The thin film replaces the specular
 * Fresnel (l.139-151) with a hue that depends on film thickness (l.80-84, l.90-101), so the softbox reflection is coloured.
 * Thickness (nm) = mix(iridescenceThicknessMinimum, Maximum, thicknessTexture.g) (l.83); without a texture it is the maximum (l.88);
 * minimum MAY exceed maximum (l.86). Strength = iridescenceFactor x iridescenceTexture.r (l.74).
 *
 *   presence   a  differ  iridescenceFactor 1 vs no extension.
 *   zero       a  same    iridescenceFactor 0 (l.77: no effect) with full textures vs no extension.
 *   factor     a  same    factor 0.5 x texture.R 0.2 vs factor 0.1 (R is the channel; G/B decoys), film thickness 400 nm.
 *   thickness  a  same    maximum 175 nm, no texture (l.88) vs min 100 / max 400 with texture.G = 0.25 (mix = 175). R / B decoys.
 *              b  same    min 400 > max 100 with texture.G = 0.75 (mix = 175) vs maximum 175 without texture: min above max (l.86).
 *   ior        a  differ  iridescenceIor 1.3 (default) vs 2.0 (l.65, l.108: the film's own IOR changes the colour).
 *   texCoord   a/b same   iridescenceTexture (a) / iridescenceThicknessTexture (b) through TEXCOORD_1.
 * Status: pairs / mustDiffer prove decoding and presence, not the Belcour-Barla Fresnel. Mutants: extension / factor / textures ignored, wrong
 * channel, min and max swapped, iridescenceIor ignored (dropped), texCoord ignored.
 */
import { registerFeature } from "../registry";
import { cover, DIELECTRIC, dropExtension, dropProperty, ignoreTexCoord, khrModule, mapTexture, dq, setProperty, slot, type Design, type Mat } from "./common";
import type { GltfJson } from "../types";

const EXT = "KHR_materials_iridescence";
const IOR = "KHR_materials_ior";
const SPEC = "KHR_materials_specular";
const DBASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.15 };
const dmat = (ext?: Record<string, Record<string, unknown>>): Mat => ({ base: DBASE, ...(ext ? { ext } : {}) });
const BASE: Mat["base"] = { baseColorFactor: [0.1, 0.1, 0.1, 1], metallicFactor: 1, roughnessFactor: 0.15 };
const mat = (ir?: Record<string, unknown>): Mat => ({ base: BASE, ...(ir ? { ext: { [EXT]: ir } } : {}) });
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });
const T = { iridescenceThicknessMaximum: 400 };
const flat175 = { iridescenceFactor: 1, iridescenceThicknessMaximum: 175 }; // no texture: thickness = maximum (l.88)
const px = (r: number, g: number, b: number): [number, number, number, number] => [r, g, b, 255];

export const iridescence = registerFeature(khrModule({
  id: "khr.iridescence",
  group: "Material_Iridescence",
  summary: "KHR_materials_iridescence under the softbox environment: factor (x texture R), film thickness (min/max x texture G, min above max), film IOR, texCoord, as pairs against equivalent factors or the plain material.",
  extensions: [EXT, IOR, SPEC],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ iridescenceFactor: 1 })) },
    // l.115-153: the thin film replaces the Fresnel of the DIELECTRIC as well (the cells above are metal)
    dielectric: { variants: ["a"], design: () => pair("differ", dmat(), dmat({ [EXT]: { iridescenceFactor: 1, ...T } })) },
    // l.155-157: the film sits on the base IOR (KHR_materials_ior) and the dielectric term follows KHR_materials_specular
    base: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("differ", dmat({ [EXT]: { iridescenceFactor: 1, ...T } }), dmat({ [EXT]: { iridescenceFactor: 1, ...T }, [IOR]: { ior: 2.4 } }))
        : pair("differ", dmat({ [EXT]: { iridescenceFactor: 1, ...T } }), dmat({ [EXT]: { iridescenceFactor: 1, ...T }, [SPEC]: { specularColorFactor: [0, 0, 0] } }))
    },
    zero: { variants: ["a"], design: () => pair("same", mat(), mat({ iridescenceFactor: 0, iridescenceTexture: slot("irid_full", px(255, 255, 255), px(255, 255, 255)) })) },
    factor: {
      variants: ["a"],
      design: () => pair("same", mat({ iridescenceFactor: dq(51) * 0.5, ...T }), mat({ iridescenceFactor: 0.5, ...T, iridescenceTexture: slot("irid_r", px(51, 255, 255), px(51, 255, 255)) }))
    },
    thickness: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat(flat175), mat({ iridescenceFactor: 1, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400, iridescenceThicknessTexture: slot("irid_t", px(255, 64, 255), px(255, 64, 255)) }))
        : pair("same", mat(flat175), mat({ iridescenceFactor: 1, iridescenceThicknessMinimum: 400, iridescenceThicknessMaximum: 100, iridescenceThicknessTexture: slot("irid_t_rev", px(0, 191, 0), px(0, 191, 0)) }))
    },
    ior: { variants: ["a"], design: () => pair("differ", mat({ iridescenceFactor: 1, ...T }), mat({ iridescenceFactor: 1, iridescenceIor: 2.0, ...T })) },
    texCoord: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ iridescenceFactor: 1, ...T }), mat({ iridescenceFactor: 1, ...T, iridescenceTexture: slot("irid_uv1", px(0, 0, 0), px(255, 0, 0), 1) }))
        : pair("same", mat(flat175), mat({ iridescenceFactor: 1, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400, iridescenceThicknessTexture: slot("irid_t_uv1", px(0, 255, 0), px(0, 64, 0), 1) }))
    }
  },
  covers: [
    ...cover(EXT, "iridescenceFactor", "iridescenceTexture", "iridescenceIor", "iridescenceThicknessMinimum", "iridescenceThicknessMaximum", "iridescenceThicknessTexture"),
    `${EXT}/behaviour.zero-factor-no-effect`, `${EXT}/behaviour.intensity-factor-times-texture-r`, `${EXT}/behaviour.thickness-interpolated-min-max`, `${EXT}/behaviour.thinfilm-ior-independent`,
    `${EXT}/behaviour.no-thickness-texture-uses-maximum`, `${EXT}/behaviour.replaces-metal-and-dielectric-fresnel`, `${EXT}/behaviour.uses-ior-and-specular`
  ],
  coverWhere: {
    [`${EXT}/iridescenceFactor`]: { property: ["presence", "zero", "factor", "ior"] },
    [`${EXT}/iridescenceTexture`]: { property: ["zero", "factor", "texCoord"], variant: ["a"] },
    [`${EXT}/iridescenceIor`]: { property: ["ior"] },
    [`${EXT}/iridescenceThicknessMinimum`]: { property: ["thickness"] },
    [`${EXT}/iridescenceThicknessMaximum`]: { property: ["thickness"] },
    [`${EXT}/iridescenceThicknessTexture`]: { property: ["thickness", "texCoord"], variant: ["a", "b"] },
    [`${EXT}/behaviour.zero-factor-no-effect`]: { property: ["zero"] },
    [`${EXT}/behaviour.intensity-factor-times-texture-r`]: { property: ["factor"] },
    [`${EXT}/behaviour.thickness-interpolated-min-max`]: { property: ["thickness"] },
    [`${EXT}/behaviour.thinfilm-ior-independent`]: { property: ["ior"] },
    [`${EXT}/behaviour.no-thickness-texture-uses-maximum`]: { property: ["thickness"] },
    [`${EXT}/behaviour.replaces-metal-and-dielectric-fresnel`]: { property: ["presence", "dielectric"] },
    [`${EXT}/behaviour.uses-ior-and-specular`]: { property: ["base"] }
  },
  coverNotes: {
    [`${EXT}/behaviour.no-thickness-texture-uses-maximum`]: "the reference swatch has no thickness texture (min 100 default, max 175): it must equal the textured swatch whose mix is 175 nm",
    [`${EXT}/behaviour.uses-ior-and-specular`]: "mustDiffer: the iridescent dielectric must react to a base ior / specularFactor; the Belcour-Barla dependence is not measured"
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_iridescence ignored", covers: [`${EXT}/iridescenceFactor`, `${EXT}/behaviour.replaces-metal-and-dielectric-fresnel`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" },
    { id: "ignores-extension-dielectric", description: "KHR_materials_iridescence ignored on a dielectric (the film only replaces the metal Fresnel)", covers: [`${EXT}/behaviour.replaces-metal-and-dielectric-fresnel`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "dielectric" },
    { id: "film-ignores-base-ior", description: "the film ignores KHR_materials_ior of the base", covers: [`${EXT}/behaviour.uses-ior-and-specular`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[IOR]; }, appliesTo: (p) => p.property === "base" && p.variant === "a" },
    { id: "film-ignores-specular", description: "the iridescent dielectric ignores KHR_materials_specular", covers: [`${EXT}/behaviour.uses-ior-and-specular`], rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[SPEC]; }, appliesTo: (p) => p.property === "base" && p.variant === "b" },
    {
      id: "no-texture-uses-minimum", description: "without an iridescenceThicknessTexture the film gets the MINIMUM thickness instead of the maximum", covers: [`${EXT}/behaviour.no-thickness-texture-uses-maximum`],
      rewrite: (j: GltfJson) => { for (const m of j.materials ?? []) { const e = m.extensions?.[EXT]; if (e && !e.iridescenceThicknessTexture) e.iridescenceThicknessMaximum = e.iridescenceThicknessMinimum ?? 100; } }, appliesTo: (p) => p.property === "thickness"
    },
    { id: "ignores-iridescenceFactor", description: "iridescenceFactor ignored (treated as 1)", covers: [`${EXT}/iridescenceFactor`, `${EXT}/behaviour.zero-factor-no-effect`, `${EXT}/behaviour.intensity-factor-times-texture-r`], rewrite: setProperty(EXT, "iridescenceFactor", 1), appliesTo: (p) => p.property === "zero" || p.property === "factor" },
    { id: "ignores-iridescenceTexture", description: "iridescenceTexture ignored", covers: [`${EXT}/iridescenceTexture`, `${EXT}/behaviour.intensity-factor-times-texture-r`], rewrite: dropProperty(EXT, "iridescenceTexture"), appliesTo: (p) => p.property === "factor" },
    { id: "iridescence-reads-G", description: "iridescenceTexture read from the G channel instead of R", covers: [`${EXT}/iridescenceTexture`], rewrite: mapTexture(EXT, "iridescenceTexture", (t) => [t[1], t[1], t[1], t[3]]), appliesTo: (p) => p.property === "factor" },
    { id: "ignores-thicknessTexture", description: "iridescenceThicknessTexture ignored (thickness = maximum)", covers: [`${EXT}/iridescenceThicknessTexture`, `${EXT}/behaviour.thickness-interpolated-min-max`], rewrite: dropProperty(EXT, "iridescenceThicknessTexture"), appliesTo: (p) => p.property === "thickness" || (p.property === "texCoord" && p.variant === "b") },
    { id: "thickness-reads-R", description: "iridescenceThicknessTexture read from the R channel instead of G", covers: [`${EXT}/iridescenceThicknessTexture`], rewrite: mapTexture(EXT, "iridescenceThicknessTexture", (t) => [t[0], t[0], t[0], t[3]]), appliesTo: (p) => p.property === "thickness" && p.variant === "a" },
    { id: "thickness-min-max-swapped", description: "minimum and maximum thickness swapped", covers: [`${EXT}/iridescenceThicknessMinimum`, `${EXT}/iridescenceThicknessMaximum`, `${EXT}/behaviour.thickness-interpolated-min-max`], rewrite: (j) => { for (const m of j.materials ?? []) { const e = m.extensions?.[EXT]; if (e && (m.name === "test")) [e.iridescenceThicknessMinimum, e.iridescenceThicknessMaximum] = [e.iridescenceThicknessMaximum, e.iridescenceThicknessMinimum]; } }, appliesTo: (p) => p.property === "thickness" },
    { id: "ignores-iridescenceIor", description: "iridescenceIor ignored (default 1.3)", covers: [`${EXT}/iridescenceIor`, `${EXT}/behaviour.thinfilm-ior-independent`], rewrite: dropProperty(EXT, "iridescenceIor"), appliesTo: (p) => p.property === "ior" },
    { id: "ignores-texCoord-iridescence", description: "iridescenceTexture.texCoord ignored", covers: [`${EXT}/iridescenceTexture`], rewrite: ignoreTexCoord(EXT, "iridescenceTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "a" },
    { id: "ignores-texCoord-thickness", description: "iridescenceThicknessTexture.texCoord ignored", covers: [`${EXT}/iridescenceThicknessTexture`], rewrite: ignoreTexCoord(EXT, "iridescenceThicknessTexture"), appliesTo: (p) => p.property === "texCoord" && p.variant === "b" }
  ]
}));
