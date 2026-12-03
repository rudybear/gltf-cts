/**
 * Material_AlphaEdge (material.alphaEdge): the edges of alpha coverage that material.alphaMode steps around (spec audit G51, G56, G57, G58, G59).
 * Specification.adoc line numbers of the local copy.
 *
 *   cutoff-equal     l.2940  MASK: alpha GREATER THAN OR EQUAL to the cutoff is opaque. Keepers sit exactly ON the cutoff (factor alpha 0.5 with cutoff 0.5; texture alpha 255 = 1.0
 *                            with cutoff 1.0), the discarder is just below (0.499, cutoff 0.5). A viewer with a strict `>` discards both keepers and shows the red X behind.
 *   cutoff-extremes  l.2945  a cutoff above 1.0 makes the material fully transparent (alpha 1, cutoff 1.5: discarder; a cutoff clamped to 1 keeps it), and `alphaCutoff: 0` is a
 *                            real value (alpha 0 is kept; a viewer that reads 0 as "unset" uses the 0.5 default and discards the keeper).
 *   cutoff-ignored   l.2940  "The alphaCutoff property is ignored for other modes": OPAQUE with alpha 0.2 and cutoff 0.9 stays opaque, BLEND with alpha 0.9 and cutoff 0.95 blends
 *                            (a viewer that applies the cutoff in those modes discards the plate).
 *   alpha-linear     l.2715  the alpha channel of baseColorTexture is LINEAR (only RGB is sRGB-encoded): texel alpha 128 against cutoff 0.35 (0.50 linear, 0.22 if decoded as sRGB),
 *                            texel alpha 160 against cutoff 0.5 (0.63 linear, 0.35 decoded).
 *   blend-product    l.2932  BLEND alpha = baseColorFactor.a x texture alpha x COLOR_0 alpha, all three at once: a keeper with every source at 1, and three discarders each with exactly
 *                            ONE source at 0 (the product is 0 although the other two are 1: a viewer that drops that source shows the red X plate).
 * Every cell is a row of regions; a region is a glyph plate in front (layer 2, the material under test) over a plate behind (layer 1):
 *   keeper      front GREEN check (kept by the correct reading), red X behind: discarding it shows RED.
 *   discarder   front RED X (removed by the correct reading), green check behind: keeping it shows RED.
 * The "over" operator itself (a 50% mix) cannot be judged by colour class (the blend space and the framebuffer encoding differ by engine); only the 0 / 1 / 0.9 ends are tested.
 * Mutants are JSON rewrites of the material, texture alpha or COLOR_0 as the broken viewer reads them; `outcome` is the CPU model.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { srgbToLinear } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { mapSlotImages } from "./rewrite";
import { FULL_UV, FLAT_POINTS, LINEAR_CLAMP, plateArt } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

type Mode = "OPAQUE" | "MASK" | "BLEND";
interface Region {
  keeper: boolean;
  mode: Mode;
  /** alphaCutoff as written in the JSON (undefined: omitted). */
  cutoff?: number;
  /** baseColorFactor alpha. */
  f: number;
  /** texture alpha, 0..255. */
  t8: number;
  /** COLOR_0 VEC4 alpha (undefined: no COLOR_0). */
  v?: number;
}
const R = (keeper: boolean, mode: Mode, f: number, t8: number, o: { cutoff?: number; v?: number } = {}): Region => ({ keeper, mode, f, t8, ...o });

export const CASES: Record<string, Region[]> = {
  "cutoff-equal": [R(true, "MASK", 0.5, 255, { cutoff: 0.5 }), R(true, "MASK", 1, 255, { cutoff: 1 }), R(false, "MASK", 0.499, 255, { cutoff: 0.5 })],
  "cutoff-extremes": [R(false, "MASK", 1, 255, { cutoff: 1.5 }), R(true, "MASK", 0, 255, { cutoff: 0 })],
  "cutoff-ignored": [R(true, "OPAQUE", 0.2, 255, { cutoff: 0.9 }), R(true, "BLEND", 1, 230, { cutoff: 0.95 })],
  "alpha-linear": [R(true, "MASK", 1, 128, { cutoff: 0.35 }), R(true, "MASK", 1, 160, { cutoff: 0.5 })],
  "blend-product": [R(true, "BLEND", 1, 255, { v: 1 }), R(false, "BLEND", 0, 255, { v: 1 }), R(false, "BLEND", 1, 0, { v: 1 }), R(false, "BLEND", 1, 255, { v: 0 })]
};
export const CASE_NAMES = Object.keys(CASES);

