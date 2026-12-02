/**
 * Texture_Sampler (sampler.wrap): sampler wrapS / wrapT.
 *
 * Atlas: 256x256, 2x2 tiles of 128 texels. Tile (0,0) (top-left) is a GREEN CHECK on white inside
 * a 20-texel green frame; the other three tiles are a RED X inside a red frame. So any texel
 * sampled from outside tile (0,0) reads red, and the frame colour also decides the
 * clamp-to-edge case, where only the outermost texel row/column is ever sampled.
 *
 * The marker quad shows exactly one tile-sized window: UV spans 0.5 along each axis, so a viewer
 * that wraps correctly displays the whole ✓ tile. Per axis and wrap mode the window is placed so
 * that:
 *   REPEAT           u: 1.0 -> 1.5   repeat -> [0,.5] tile 0 (✓);  mirror -> [1,.5] tile 1; clamp -> 1.0 (red edge)
 *   MIRRORED_REPEAT  u: 2.0 -> 1.5   mirror (2-u... reversed) -> [0,.5] tile 0 (✓, upright);
 *                                    repeat -> [1,.5] tile 1; clamp -> 1.0 (red edge)
 *   CLAMP_TO_EDGE    u: -1.5 -> -1.0 clamp -> 0 (left edge texel: green frame);
 *                                    repeat -> [.5,1] tile 1; mirror -> [.5,1] tile 1
 * The same table applies to v. Filters are NEAREST with no mipmaps so no blending can blur it.
 */
import { checkMark, composeAtlas, crossMark, CHECK_STROKE_POINT } from "../raster/markers";
import { simulateUvSelect, WRAP_GL, type WrapName } from "../oracle/uvselect";
import type { MarkerMeta, SamplePoint } from "../oracle/types";
import type { Colour } from "../oracle/types";
import type { RGBAImage } from "../raster/image";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";
import { registerFeature } from "./registry";

export const WRAPS: WrapName[] = ["REPEAT", "CLAMP_TO_EDGE", "MIRRORED_REPEAT"];
const TILE = 128;
const FRAME = 20;
export const ATLAS_KEY = "wrap_atlas";

let atlas: RGBAImage | undefined;
/** The shared 2x2 atlas: [check, X; X, X]. */
export function wrapAtlas(): RGBAImage {
  atlas ??= composeAtlas([
    [checkMark(TILE, { frame: FRAME }), crossMark(TILE, { frame: FRAME })],
    [crossMark(TILE, { frame: FRAME }), crossMark(TILE, { frame: FRAME })]
  ]);
  return atlas;
}

/** UV window (start, end across the marker) that shows tile 0 only under the given wrap mode. */
export const WINDOW: Record<WrapName, [number, number]> = {
  REPEAT: [1.0, 1.5],
  MIRRORED_REPEAT: [2.0, 1.5],
  CLAMP_TO_EDGE: [-1.5, -1.0]
};

/** Sample points as fractions of the marker: four frame-band midpoints, plus a point on the check stroke. */
export function samplePoints(): SamplePoint[] {
  const m = FRAME / 2 / TILE; // middle of the frame band
  return [
    { s: m, t: 0.5 },
    { s: 1 - m, t: 0.5 },
    { s: 0.5, t: m },
    { s: 0.5, t: 1 - m },
    { ...CHECK_STROKE_POINT }
  ];
}

const wrapOf = (p: Params, k: "wrapS" | "wrapT") => p[k] as WrapName;

/**
 * What a broken viewer shows: the marker texture's sampler gets the viewer's wrap modes (a sampler is
 * added when the asset has none), with the same NEAREST filters as the real asset.
 */
function rewriteSampler(json: GltfJson, viewer: Params): void {
  const wrapOfGl = (name: string) => WRAP_GL[viewer[name] as WrapName];
  const sampler = { magFilter: 9728, minFilter: 9728, wrapS: wrapOfGl("wrapS"), wrapT: wrapOfGl("wrapT") };
  const index = (json.samplers ??= []).push(sampler) - 1;
  for (const mat of json.materials ?? []) {
    if (!String(mat.name).startsWith("marker.")) continue;
    const tex = mat.pbrMetallicRoughness?.baseColorTexture;
    if (tex) json.textures[tex.index] = { ...json.textures[tex.index], sampler: index };
  }
}

