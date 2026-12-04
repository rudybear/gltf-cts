/**
 * Texture_MinFilter (sampler.minFilter): SELF-VERIFYING minification (spec audit G48; the older sampler.filter stays a comparePair + golden module). Specification.adoc l.2551 (clients
 * SHOULD follow the specified filtering modes), l.2571-2579 (mipmap modes; clients SHOULD generate mipmaps at runtime, the fallback is NEAREST / LINEAR). Both are SHOULD rules.
 *
 * Both cells minify a 64x64 one-texel CHECKER 6 to 12 times (UV 0..32, REPEAT, a plate about 340 px wide), so a mipmapped lookup lands on level 2 or higher, where every texel is the exact
 * average of a block of the checker, and a plain lookup aliases. The checker lives in the ALPHA channel of a MASK plate, so the averaged state and the aliased state are two different
 * COVERAGES of a plate over a backplate (and red, the fail colour, can show):
 *   mip modes (NEAREST_MIPMAP_NEAREST, LINEAR_MIPMAP_NEAREST, NEAREST_MIPMAP_LINEAR, LINEAR_MIPMAP_LINEAR)
 *       texels alternate (0, 200, 0) alpha 255 and (0, 200, 0) alpha 0, cutoff 0.4, a RED X plate behind. Averaged (alpha 0.5, with generated mipmaps) the plate is kept everywhere: GREEN.
 *       Not averaged: NEAREST shows only the 0 / 255 texels (half the pixels cut: red behind), bilinear without mipmaps cuts where the mix drops under 0.4 (about 40%). The mip chain of
 *       a one-texel checker is the same uniform average at every level >= 1, so the cell does not depend on the engine's LOD bias or on which of the levels it picks: it tests that
 *       mipmaps EXIST (the spec's fallback for a viewer that cannot generate them is NEAREST or LINEAR, which this cell shows red).
 *   NEAREST (no mipmaps, no averaging)
 *       texels alternate (0, 130, 0) alpha 255 and RED (255, 0, 0) alpha 0, cutoff 0.3, a GREEN check plate behind. NEAREST: every pixel is exactly one texel, kept green or cut (the green
 *       plate behind): all GREEN. Any averaging (bilinear, or mipmaps generated for a NEAREST sampler) gives alpha >= 0.3 with a red / green mix: red.
 *   LINEAR (no mipmaps, SHOULD): same minified checker (6 texels per pixel), same RED X plate behind a MASK plate with cutoff 0.5, texels (0, 200, 0) with alpha 255 and alpha 125 (0.490).
 *       A NEAREST lookup picks one texel per pixel: the alpha-125 half is cut and shows the red X (about half the plate). A bilinear fetch mixes alpha = 0.490 + 0.510 p with p the weight of the
 *       alpha-255 texels; it falls below 0.5 only where p < 0.019, i.e. in a sliver of pixel phases (about 0.02 percent of the pixels for any scale and alignment, the weights of a 2x2 checker
 *       fetch being p = 1/2 + 2 x y with x, y the fractional offsets from the texel centres): GREEN. The RGB of every texel is the same, so a blend never changes the colour.
 *       Not isolated here: a viewer that applies MIPMAPS to a LINEAR sampler (the average alpha 0.745 also stays above the cutoff) - a cell cannot make both a bilinear fetch and an
 *       averaged one green and a NEAREST one red AND show the mip average red, because the mip average is always >= the smaller texel alpha that a bilinear fetch needs to stay above the cutoff.
 * Not isolated: minFilter unset, and which mip level is chosen / whether levels are blended (NEAREST_MIPMAP vs LINEAR_MIPMAP): a one-texel checker is the same in all of them. They remain golden-only in sampler.filter.
 * Mutants are JSON rewrites of the sampler filter (what a viewer that cannot / does not mipmap, or mipmaps against the request, uses).
 */