/* ---------- the CPU model: what a (broken) viewer does with a region ---------- */
type ViewerId =
  | "correct" | "strict-greater" | "cutoff-clamped" | "zero-cutoff-as-default" | "cutoff-in-opaque" | "cutoff-in-blend" | "alpha-srgb-decoded"
  | "ignores-factor-alpha" | "ignores-texture-alpha" | "ignores-vertex-alpha" | "blend-as-opaque";
/** The colour class of a region: front plate visible (green keeper / red discarder), behind visible, or a mix. */
export function outcome(r: Region, v: ViewerId): Colour {
  let mode = r.mode;
  let cutoff = r.cutoff ?? 0.5;
  if (v === "cutoff-in-opaque" && mode === "OPAQUE") mode = "MASK";
  if (v === "cutoff-in-blend" && mode === "BLEND") mode = "MASK";
  if (v === "blend-as-opaque" && mode === "BLEND") mode = "OPAQUE";
  if (v === "cutoff-clamped") cutoff = Math.min(1, cutoff);
  if (v === "zero-cutoff-as-default" && r.cutoff === 0) cutoff = 0.5;
  const t = v === "alpha-srgb-decoded" ? srgbToLinear(r.t8) : r.t8 / 255;
  const a = (v === "ignores-factor-alpha" ? 1 : r.f) * (v === "ignores-texture-alpha" ? 1 : t) * (v === "ignores-vertex-alpha" || r.v === undefined ? 1 : r.v);
  let front: boolean | "mix";
  if (mode === "OPAQUE") front = true;
  else if (mode === "MASK") front = v === "strict-greater" ? a > cutoff : a >= cutoff;
  else front = a >= 0.85 ? true : a <= 0.05 ? false : "mix";
  if (front === "mix") return "other";
  return (front === r.keeper ? "green" : "red") as Colour;
}
const cols = (p: Params, v: ViewerId): Colour[] => CASES[String(p.case)].map((r) => outcome(r, v));
const effective = (v: ViewerId, only?: string[]) => (p: Params): boolean => (!only || only.includes(String(p.case))) && cols(p, v).some((c) => c !== "green");

