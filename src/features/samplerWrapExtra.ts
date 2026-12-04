/**
 * Texture_WrapExtra (sampler.wrapExtra): what sampler.wrap steps around (spec audit G47). Specification.adoc l.2594-2611 (wrap modes, with the spec's own examples "-0.4 maps to 0.6" for
 * repeat and "-0.4 is treated as 0.4" for mirrored repeat) and l.2636-2647 (non-power-of-two textures with repeat or mipmaps).
 *   region  negative  the marker's UV window lies at NEGATIVE coordinates (sampler.wrap's windows are all positive):
 *                       REPEAT           u -0.5 -> 0      fract -> [.5, 1]    tile 1 (the check),  clamp -> 0 (tile 0, red edge), mirror |u| -> tile 0
 *                       MIRRORED_REPEAT  u -0.5 -> -1     mirror -> [.5, 1]   tile 1 (upright),    repeat -> [.5, 0] tile 0, clamp -> 0 (red edge)
 *                       CLAMP_TO_EDGE    u -1.5 -> -1     clamp -> 0          the green frame texel of tile 0 (the check tile is tile 0 on that axis), repeat / mirror -> tile 1
 *           positive  the windows of sampler.wrap (only with a non-power-of-two atlas: the power-of-two ones are sampler.wrap)
 *   atlas   pot  256 x 256, 2 x 2 tiles of 128; npot  96 x 160, 2 x 2 tiles of 48 x 80
 *   filter  nearest (NEAREST, no mipmaps) or mipmapped (LINEAR / LINEAR_MIPMAP_LINEAR: a non-power-of-two texture WITH mipmaps, only with the npot atlas and the positive windows)
 * The check tile of the atlas sits at the tile each axis' window lands on (tile 1 for a negative REPEAT / MIRRORED_REPEAT window, tile 0 otherwise), so every wrong wrap mode samples a red X
 * tile or the red edge. Mutants are the sampler.wrap ones: JSON rewrites of the marker texture's wrap modes.
 */
import { simulateUvSelect, WRAP_GL, type WrapName } from "../oracle/uvselect";
import type { Colour, MarkerMeta, SamplePoint } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { CHECK_STROKE_POINT, GREEN, RED, WHITE } from "../raster/markers";
import { registerFeature } from "./registry";
import { WINDOW, WRAPS } from "./textureSampler";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const NEG_WINDOW: Record<WrapName, [number, number]> = { REPEAT: [-0.5, 0], MIRRORED_REPEAT: [-0.5, -1.0], CLAMP_TO_EDGE: [-1.5, -1.0] };
/** The tile (0 / 1) of an axis that holds the check. */
const checkTile = (region: string, w: WrapName): 0 | 1 => (region === "negative" && w !== "CLAMP_TO_EDGE" ? 1 : 0);

/** A w x h tile: a frame band of FRAME texels in the colour, the glyph scaled from the 128-unit design grid. */
function tile(kind: "check" | "cross", w: number, h: number): RGBAImage {
  const col: RGBA = kind === "check" ? GREEN : RED;
  const img = new RGBAImage(w, h, WHITE);
  const fx = Math.max(2, Math.round(w * 0.15)), fy = Math.max(2, Math.round(h * 0.15));
  img.fillRect(0, 0, w, fy, col); img.fillRect(0, h - fy, w, fy, col); img.fillRect(0, 0, fx, h, col); img.fillRect(w - fx, 0, fx, h, col);
  const kx = w / 128, ky = h / 128, lw = 12 * Math.min(kx, ky);
  if (kind === "check") {
    img.line(34 * kx, 66 * ky, 55 * kx, 88 * ky, lw, col);
    img.line(55 * kx, 88 * ky, 96 * kx, 38 * ky, lw, col);
  } else {
    img.line(32 * kx, 32 * ky, 96 * kx, 96 * ky, lw, col);
    img.line(96 * kx, 32 * ky, 32 * kx, 96 * ky, lw, col);
  }
  return img;
}
const memo = new Map<string, RGBAImage>();
/** 2 x 2 atlas whose check tile is (iu, iv). */
export function atlasOf(npot: boolean, iu: number, iv: number): RGBAImage {
  const key = `${npot}:${iu}:${iv}`;
  let a = memo.get(key);
  if (!a) {
    const [tw, th] = npot ? [48, 80] : [128, 128];
    a = new RGBAImage(tw * 2, th * 2, WHITE);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) a.blit(tile(c === iu && r === iv ? "check" : "cross", tw, th), c * tw, r * th);
    memo.set(key, a);
  }
  return a;
}
/** Sample points as fractions of the marker (= of a tile): the four frame-band midpoints and a point on the check stroke. */
function pointsOf(npot: boolean): SamplePoint[] {
  const [tw, th] = npot ? [48, 80] : [128, 128];
  const mx = Math.max(2, Math.round(tw * 0.15)) / 2 / tw, my = Math.max(2, Math.round(th * 0.15)) / 2 / th;
  return [{ s: mx, t: 0.5 }, { s: 1 - mx, t: 0.5 }, { s: 0.5, t: my }, { s: 0.5, t: 1 - my }, { ...CHECK_STROKE_POINT }];
}
const windowOf = (region: string, w: WrapName): [number, number] => (region === "negative" ? NEG_WINDOW[w] : WINDOW[w]);

