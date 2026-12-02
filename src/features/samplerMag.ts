/**
 * Texture_MagFilter (sampler.magFilter): a self-verifying NEAREST vs LINEAR magnification check (the older sampler.filter module is a
 * comparePair + golden module). A 2x1 texture [A | B] is magnified over a plate with CLAMP_TO_EDGE; the texel boundary is the middle of the plate.
 *   NEAREST  A = green (0,200,0), B = white (255,255,255) (never red: red means FAIL). Sample points sit ~6 px left of the boundary: NEAREST shows pure green, bilinear filtering already
 *            mixes about 46% of the white neighbour in there (about (179,224,179): not green).
 *   LINEAR   A = (230,255,0) (yellow: not green class), B = (0,255,0). Sample points sit ON the boundary: bilinear filtering gives the 50/50 blend, which is
 *            green class (G - R >= 87 blending in linear light, more in encoded space); NEAREST shows yellow on one side and green on the other
 *            (at most half the points green).
 * minFilter equals magFilter (magnification never uses it). Mutant rewrites swap the sampler filters, which is what a viewer that picks the other
 * filter draws. minFilter and mipmap generation are not self-verifiable this way (see sampler.filter).
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { linearToSrgb8, srgbToLinear } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { FULL_UV } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Params } from "./types";

type RGB = [number, number, number];
const TEX: Record<string, [RGB, RGB]> = {
  NEAREST: [[0, 200, 0], [255, 255, 255]],
  LINEAR: [[230, 255, 0], [0, 255, 0]]
};
const GL = { NEAREST: 9728, LINEAR: 9729 } as const;
const SAMPLES: Record<string, number[]> = { NEAREST: [0.48], LINEAR: [0.5] };
const TS = [0.2, 0.5, 0.8];

const lerp = (a: RGB, b: RGB, t: number): RGB => {
  const la = a.map(srgbToLinear), lb = b.map(srgbToLinear);
  return [0, 1, 2].map((i) => linearToSrgb8(la[i] + (lb[i] - la[i]) * t)) as RGB;
};
/** Colour class at fraction s of the plate under the filter the viewer uses. */
export function colourAtS(mag: string, s: number, viewerFilter: string): Colour {
  const [A, B] = TEX[mag];
  if (viewerFilter === "NEAREST") return classifyColour(s < 0.5 ? A : B);
  return classifyColour(lerp(A, B, Math.min(1, Math.max(0, (s - 0.25) / 0.5))));
}

export const samplerMag: FeatureModule = registerFeature({
  id: "sampler.magFilter",
  group: "Texture_MagFilter",
  summary: "Self-verifying magFilter: NEAREST keeps the texel boundary crisp (green next to white), LINEAR blends it (yellow | green becomes green).",
  axes: [{ name: "magFilter", values: ["NEAREST", "LINEAR"] }],
  oracle: "reveal",
  covers: ["sampler.magFilter", "sampler.magFilter=9728", "sampler.magFilter=9729", "sampler.minFilter", "sampler.minFilter=9728", "sampler.minFilter=9729"],
  coverWhere: { "sampler.magFilter=9728": { magFilter: ["NEAREST"] }, "sampler.magFilter=9729": { magFilter: ["LINEAR"] }, "sampler.minFilter=9728": "implicit", "sampler.minFilter=9729": "implicit", "sampler.minFilter": "implicit" },
  coverNotes: { "sampler.minFilter": "minFilter is set (equal to magFilter) but magnification never uses it: no mutant isolates it" },
  mutants: [
    {
      id: "mag-filter-swapped", description: "Viewer uses the other magnification filter (NEAREST <-> LINEAR)", mutate: (p) => ({ ...p, viewerFilter: p.magFilter === "NEAREST" ? "LINEAR" : "NEAREST" }),
      rewrite: (j) => j.samplers.forEach((s: any) => { if (s.magFilter === 9728 || s.magFilter === 9729) { const f = s.magFilter === 9728 ? 9729 : 9728; s.magFilter = f; s.minFilter = f; } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    }
  ],
  build(p: Params, cell) {
    const mag = p.magFilter as "NEAREST" | "LINEAR";
    const [A, B] = TEX[mag];
    const img = new RGBAImage(2, 1, [...A, 255] as RGBA);
    img.set(1, 0, [...B, 255] as RGBA);
    const center: [number, number] = [0, 0];
    const size: [number, number] = [0.84, 0.5];
    addMaterialQuad(cell, {
      name: "plate", center, size, layer: 1, uv0: FULL_UV,
      material: { name: "plate", baseTex: { img: { name: "mag_tex", image: img }, sampler: { magFilter: GL[mag], minFilter: GL[mag], wrapS: 33071, wrapT: 33071 } } }
    });
    cell.addMarker({
      id: "plate", oracle: "reveal", box: cell.boxOf(center, size, 1), expected: "green",
      samplePoints: SAMPLES[mag].flatMap((s) => TS.map((t) => ({ s, t }))), sim: { mag }
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const f = String(viewer.viewerFilter ?? viewer.magFilter);
    return markers.map((m) => {
      const mag = (m.sim as { mag: string }).mag;
      // the sim has no pixel patches: probe a hair either side of each sample point so a crisp boundary shows both texels
      return (m.samplePoints ?? []).flatMap((pt) => [pt.s - 0.002, pt.s + 0.002].map((s) => colourAtS(mag, s, f)));
    });
  }
});
