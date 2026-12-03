/**
 * KHR_materials_anisotropy (ratified). Spec: /KHR_materials_anisotropy/README.md (line numbers are that file's).
 *
 * Group Material_Anisotropy, "env" staging: a brushed-metal sphere (metallic 1, roughness 0.15) with NORMAL and TANGENT (l.76-78; the tangent runs
 * around the sphere's Y axis). The environment is banded by elevation, so only a highlight stretched ALONG Y (vertical) changes the HOT band:
 * every swatch therefore rotates the direction by 90 degrees (default direction is the tangent, l.74; rotation is counter-clockwise from it, l.68).
 *
 *   presence  a  differ  strength 1 / rotation pi/2 vs the plain metal (l.90: alpha_t = mix(alpha, 1, strength^2)).
 *   zero      a  same    strength 0 (the default) with rotation pi/2 and a full texture vs the plain metal.
 *   rotation  a  same    anisotropyRotation pi/2 (no texture; direction = tangent turned 90 degrees) vs texture direction (0, 1) (texel R 0.5, G 1; l.82-84).
 *             b  same    texture direction (1, 0) + rotation pi/2 vs texture direction (0, 1): "additional rotation to the vectors in the texture" (l.68).
 *   strength  a  same    factor 0.5 x texture.B 0.4 (direction texel pointing along Y; R is a decoy for B) vs strength 0.2 with rotation pi/2 (l.67, l.84).
 *   texCoord  a  same    anisotropyTexture through TEXCOORD_1 (the decoy texel on TEXCOORD_0 points horizontally, which the banded environment hides).
 * GAP: an ignored strength factor or a strength read from the wrong channel changes the highlight by less than the pair tolerance (three.js, 0.2 vs 0.4),
 * so the `strength` pair has no mutant of its own. Status: pairs prove direction / rotation / strength decoding and presence, not the anisotropic GGX lobe (l.102-108). Mutants: rotation / texture /
 * strength ignored, direction channels swapped, texCoord ignored.
 */
import { registerFeature } from "../registry";
import { cover, khrModule, dropProperty, ignoreTexCoord, mapTexture, setProperty, slot, dq, type Design, type Mat } from "./common";

const EXT = "KHR_materials_anisotropy";
const BASE: Mat["base"] = { baseColorFactor: [0.08, 0.08, 0.08, 1], metallicFactor: 1, roughnessFactor: 0.15 };
const mat = (an?: Record<string, unknown>): Mat => ({ base: BASE, ...(an ? { ext: { [EXT]: an } } : {}) });
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });
const HALF_PI = r(Math.PI / 2);
function r(x: number): number { return Math.round(x * 1e6) / 1e6; }
const px = (R: number, G: number, B: number): [number, number, number, number] => [R, G, B, 255];
const VERT = px(128, 255, 255); // direction (0, 1), strength 1
const HORZ = px(255, 128, 255); // direction (1, 0), strength 1