import { addMaterialQuad } from "../cell/materialQuad";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { FLAT_POINTS, plateArt, FULL_UV, LINEAR_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const GL: Record<string, number> = { NEAREST: 9728, LINEAR: 9729, NEAREST_MIPMAP_NEAREST: 9984, LINEAR_MIPMAP_NEAREST: 9985, NEAREST_MIPMAP_LINEAR: 9986, LINEAR_MIPMAP_LINEAR: 9987 };
const NAME = Object.fromEntries(Object.entries(GL).map(([k, v]) => [v, k]));
export const MIN_FILTERS = ["NEAREST", "NEAREST_MIPMAP_NEAREST", "LINEAR_MIPMAP_NEAREST", "NEAREST_MIPMAP_LINEAR", "LINEAR_MIPMAP_LINEAR", "LINEAR"] as const;
const isMip = (f: string): boolean => f.includes("MIPMAP");

const checker = (a: RGBA, b: RGBA): RGBAImage => {
  const img = new RGBAImage(64, 64, a);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) img.set(x, y, (x + y) % 2 === 0 ? a : b);
  return img;
};
const MIP_IMG = (): RGBAImage => checker([0, 200, 0, 255], [0, 200, 0, 0]);
const PURE_IMG = (): RGBAImage => checker([0, 130, 0, 255], [255, 0, 0, 0]);
/** LINEAR cell: one colour, alpha 255 / 125 (0.490 < the 0.5 cutoff). */
const LINEAR_ALPHA_B = 125;
const LINEAR_IMG = (): RGBAImage => checker([0, 200, 0, 255], [0, 200, 0, LINEAR_ALPHA_B]);

/** The filter a viewer actually samples with (what a mutant rewrites the sampler to). */
type Sampling = "pure" | "linear" | "mip";
const samplingOf = (f: string): Sampling => (isMip(f) ? "mip" : f === "NEAREST" ? "pure" : "linear");
/** Colour class of the plate for a viewer that samples `s` (the CPU model of the two designs above). */
export function outcome(minFilter: string, s: Sampling): Colour {
  if (minFilter === "LINEAR") return s === "pure" ? "red" : "green"; // bilinear keeps every pixel (see the header); a NEAREST lookup cuts the alpha-125 texels
  if (isMip(minFilter)) return s === "mip" ? "green" : "red"; // averaged coverage keeps the plate; any aliasing cuts it and shows the red X behind
  return s === "pure" ? "green" : "red"; // pure texels only; averaging gives a red / green mix
}

const FALLBACK: Record<string, string> = { NEAREST_MIPMAP_NEAREST: "NEAREST", NEAREST_MIPMAP_LINEAR: "NEAREST", LINEAR_MIPMAP_NEAREST: "LINEAR", LINEAR_MIPMAP_LINEAR: "LINEAR" };
const setMin = (f: (cur: string) => string) => (j: GltfJson): void => { for (const s of j.samplers ?? []) if (s.minFilter !== undefined) s.minFilter = GL[f(NAME[s.minFilter])]; };
const mutants: Mutant[] = [
  {
    id: "no-mipmaps-generated", covers: ["behaviour.mipmap-generation", "sampler.minFilter", "sampler.minFilter=9984", "sampler.minFilter=9985", "sampler.minFilter=9986", "sampler.minFilter=9987"],
    description: "the viewer cannot generate mipmaps and applies the spec's fallback (NEAREST_MIPMAP_* -> NEAREST, LINEAR_MIPMAP_* -> LINEAR)",
    mutate: (p) => (isMip(String(p.minFilter)) ? { ...p, sampling: samplingOf(FALLBACK[String(p.minFilter)]) } : p),
    appliesTo: (p) => isMip(String(p.minFilter)),
    rewrite: setMin((f) => FALLBACK[f] ?? f)
  },
  {
    id: "nearest-ignored-mipmaps", covers: ["behaviour.min-filter-nearest-pure", "sampler.minFilter", "sampler.minFilter=9728"],
    description: "a NEAREST minFilter is ignored and mipmaps are generated and used (trilinear)",
    mutate: (p) => (p.minFilter === "NEAREST" ? { ...p, sampling: "mip" } : p),
    appliesTo: (p) => p.minFilter === "NEAREST",
    rewrite: setMin((f) => (f === "NEAREST" ? "LINEAR_MIPMAP_LINEAR" : f))
  },
  {
    id: "linear-as-nearest", covers: ["behaviour.min-filter-linear-bilinear", "sampler.minFilter", "sampler.minFilter=9729"],
    description: "a LINEAR minFilter (no mipmaps) is rendered with NEAREST sampling (SHOULD rule)",
    mutate: (p) => (p.minFilter === "LINEAR" ? { ...p, sampling: "pure" } : p),
    appliesTo: (p) => p.minFilter === "LINEAR",
    rewrite: (j) => { for (const s of j.samplers ?? []) if (s.minFilter === 9729) s.minFilter = 9728; }
  },
  {
    id: "nearest-as-linear", covers: ["behaviour.min-filter-nearest-pure", "sampler.minFilter", "sampler.minFilter=9728"],
    description: "a NEAREST minFilter is rendered with bilinear filtering",
    mutate: (p) => (p.minFilter === "NEAREST" ? { ...p, sampling: "linear" } : p),
    appliesTo: (p) => p.minFilter === "NEAREST",
    rewrite: setMin((f) => (f === "NEAREST" ? "LINEAR" : f))
  }
];