/* ---------- mutant rewrites ---------- */
const fronts = (j: GltfJson): GltfJson[] => (j.materials ?? []).filter((m: GltfJson) => String(m.name).startsWith("front."));
const edit = (fn: (m: GltfJson) => void) => (j: GltfJson): void => fronts(j).forEach(fn);
const rewriteOf: Record<Exclude<ViewerId, "correct">, (j: GltfJson) => void> = {
  "strict-greater": edit((m) => { if (m.alphaMode === "MASK") m.alphaCutoff = (m.alphaCutoff ?? 0.5) + 0.001; }),
  "cutoff-clamped": edit((m) => { if (m.alphaCutoff > 1) m.alphaCutoff = 1; }),
  "zero-cutoff-as-default": edit((m) => { if (m.alphaCutoff === 0) delete m.alphaCutoff; }),
  "cutoff-in-opaque": edit((m) => { if (m.alphaMode === undefined && m.alphaCutoff !== undefined) m.alphaMode = "MASK"; }),
  "cutoff-in-blend": edit((m) => { if (m.alphaMode === "BLEND" && m.alphaCutoff !== undefined) m.alphaMode = "MASK"; }),
  "alpha-srgb-decoded": (j) => mapSlotImages(j, "baseColor", (t) => [t[0], t[1], t[2], Math.round(srgbToLinear(t[3]) * 255)], fronts(j).map((m) => m.name)),
  "ignores-factor-alpha": edit((m) => { const f = m.pbrMetallicRoughness.baseColorFactor; if (f) f[3] = 1; }),
  "ignores-texture-alpha": (j) => mapSlotImages(j, "baseColor", (t) => [t[0], t[1], t[2], 255], fronts(j).map((m) => m.name)),
  "ignores-vertex-alpha": (j) => {
    for (const mesh of j.meshes ?? []) if (String(mesh.name).startsWith("front.")) for (const pr of mesh.primitives) delete pr.attributes.COLOR_0;
  },
  "blend-as-opaque": edit((m) => { if (m.alphaMode === "BLEND") delete m.alphaMode; })
};
const spec: { id: Exclude<ViewerId, "correct">; description: string; covers: string[]; only?: string[] }[] = [
  { id: "strict-greater", description: "MASK keeps alpha strictly GREATER than the cutoff (alpha equal to the cutoff is discarded)", covers: ["behaviour.alpha-cutoff-equal-keeps", "material.alphaCutoff"], only: ["cutoff-equal"] },
  { id: "cutoff-clamped", description: "the cutoff is clamped to 1.0 (alpha 1 with cutoff 1.5 is kept)", covers: ["behaviour.alpha-cutoff-above-one", "material.alphaCutoff"], only: ["cutoff-extremes"] },
  { id: "zero-cutoff-as-default", description: "alphaCutoff 0 is read as \"unset\" and the 0.5 default is used (JavaScript truthiness)", covers: ["behaviour.alpha-cutoff-zero", "material.alphaCutoff"], only: ["cutoff-extremes"] },
  { id: "cutoff-in-opaque", description: "alphaCutoff is applied although the mode is OPAQUE", covers: ["behaviour.alpha-cutoff-ignored-outside-mask", "material.alphaMode=OPAQUE"], only: ["cutoff-ignored"] },
  { id: "cutoff-in-blend", description: "alphaCutoff is applied although the mode is BLEND (the plate is cut instead of blended)", covers: ["behaviour.alpha-cutoff-ignored-outside-mask", "material.alphaMode=BLEND"], only: ["cutoff-ignored"] },
  { id: "alpha-srgb-decoded", description: "the baseColorTexture alpha channel is sRGB-decoded like RGB (it is linear)", covers: ["behaviour.base-alpha-linear"], only: ["alpha-linear"] },
  { id: "ignores-factor-alpha", description: "baseColorFactor alpha is ignored in the alpha product", covers: ["behaviour.alpha-source-product", "material.pbrMetallicRoughness.baseColorFactor"], only: ["blend-product"] },
  { id: "ignores-texture-alpha", description: "the baseColorTexture alpha is ignored in the alpha product", covers: ["behaviour.alpha-source-product", "material.pbrMetallicRoughness.baseColorTexture"], only: ["blend-product"] },
  { id: "ignores-vertex-alpha", description: "the COLOR_0 alpha is ignored in the alpha product", covers: ["behaviour.alpha-source-product", "mesh.primitive.attributes=COLOR_0"], only: ["blend-product"] },
  { id: "blend-as-opaque", description: "BLEND is rendered OPAQUE", covers: ["material.alphaMode=BLEND"], only: ["blend-product"] }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (effective(s.id, s.only)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: effective(s.id, s.only),
  rewrite: (j) => rewriteOf[s.id](j)
}));

const SIZE_H = 0.43;
const Y = 0.05;