export const anisotropy = registerFeature(khrModule({
  id: "khr.anisotropy",
  group: "Material_Anisotropy",
  summary: "KHR_materials_anisotropy under the softbox environment: strength (factor x texture B), rotation, texture direction (R, G), texCoord, as pairs against equivalent factors or the plain metal.",
  extensions: [EXT],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat({ anisotropyStrength: 1, anisotropyRotation: HALF_PI })) },
    zero: { variants: ["a"], design: () => pair("same", mat(), mat({ anisotropyStrength: 0, anisotropyRotation: HALF_PI, anisotropyTexture: slot("aniso_full", HORZ, HORZ) })) },
    rotation: {
      variants: ["a", "b"],
      design: (v) => v === "a"
        ? pair("same", mat({ anisotropyStrength: 1, anisotropyTexture: slot("aniso_vert", VERT, VERT) }), mat({ anisotropyStrength: 1, anisotropyRotation: HALF_PI }))
        : pair("same", mat({ anisotropyStrength: 1, anisotropyTexture: slot("aniso_vert", VERT, VERT) }), mat({ anisotropyStrength: 1, anisotropyRotation: HALF_PI, anisotropyTexture: slot("aniso_horz", HORZ, HORZ) }))
    },
    strength: {
      variants: ["a"],
      design: () => pair("same", mat({ anisotropyStrength: dq(51), anisotropyRotation: HALF_PI }),
        mat({ anisotropyStrength: 0.5, anisotropyTexture: slot("aniso_str", px(140, 255, 102), px(140, 255, 102)) }))
    },
    texCoord: {
      variants: ["a"],
      design: () => pair("same", mat({ anisotropyStrength: 1, anisotropyRotation: HALF_PI }), mat({ anisotropyStrength: 1, anisotropyTexture: slot("aniso_uv1", HORZ, VERT, 1) }))
    }
  },
  covers: [
    ...cover(EXT, "anisotropyStrength", "anisotropyRotation", "anisotropyTexture"),
    `${EXT}/behaviour.strength-raises-directional-roughness`, `${EXT}/behaviour.default-direction-is-tangent`, `${EXT}/behaviour.rotation-ccw-from-tangent`,
    `${EXT}/behaviour.texture-rg-direction-b-strength`, `${EXT}/behaviour.strength-factor-times-texture-b`
  ],
  coverWhere: {
    [`${EXT}/anisotropyStrength`]: { property: ["presence", "zero", "strength"] },
    [`${EXT}/anisotropyRotation`]: { property: ["presence", "rotation"] },
    [`${EXT}/anisotropyTexture`]: { property: ["zero", "rotation", "strength", "texCoord"] },
    [`${EXT}/behaviour.strength-raises-directional-roughness`]: { property: ["presence", "zero"] },
    [`${EXT}/behaviour.default-direction-is-tangent`]: { property: ["rotation"], variant: ["a"] },
    [`${EXT}/behaviour.rotation-ccw-from-tangent`]: { property: ["rotation"] },
    [`${EXT}/behaviour.texture-rg-direction-b-strength`]: { property: ["rotation", "texCoord"] },
    [`${EXT}/behaviour.strength-factor-times-texture-b`]: { property: ["strength"] }
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_anisotropy ignored", covers: [`${EXT}/anisotropyStrength`, `${EXT}/behaviour.strength-raises-directional-roughness`], rewrite: (j) => { for (const m of j.materials ?? []) if (m.extensions) delete m.extensions[EXT]; }, appliesTo: (p) => p.property === "presence" },
    { id: "ignores-anisotropyStrength", description: "anisotropyStrength ignored (treated as 1)", covers: [`${EXT}/anisotropyStrength`, `${EXT}/behaviour.strength-factor-times-texture-b`, `${EXT}/behaviour.strength-raises-directional-roughness`], rewrite: setProperty(EXT, "anisotropyStrength", 1, "test"), appliesTo: (p) => p.property === "zero" },
    { id: "ignores-anisotropyRotation", description: "anisotropyRotation ignored", covers: [`${EXT}/anisotropyRotation`, `${EXT}/behaviour.rotation-ccw-from-tangent`], rewrite: setProperty(EXT, "anisotropyRotation", 0), appliesTo: (p) => p.property === "rotation" || p.property === "presence" },
    { id: "ignores-anisotropyTexture", description: "anisotropyTexture ignored (tangent direction, full strength texture factor)", covers: [`${EXT}/anisotropyTexture`, `${EXT}/behaviour.texture-rg-direction-b-strength`], rewrite: dropProperty(EXT, "anisotropyTexture"), appliesTo: (p) => p.property === "rotation" || p.property === "strength" || p.property === "texCoord" },
    { id: "anisotropy-swaps-R-G", description: "anisotropyTexture direction read with R and G swapped", covers: [`${EXT}/anisotropyTexture`, `${EXT}/behaviour.texture-rg-direction-b-strength`], rewrite: mapTexture(EXT, "anisotropyTexture", (t) => [t[1], t[0], t[2], t[3]]), appliesTo: (p) => p.property === "rotation" && p.variant === "a" },
    { id: "ignores-texCoord-anisotropy", description: "anisotropyTexture.texCoord ignored", covers: [`${EXT}/anisotropyTexture`], rewrite: ignoreTexCoord(EXT, "anisotropyTexture"), appliesTo: (p) => p.property === "texCoord" }
  ]
}));
