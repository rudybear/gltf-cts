/**
 * Material_SlotDefaults (material.slotDefaults): two omitted-data / encoding rules the audit (G54, G25) found tested only around, not at.
 *   emissiveDefault      emissiveFactor DEFAULTS to (0, 0, 0), so an emissiveTexture alone has no effect (l.2808: "the emissiveFactor property has to be defined for the emissive
 *                        texture to have any effect"; a missing TEXTURE counts as 1.0, l.2789). material.emissive sets (1, 1, 1) explicitly and never exercises the default.
 *                        The plate is a lit GREEN base with a bright RED emissive texture (an X on red) and NO emissiveFactor: a correct viewer shows the green base; a viewer that
 *                        defaults the factor to 1 adds the red texture: (1, 0.35, 0.06) = RED. Mutant: emissiveFactor (1, 1, 1) written into the material.
 *   vertexColourLinear   COLOR_0 is linear and used as is (l.2705, Sample-Assets issues #68 / #69). A plate with COLOR_0 (0, 0.62, 0) and a dark-red emissive (0.2, 0, 0): linear
 *                        reading (0.2, 0.62, 0) = sRGB (124, 206, 0) = green class (G - R = 82); a viewer that sRGB-decodes COLOR_0 reads 0.34 for the green: (124, 160, 0), G - R = 36 is
 *                        NOT green. (A decode can only darken, so the failure is "not green" rather than red.) Mutant: the COLOR_0 data rewritten to its sRGB-decoded values.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { linearToSrgb8, srgbToLinear } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { FLAT_POINTS, FULL_UV, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { materialNamed, meshNamed, readFloats, writeFloats } from "./khr/uvCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

const BASE: [number, number, number] = [0, 0.35, 0.06]; // lit green plate (sRGB 0, 160, 70)
const VC = 0.62;
const TINT = 0.2;
const redTile = (): RGBAImage => glyphTile("cross", 64, [255, 0, 0, 255], [255, 170, 170, 255]);
const enc = (c: number[]): number[] => c.map((x) => linearToSrgb8(x));

type ViewerId = "correct" | "emissive-factor-defaults-to-one" | "vertex-colour-srgb-decoded";
export function colourOf(p: Params, v: ViewerId): Colour {
  if (p.case === "emissiveDefault") {
    const e = v === "emissive-factor-defaults-to-one" ? [1, 0, 0] : [0, 0, 0]; // texture = solid red (255, 0, 0) -> linear (1, 0, 0) x factor
    return classifyColour(enc([BASE[0] + e[0], BASE[1] + e[1], BASE[2] + e[2]])) as Colour;
  }
  const g = v === "vertex-colour-srgb-decoded" ? srgbToLinear(VC * 255) : VC;
  return classifyColour(enc([TINT, g, 0])) as Colour;
}
const applies = (id: ViewerId) => (p: Params): boolean => (id === "emissive-factor-defaults-to-one" ? p.case === "emissiveDefault" : p.case === "vertexColourLinear") && colourOf(p, id) !== "green";

const mutants: Mutant[] = [
  {
    id: "emissive-factor-defaults-to-one", covers: ["behaviour.emissive-factor-default-zero", "material.emissiveFactor"],
    description: "a missing emissiveFactor is treated as (1, 1, 1) instead of the default (0, 0, 0): the emissive texture shows",
    mutate: (p) => (applies("emissive-factor-defaults-to-one")(p) ? { ...p, viewer: "emissive-factor-defaults-to-one" } : p),
    appliesTo: applies("emissive-factor-defaults-to-one"),
    rewrite: (j) => { materialNamed(j, "plate")!.emissiveFactor = [1, 1, 1]; }
  },
  {
    id: "vertex-colour-srgb-decoded", covers: ["behaviour.vertex-color-linear"],
    description: "COLOR_0 is treated as sRGB-encoded and decoded to linear before it multiplies the base colour",
    mutate: (p) => (applies("vertex-colour-srgb-decoded")(p) ? { ...p, viewer: "vertex-colour-srgb-decoded" } : p),
    appliesTo: applies("vertex-colour-srgb-decoded"),
    rewrite: (j) => {
      const acc = meshNamed(j, "plate")!.primitives[0].attributes.COLOR_0;
      writeFloats(j, acc, readFloats(j, acc).map((x) => srgbToLinear(Math.round(x * 255))));
    }
  }
];

export const materialSlotDefaults: FeatureModule = registerFeature({
  id: "material.slotDefaults",
  group: "Material_SlotDefaults",
  summary: "emissiveFactor defaults to zero (an emissive texture alone does nothing) and COLOR_0 is linear (used as is): the wrong reading turns the green plate red / olive.",
  axes: [{ name: "case", values: ["emissiveDefault", "vertexColourLinear"] }],
  oracle: "reveal",
  covers: ["behaviour.emissive-factor-default-zero", "material.emissiveFactor", "material.emissiveTexture", "behaviour.vertex-color-linear", "behaviour.vertex-color-multiplication", "mesh.primitive.attributes=COLOR_0"],
  coverWhere: {
    "behaviour.emissive-factor-default-zero": { case: ["emissiveDefault"] },
    "material.emissiveFactor": { case: ["emissiveDefault"] },
    "material.emissiveTexture": { case: ["emissiveDefault"] },
    "behaviour.vertex-color-linear": { case: ["vertexColourLinear"] },
    "behaviour.vertex-color-multiplication": { case: ["vertexColourLinear"] },
    "mesh.primitive.attributes=COLOR_0": { case: ["vertexColourLinear"] }
  },
  coverNotes: { "behaviour.vertex-color-linear": "an sRGB-decoded COLOR_0 only darkens: the plate turns olive (not green), never red" },
  mutants,
  build(p, cell) {
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    const mat: MatSpec = p.case === "emissiveDefault"
      ? { name: "plate", baseColorFactor: [...BASE, 1], emissiveTex: { img: { name: "emissive_red_x", image: redTile() }, sampler: NEAREST_CLAMP } }
      : { name: "plate", baseColorFactor: [1, 1, 1, 1], emissiveFactor: [TINT, 0, 0] };
    addMaterialQuad(cell, { name: "plate", center, size, layer: 1, material: mat, ...(p.case === "emissiveDefault" ? { uv0: FULL_UV } : { color0: [0, VC, 0] }) });
    addStackMarker(cell, "plate", center, size, 1, { layers: [] }, FLAT_POINTS);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const c = colourOf(viewer, (viewer.viewer as ViewerId | undefined) ?? "correct");
    return markers.map((m) => (m.samplePoints ?? []).map(() => c));
  }
});
