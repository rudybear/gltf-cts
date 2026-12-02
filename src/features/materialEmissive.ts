/**
 * Material_Emissive (material.emissive): emissiveFactor only / emissiveTexture only / both, on a black base.
 *
 * The baseColor is a black texture carrying a DARK RED "ghost" X (linear 0.15 -> display ~108): lit by
 * ordinary lights it stays dark red, but it is only ever the loser of the comparison below.
 *   emissive applied    colour = lit base + emissive: bright green everywhere (green bg 215/255), the ghost X
 *                       strokes become (108, 215, 80) = still green-class
 *   emissive ignored    the quad is BLACK with a dark-red X outline: nothing glows, and the X strokes read red
 * so "no emission" is not just a dark cell: it shows an X shape and the X sample points go red.
 *   factor only    emissiveFactor (0, 0.68, 0.08), no texture
 *   texture only   emissiveFactor (1,1,1) x check-tile texture (green, bright check glyph)
 *   both           emissiveFactor (0,1,1) x texture whose texels are orange-yellow (1, 0.68, 0.08): the factor must strip
 *                  the red; a viewer ignoring the factor shows yellow, one ignoring the texture shows cyan
 * Sample points: four flat corners, a point on the ghost X stroke, and (texture cases) a point on the check glyph.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { linearToSrgb8, simulateStack, type Interp, type SimLayer } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { type RGBAImage, type RGBA } from "../raster/image";
import { CHECK_POINT, FLAT_POINTS, FULL_UV, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

const GHOST = linearToSrgb8(0.15);
const TILE = 64;
export const GHOST_POINT = { s: 0.375, t: 0.375 }; // on the X stroke (32..96 diagonal)

/** Black base with a dark-red X outline. */
export function ghostBase(): RGBAImage {
  return glyphTile("cross", TILE, [0, 0, 0, 255], [GHOST, 0, 0, 255], 8);
}
export const EMISSIVE_BG = { green: [0, 215, 80] as [number, number, number], orange: [255, 215, 80] as [number, number, number] };
/** Emissive texture: a check tile; "both" uses orange texels (the factor must remove the red). */
export function emissiveTile(kind: "texture" | "both"): RGBAImage {
  const bg = kind === "both" ? EMISSIVE_BG.orange : EMISSIVE_BG.green;
  const fg: [number, number, number] = kind === "both" ? [255, 255, 160] : [0, 255, 140];
  return glyphTile("check", TILE, [...bg, 255] as RGBA, [...fg, 255] as RGBA);
}
export const resolveEmissiveImage = (k: string): RGBAImage => (k === "ghost" ? ghostBase() : emissiveTile(k.split(":")[1] as "texture" | "both"));

const FACTOR: Record<string, [number, number, number]> = {
  factorOnly: [0, 0.68, 0.08],
  textureOnly: [1, 1, 1],
  both: [0, 1, 1]
};

const interpOf = (viewer: Params): Interp => {
  const skip: NonNullable<Interp["skip"]> = {};
  const w = viewer.ignore;
  if (w === "all") skip.emissive = true;
  if (w === "factor") skip.emissiveFactor = true;
  if (w === "texture") skip.emissiveTex = true;
  return { skip };
};

const mutants: Mutant[] = [
  { id: "ignores-emissive", covers: ["material.emissiveFactor", "material.emissiveTexture"], description: "emissiveFactor and emissiveTexture are both ignored (black quad)", mutate: (p) => ({ ...p, ignore: "all" }) },
  {
    id: "ignores-emissiveFactor", covers: ["material.emissiveFactor"],
    description: "emissiveFactor is ignored (treated as 1,1,1)",
    mutate: (p) => (p.emissive === "textureOnly" ? p : { ...p, ignore: "factor" })
  },
  {
    id: "ignores-emissiveTexture", covers: ["material.emissiveTexture"],
    description: "emissiveTexture is ignored",
    mutate: (p) => (p.emissive === "factorOnly" ? p : { ...p, ignore: "texture" })
  }
];

export const materialEmissive: FeatureModule = registerFeature({
  id: "material.emissive",
  group: "Material_Emissive",
  summary: "emissiveFactor / emissiveTexture on a black base: emission is the only green; without it a dark-red X outline shows.",
  axes: [{ name: "emissive", values: ["factorOnly", "textureOnly", "both"] }],
  oracle: "subtractive",
  covers: [
    "material.emissiveFactor",
    "material.emissiveTexture"
  ],
  coverWhere: {
    "material.emissiveFactor": { emissive: ["factorOnly", "both"] },
    "material.emissiveTexture": { emissive: ["textureOnly", "both"] }
  },
  mutants,
  build(p, cell) {
    const kind = String(p.emissive);
    const hasTex = kind !== "factorOnly";
    const mat: MatSpec = {
      name: "emissive",
      baseTex: { img: { name: "ghost_base", image: ghostBase() }, sampler: NEAREST_CLAMP },
      emissiveFactor: FACTOR[kind]
    };
    const layer: SimLayer = {
      id: "emissive",
      uv0: FULL_UV,
      mat: { tex: { image: "ghost", texCoord: 0 }, emissive: FACTOR[kind] }
    };
    if (hasTex) {
      const ek = kind === "both" ? "both" : "texture";
      mat.emissiveTex = { img: { name: `emissive_${ek}`, image: emissiveTile(ek) }, sampler: NEAREST_CLAMP };
      layer.mat.emissiveTex = { image: `emissive:${ek}`, texCoord: 0 };
    }
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.84];
    addMaterialQuad(cell, { name: "emissive", center, size, layer: 1, material: mat, uv0: FULL_UV });
    const pts = [...FLAT_POINTS, GHOST_POINT, ...(hasTex ? [CHECK_POINT] : [])];
    addStackMarker(cell, "emissive", center, size, 1, { layers: [layer] }, pts);
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = interpOf(viewer);
    return markers.map((m) => simulateStack(m, resolveEmissiveImage, interp));
  }
});