const mutants: Mutant[] = [
  {
    id: "ignores-sampler-uses-REPEAT",
    description: "Viewer ignores the sampler and always wraps with REPEAT (the glTF default)",
    mutate: (p) => ({ ...p, wrapS: "REPEAT", wrapT: "REPEAT" })
  },
  {
    id: "mirrored-as-repeat",
    description: "MIRRORED_REPEAT is treated as REPEAT",
    mutate: (p) => ({
      ...p,
      wrapS: p.wrapS === "MIRRORED_REPEAT" ? "REPEAT" : p.wrapS,
      wrapT: p.wrapT === "MIRRORED_REPEAT" ? "REPEAT" : p.wrapT
    })
  },
  {
    id: "clamp-as-repeat",
    description: "CLAMP_TO_EDGE is treated as REPEAT",
    mutate: (p) => ({
      ...p,
      wrapS: p.wrapS === "CLAMP_TO_EDGE" ? "REPEAT" : p.wrapS,
      wrapT: p.wrapT === "CLAMP_TO_EDGE" ? "REPEAT" : p.wrapT
    })
  },
  {
    id: "repeat-as-clamp",
    description: "REPEAT is treated as CLAMP_TO_EDGE",
    mutate: (p) => ({
      ...p,
      wrapS: p.wrapS === "REPEAT" ? "CLAMP_TO_EDGE" : p.wrapS,
      wrapT: p.wrapT === "REPEAT" ? "CLAMP_TO_EDGE" : p.wrapT
    })
  },
  {
    id: "mirrored-as-clamp",
    description: "MIRRORED_REPEAT is treated as CLAMP_TO_EDGE",
    mutate: (p) => ({
      ...p,
      wrapS: p.wrapS === "MIRRORED_REPEAT" ? "CLAMP_TO_EDGE" : p.wrapS,
      wrapT: p.wrapT === "MIRRORED_REPEAT" ? "CLAMP_TO_EDGE" : p.wrapT
    })
  },
  {
    id: "clamp-as-mirrored",
    description: "CLAMP_TO_EDGE is treated as MIRRORED_REPEAT",
    mutate: (p) => ({
      ...p,
      wrapS: p.wrapS === "CLAMP_TO_EDGE" ? "MIRRORED_REPEAT" : p.wrapS,
      wrapT: p.wrapT === "CLAMP_TO_EDGE" ? "MIRRORED_REPEAT" : p.wrapT
    })
  },
  {
    id: "swaps-s-and-t",
    description: "Viewer applies wrapS to the V axis and wrapT to the U axis",
    mutate: (p) => ({ ...p, wrapS: p.wrapT, wrapT: p.wrapS })
  }
];

for (const m of mutants) m.rewrite = (json, p) => rewriteSampler(json, m.mutate(p));

export const textureSampler: FeatureModule = registerFeature({
  id: "sampler.wrap",
  group: "Texture_Sampler",
  summary: "Sampler wrapS/wrapT: UVs outside [0,1] must land on the check tile of a 2x2 check/X atlas.",
  axes: [
    { name: "wrapS", values: [...WRAPS] },
    { name: "wrapT", values: [...WRAPS] },
    { name: "samplerPresent", values: [true, false] }
  ],
  valid: (p) =>
    p.samplerPresent === false && (p.wrapS !== "REPEAT" || p.wrapT !== "REPEAT")
      ? "without a sampler the wrap mode is the REPEAT default, so only REPEAT/REPEAT is meaningful"
      : true,
  oracle: "uvSelect",
  covers: [
    "sampler.wrapS",
    "sampler.wrapT",
    "sampler.wrapS=10497",
    "sampler.wrapS=33071",
    "sampler.wrapS=33648",
    "sampler.wrapT=10497",
    "sampler.wrapT=33071",
    "sampler.wrapT=33648",
    "texture.sampler",
    "behaviour.default-sampler"
  ],
  coverWhere: {
    "sampler.wrapS=10497": { wrapS: ["REPEAT"] },
    "sampler.wrapS=33071": { wrapS: ["CLAMP_TO_EDGE"] },
    "sampler.wrapS=33648": { wrapS: ["MIRRORED_REPEAT"] },
    "sampler.wrapT=10497": { wrapT: ["REPEAT"] },
    "sampler.wrapT=33071": { wrapT: ["CLAMP_TO_EDGE"] },
    "sampler.wrapT=33648": { wrapT: ["MIRRORED_REPEAT"] },
    "texture.sampler": { samplerPresent: ["true"] },
    "behaviour.default-sampler": { samplerPresent: ["false"] }
  },
  mutants,
  build(p, cell) {
    const sU = WINDOW[wrapOf(p, "wrapS")];
    const sV = WINDOW[wrapOf(p, "wrapT")];
    cell.addUvMarker({
      id: "wrap",
      oracle: "uvSelect",
      center: [0, 0],
      size: [0.84, 0.84],
      layer: 1,
      atlas: { key: ATLAS_KEY, image: wrapAtlas() },
      sampler: p.samplerPresent
        ? { magFilter: 9728, minFilter: 9728, wrapS: WRAP_GL[wrapOf(p, "wrapS")], wrapT: WRAP_GL[wrapOf(p, "wrapT")] }
        : null,
      uv: { u: sU, v: sV },
      samplePoints: samplePoints()
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => simulateUvSelect(m, wrapAtlas(), wrapOf(viewer, "wrapS"), wrapOf(viewer, "wrapT")));
  }
});