const wrapOf = (p: Params, k: "wrapS" | "wrapT"): WrapName => p[k] as WrapName;
const atlasFor = (p: Params): RGBAImage => {
  const region = String(p.region);
  return atlasOf(p.atlas === "npot", checkTile(region, (p.atlasS ?? p.wrapS) as WrapName), checkTile(region, (p.atlasT ?? p.wrapT) as WrapName));
};
const colours = (p: Params, markers: MarkerMeta[], viewer: Params): Colour[][] => markers.map((m) => simulateUvSelect(m, atlasFor(p), wrapOf(viewer, "wrapS"), wrapOf(viewer, "wrapT")));

/* ---------- mutants: the sampler.wrap set, as sampler rewrites that keep the filters ---------- */
function rewriteSampler(json: GltfJson, viewer: Params): void {
  for (const mat of json.materials ?? []) {
    if (!String(mat.name).startsWith("marker.")) continue;
    const tex = json.textures[mat.pbrMetallicRoughness.baseColorTexture.index];
    const old = json.samplers[tex.sampler];
    const index = json.samplers.push({ ...old, wrapS: WRAP_GL[viewer.wrapS as WrapName], wrapT: WRAP_GL[viewer.wrapT as WrapName] }) - 1;
    tex.sampler = index;
  }
}
const mapWraps = (f: (w: WrapName) => WrapName) => (p: Params): Params => ({ ...p, atlasS: p.wrapS, atlasT: p.wrapT, wrapS: f(wrapOf(p, "wrapS")), wrapT: f(wrapOf(p, "wrapT")) });
const sel = (from: WrapName, to: WrapName) => mapWraps((w) => (w === from ? to : w));
const defs: { id: string; description: string; mutate: (p: Params) => Params }[] = [
  { id: "ignores-sampler-uses-REPEAT", description: "the viewer ignores the sampler and always wraps with REPEAT", mutate: mapWraps(() => "REPEAT") },
  { id: "mirrored-as-repeat", description: "MIRRORED_REPEAT is treated as REPEAT (negative coordinates are not mirrored)", mutate: sel("MIRRORED_REPEAT", "REPEAT") },
  { id: "clamp-as-repeat", description: "CLAMP_TO_EDGE is treated as REPEAT", mutate: sel("CLAMP_TO_EDGE", "REPEAT") },
  { id: "repeat-as-clamp", description: "REPEAT is treated as CLAMP_TO_EDGE (negative coordinates are clamped to 0)", mutate: sel("REPEAT", "CLAMP_TO_EDGE") },
  { id: "mirrored-as-clamp", description: "MIRRORED_REPEAT is treated as CLAMP_TO_EDGE", mutate: sel("MIRRORED_REPEAT", "CLAMP_TO_EDGE") },
  { id: "repeat-as-mirrored", description: "REPEAT is treated as MIRRORED_REPEAT (a negative coordinate reads its absolute value)", mutate: sel("REPEAT", "MIRRORED_REPEAT") },
  { id: "swaps-s-and-t", description: "wrapS is applied to the V axis and wrapT to the U axis", mutate: (p) => ({ ...p, atlasS: p.wrapS, atlasT: p.wrapT, wrapS: p.wrapT, wrapT: p.wrapS }) }
];