export const materialAlphaEdge: FeatureModule = registerFeature({
  id: "material.alphaEdge",
  group: "Material_AlphaEdge",
  summary: "Edges of alpha coverage: MASK alpha equal to the cutoff is kept, a cutoff above 1 or equal to 0, the cutoff ignored outside MASK, the linear texture alpha, and the BLEND alpha product of factor, texture and COLOR_0 with one source at zero.",
  axes: [{ name: "case", values: CASE_NAMES }],
  oracle: "reveal",
  covers: [
    "material.alphaMode=MASK", "material.alphaMode=BLEND", "material.alphaMode=OPAQUE", "material.alphaCutoff", "behaviour.alpha-source-product",
    "behaviour.alpha-cutoff-equal-keeps", "behaviour.alpha-cutoff-above-one", "behaviour.alpha-cutoff-zero", "behaviour.alpha-cutoff-ignored-outside-mask", "behaviour.base-alpha-linear",
    "material.pbrMetallicRoughness.baseColorFactor", "material.pbrMetallicRoughness.baseColorTexture", "mesh.primitive.attributes=COLOR_0"
  ],
  coverWhere: {
    "material.alphaMode=MASK": { case: ["cutoff-equal", "cutoff-extremes", "alpha-linear"] },
    "material.alphaMode=BLEND": { case: ["cutoff-ignored", "blend-product"] },
    "material.alphaMode=OPAQUE": { case: ["cutoff-ignored"] },
    "material.alphaCutoff": { case: ["cutoff-equal", "cutoff-extremes", "cutoff-ignored", "alpha-linear"] },
    "behaviour.alpha-source-product": { case: ["blend-product"] },
    "behaviour.alpha-cutoff-equal-keeps": { case: ["cutoff-equal"] },
    "behaviour.alpha-cutoff-above-one": { case: ["cutoff-extremes"] },
    "behaviour.alpha-cutoff-zero": { case: ["cutoff-extremes"] },
    "behaviour.alpha-cutoff-ignored-outside-mask": { case: ["cutoff-ignored"] },
    "behaviour.base-alpha-linear": { case: ["alpha-linear"] },
    "material.pbrMetallicRoughness.baseColorFactor": { case: ["blend-product"] },
    "material.pbrMetallicRoughness.baseColorTexture": { case: ["blend-product", "alpha-linear"] },
    "mesh.primitive.attributes=COLOR_0": { case: ["blend-product"] }
  },
  coverNotes: {
    "behaviour.alpha-source-product": "the keeper (all three sources 1) and one discarder per source (that source 0, the others 1); a 50% mix is not judged (blend space differs by engine)",
    "behaviour.alpha-cutoff-ignored-outside-mask": "the BLEND region sits at alpha 0.9 over a red X plate: blended it reads green; cut by a 0.95 cutoff it shows the red plate"
  },
  mutants,
  build(p, cell) {
    const regions = CASES[String(p.case)];
    const n = regions.length;
    const slot = 0.92 / n;
    const size: [number, number] = [Math.round((slot - 0.03) * 1e4) / 1e4, SIZE_H];
    regions.forEach((r, i) => {
      const center: [number, number] = [Math.round((-0.46 + slot * (i + 0.5)) * 1e4) / 1e4, Y];
      const frontKind = r.keeper ? "check" : "cross";
      const backKind = r.keeper ? "cross" : "check";
      const front: MatSpec = {
        name: `front.${i}`,
        baseTex: { img: { name: `plate_${frontKind}_a${r.t8}`, image: plateArt(frontKind, 64, r.t8) }, sampler: LINEAR_CLAMP }
      };
      if (r.mode !== "OPAQUE") front.alphaMode = r.mode;
      if (r.cutoff !== undefined) front.alphaCutoff = r.cutoff;
      if (r.f !== 1) front.baseColorFactor = [1, 1, 1, r.f];
      addMaterialQuad(cell, {
        name: `back.${i}`, center, size, layer: 1, uv0: FULL_UV,
        material: { name: `back.${backKind}`, baseTex: { img: { name: `plate_${backKind}`, image: plateArt(backKind) }, sampler: LINEAR_CLAMP } }
      });
      addMaterialQuad(cell, { name: `front.${i}`, center, size, layer: 2, material: front, uv0: FULL_UV, ...(r.v !== undefined ? { color0: [1, 1, 1, r.v] } : {}) });
      cell.addMarker({ id: `${r.keeper ? "keeper" : "discarder"}.${i}`, oracle: "reveal", box: cell.boxOf(center, size, 2), expected: "green", samplePoints: FLAT_POINTS, sim: { region: i } });
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const v = (viewer.viewer as ViewerId | undefined) ?? "correct";
    const regions = CASES[String(viewer.case)];
    return markers.map((m) => FLAT_POINTS.map(() => outcome(regions[(m.sim as { region: number }).region], v)));
  }
});