export const samplerMinFilter: FeatureModule = registerFeature({
  id: "sampler.minFilter",
  group: "Texture_MinFilter",
  summary: "Self-verifying minFilter (SHOULD rules): a heavily minified one-texel alpha checker is averaged by every mipmap mode (the MASK plate is kept) and aliases without mipmaps; NEAREST keeps pure texels.",
  axes: [{ name: "minFilter", values: [...MIN_FILTERS] }],
  oracle: "reveal",
  covers: [
    "sampler.minFilter", "sampler.minFilter=9728", "sampler.minFilter=9729", "sampler.minFilter=9984", "sampler.minFilter=9985", "sampler.minFilter=9986", "sampler.minFilter=9987",
    "behaviour.mipmap-generation", "behaviour.min-filter-nearest-pure", "behaviour.min-filter-linear-bilinear", "material.alphaMode=MASK"
  ],
  coverWhere: {
    "sampler.minFilter=9728": { minFilter: ["NEAREST"] },
    "sampler.minFilter=9729": { minFilter: ["LINEAR"] },
    "sampler.minFilter=9984": { minFilter: ["NEAREST_MIPMAP_NEAREST"] },
    "sampler.minFilter=9985": { minFilter: ["LINEAR_MIPMAP_NEAREST"] },
    "sampler.minFilter=9986": { minFilter: ["NEAREST_MIPMAP_LINEAR"] },
    "sampler.minFilter=9987": { minFilter: ["LINEAR_MIPMAP_LINEAR"] },
    "behaviour.mipmap-generation": { minFilter: ["NEAREST_MIPMAP_NEAREST", "LINEAR_MIPMAP_NEAREST", "NEAREST_MIPMAP_LINEAR", "LINEAR_MIPMAP_LINEAR"] },
    "behaviour.min-filter-nearest-pure": { minFilter: ["NEAREST"] },
    "behaviour.min-filter-linear-bilinear": { minFilter: ["LINEAR"] }
  },
  coverNotes: {
    "sampler.minFilter": "SHOULD rules (l.2551, l.2579). The four mip modes are indistinguishable on a one-texel checker (every level >= 1 is the same average), so a mip mode is judged as 'mipmaps exist'; LINEAR is judged as 'bilinear, not nearest' (a mipmapped LINEAR sampler is not told apart); unset stays golden-only (sampler.filter)",
    "behaviour.mipmap-generation": "SHOULD (l.2579): a viewer that cannot generate mipmaps falls back to NEAREST / LINEAR, which this cell shows red"
  },
  mutants,
  build(p, cell) {
    const f = String(p.minFilter);
    const mip = isMip(f);
    const lin = f === "LINEAR";
    const img = mip ? MIP_IMG() : lin ? LINEAR_IMG() : PURE_IMG();
    // the LINEAR cell reuses the mip cell's red cross plate behind a MASK plate
    const backCross = mip || lin;
    const center: [number, number] = [0, 0.05];
    const size: [number, number] = [0.84, 0.7];
    addMaterialQuad(cell, {
      name: "back", center, size, layer: 1, uv0: FULL_UV,
      material: { name: "back", baseTex: { img: { name: backCross ? "plate_cross" : "plate_check", image: plateArt(backCross ? "cross" : "check") }, sampler: LINEAR_CLAMP } }
    });
    addMaterialQuad(cell, {
      name: "front", center, size, layer: 2, uv0: { u: [0, 32], v: [0, 32] },
      material: {
        name: "front", alphaMode: "MASK", alphaCutoff: lin ? 0.5 : mip ? 0.4 : 0.3,
        baseTex: { img: { name: lin ? "checker_linear" : mip ? "checker_alpha" : "checker_pure", image: img }, sampler: { magFilter: mip || lin ? 9729 : 9728, minFilter: GL[f], wrapS: 10497, wrapT: 10497 } }
      }
    });
    cell.addMarker({ id: "plate", oracle: "reveal", box: cell.boxOf(center, size, 2), expected: "green", samplePoints: FLAT_POINTS, sim: { minFilter: f } });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const f = String(viewer.minFilter);
    const s = (viewer.sampling as Sampling | undefined) ?? samplingOf(f);
    return markers.map(() => FLAT_POINTS.map(() => outcome(f, s)));
  }
});