const effective = (mutate: (p: Params) => Params) => (p: Params): boolean => {
  const sim = (viewer: Params): Colour[] => {
    // the marker geometry of the permutation: the same windows and points as build()
    const region = String(p.region);
    const pts = pointsOf(p.atlas === "npot");
    const [su, sv] = [windowOf(region, wrapOf(p, "wrapS")), windowOf(region, wrapOf(p, "wrapT"))];
    const m = { id: "wrap", oracle: "uvSelect", samplePoints: pts, uvSelect: { atlas: "x", u: su, v: sv } } as unknown as MarkerMeta;
    return simulateUvSelect(m, atlasFor(p), wrapOf(viewer, "wrapS"), wrapOf(viewer, "wrapT"));
  };
  return sim(mutate(p)).some((c) => c !== "green");
};
const mutants: Mutant[] = defs.map((d) => ({
  id: d.id, description: d.description,
  covers: ["sampler.wrapS", "sampler.wrapT", "behaviour.wrap-negative-coordinates", "behaviour.npot-texture-wrap"],
  mutate: (p) => (effective(d.mutate)(p) ? d.mutate(p) : p),
  appliesTo: effective(d.mutate),
  rewrite: (json, p) => rewriteSampler(json, d.mutate(p))
}));

export const samplerWrapExtra: FeatureModule = registerFeature({
  id: "sampler.wrapExtra",
  group: "Texture_WrapExtra",
  summary: "Wrap modes at NEGATIVE coordinates (-0.4 repeats to 0.6, mirrors to 0.4) and on a non-power-of-two 96 x 160 atlas, also with mipmaps: a UV window lands on the check tile only under the right mode.",
  axes: [
    { name: "region", values: ["negative", "positive"] },
    { name: "atlas", values: ["pot", "npot"] },
    { name: "filter", values: ["nearest", "mipmapped"] },
    { name: "wrapS", values: [...WRAPS] },
    { name: "wrapT", values: [...WRAPS] }
  ],
  valid: (p) =>
    p.region === "positive" && p.atlas === "pot" ? "positive windows on the power-of-two atlas are sampler.wrap"
    : p.filter === "mipmapped" && (p.atlas !== "npot" || p.region !== "positive") ? "mipmapped cells are the non-power-of-two atlas with the positive windows"
    : true,
  oracle: "uvSelect",
  covers: [
    "sampler.wrapS", "sampler.wrapT", "sampler.wrapS=10497", "sampler.wrapS=33071", "sampler.wrapS=33648", "sampler.wrapT=10497", "sampler.wrapT=33071", "sampler.wrapT=33648",
    "behaviour.wrap-negative-coordinates", "behaviour.npot-texture-wrap", "sampler.minFilter=9987"
  ],
  coverWhere: {
    "sampler.wrapS=10497": { wrapS: ["REPEAT"] }, "sampler.wrapS=33071": { wrapS: ["CLAMP_TO_EDGE"] }, "sampler.wrapS=33648": { wrapS: ["MIRRORED_REPEAT"] },
    "sampler.wrapT=10497": { wrapT: ["REPEAT"] }, "sampler.wrapT=33071": { wrapT: ["CLAMP_TO_EDGE"] }, "sampler.wrapT=33648": { wrapT: ["MIRRORED_REPEAT"] },
    "behaviour.wrap-negative-coordinates": { region: ["negative"] },
    "behaviour.npot-texture-wrap": { atlas: ["npot"] },
    "sampler.minFilter=9987": { filter: ["mipmapped"] }
  },
  coverNotes: { "sampler.minFilter=9987": "only as a carrier of the non-power-of-two + mipmaps path (the window is magnified 7x: level 0); the minification itself is sampler.minFilter" },
  mutants,
  build(p, cell) {
    const region = String(p.region);
    const npot = p.atlas === "npot";
    const sU = windowOf(region, wrapOf(p, "wrapS"));
    const sV = windowOf(region, wrapOf(p, "wrapT"));
    const mip = p.filter === "mipmapped";
    cell.addUvMarker({
      id: "wrap", oracle: "uvSelect", center: [0, 0], size: [0.84, 0.84], layer: 1,
      atlas: { key: `wrap_atlas_${npot ? "npot" : "pot"}_${checkTile(region, wrapOf(p, "wrapS"))}${checkTile(region, wrapOf(p, "wrapT"))}`, image: atlasFor(p) },
      sampler: { magFilter: mip ? 9729 : 9728, minFilter: mip ? 9987 : 9728, wrapS: WRAP_GL[wrapOf(p, "wrapS")], wrapT: WRAP_GL[wrapOf(p, "wrapT")] },
      uv: { u: sU, v: sV }, samplePoints: pointsOf(npot)
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return colours(viewer, markers, viewer);
  }
});
