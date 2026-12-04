/**
 * Shared pieces of the geometric (occlusion / reveal) feature modules: images, the red X plate
 * that sits under every test, ✓ marker metadata, material helpers and the mutant helper.
 *
 * Convention: a red X plate (mesh "x.plate", layer 1, 0.80 wide) sits at the cell centre; the
 * feature under test places a green ✓ plate (mesh "check.*", layer 2, 0.86 wide so no red fringe
 * shows) fully over it, but only when the feature is read correctly.
 */
import type { Doc } from "../../builder/doc";
import { f32 } from "../../builder/bytes";
import { LAYER_DZ, type CellBuilder } from "../../cell/cell";
import type { SamplerSpec } from "../../cell/scene";
import type { EvalOptions } from "../../oracle/sceneEval";
import type { SamplePoint } from "../../oracle/types";
import { RGBAImage, type RGBA } from "../../raster/image";
import { checkMark, composeAtlas, crossMark, CHECK_STROKE_POINT } from "../../raster/markers";
import type { Mutant, Params } from "../types";

export const X_SIZE = 0.8;
export const CHECK_SIZE = 0.86;
export const X_LAYER = 1;
export const CHECK_LAYER = 2;
export const CHECK_Z = CHECK_LAYER * LAYER_DZ;
export const NEAREST_CLAMP: SamplerSpec = { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 };

export interface UvWin {
  u: [number, number];
  v: [number, number];
}
/** 2x2 atlas (256 px, 128 px tiles, 20 px frames): [check, X; X, X]. */
export const ATLAS_TL = "geom_atlas_tl";
/** 2x2 atlas: [X, X; check, X]. */
export const ATLAS_BL = "geom_atlas_bl";
/** 256 px atlas of 5x5 tiles of 51 px: check at (0,0), X elsewhere, green bleed around the check. 0.2 = 51/255 is exact for unorm8/unorm16. */
export const GRID5 = "geom_grid5";
/** 512x128 strip of four tiles: [X, check, X, X] (a morph / texcoord that overshoots to either side lands on a red X tile). */
export const STRIP3 = "geom_strip3";
/** One 128 px tile: orange-red check on black. Multiplied by COLOR_0 (0,1,1) it becomes the green check. */
export const TINTED = "geom_tinted";

/** Check windows are inset by 1.5 texels so edge fragments never sample the neighbouring (red) tile. */
const INSET = 0.006;
export const CHECK_TL: UvWin = { u: [INSET, 0.5 - INSET], v: [INSET, 0.5 - INSET] };
export const X_TL: UvWin = { u: [0.5, 1], v: [0, 0.5] };
export const CHECK_BL: UvWin = { u: [INSET, 0.5 - INSET], v: [0.5 + INSET, 1 - INSET] };
export const X_TR: UvWin = { u: [0.5, 1], v: [0, 0.5] };
export const CHECK_GRID5: UvWin = { u: [0, 0.2], v: [0, 0.2] };
export const FULL: UvWin = { u: [0, 1], v: [0, 1] };

export const ORANGE: RGBA = [255, 150, 60, 255];
const T = 128;
const F = 20;
const GREEN_RGBA: RGBA = [0, 150, 60, 255];
const RED_RGBA: RGBA = [205, 30, 30, 255];
/** Paint a green bleed margin of `pad` texels around the check tile at (x0, y0) so edge texels never read a neighbouring X tile. */
function withCheck(atlas: RGBAImage, check: RGBAImage, x0: number, y0: number, pad: number): RGBAImage {
  atlas.fillRect(x0 - pad, y0 - pad, check.width + 2 * pad, check.height + 2 * pad, GREEN_RGBA);
  atlas.blit(check, x0, y0);
  return atlas;
}
const memo = new Map<string, RGBAImage>();
const once = (k: string, make: () => RGBAImage) => {
  let v = memo.get(k);
  if (!v) memo.set(k, (v = make()));
  return v;
};

function tintedTile(): RGBAImage {
  const img = new RGBAImage(T, T, [0, 0, 0, 255]);
  img.fillRect(0, 0, T, F, ORANGE);
  img.fillRect(0, T - F, T, F, ORANGE);
  img.fillRect(0, 0, F, T, ORANGE);
  img.fillRect(T - F, 0, F, T, ORANGE);
  img.line(34, 66, 55, 88, 12, ORANGE);
  img.line(55, 88, 96, 38, 12, ORANGE);
  return img;
}

/** Images by the name they carry in the generated glTF (used by the CPU evaluator's texture lookup). */
export function geomImage(name: string): RGBAImage | undefined {
  switch (name) {
    case ATLAS_TL:
      return once(name, () => composeAtlas([[checkMark(T, { frame: F }), crossMark(T, { frame: F })], [crossMark(T, { frame: F }), crossMark(T, { frame: F })]]));
    case ATLAS_BL:
      return once(name, () => composeAtlas([[crossMark(T, { frame: F }), crossMark(T, { frame: F })], [checkMark(T, { frame: F }), crossMark(T, { frame: F })]]));
    case GRID5:
      return once(name, () => {
        const tile = 51;
        const rows: RGBAImage[][] = [];
        for (let y = 0; y < 5; y++) rows.push(Array.from({ length: 5 }, () => crossMark(tile, { frame: 8 })));
        // 256 px (power of two): 0.2 * 256 = 51.2 texels, so the window spills 0.2 texel past the tile into the green bleed margin
        const img = new RGBAImage(256, 256, RED_RGBA);
        img.blit(composeAtlas(rows), 0, 0);
        return withCheck(img, checkMark(tile, { frame: 8 }), 0, 0, 6);
      });
    case STRIP3:
      return once(name, () => composeAtlas([[crossMark(T, { frame: F }), checkMark(T, { frame: F }), crossMark(T, { frame: F }), crossMark(T, { frame: F })]]));
    case TINTED:
      return once(name, tintedTile);
    default:
      return undefined;
  }
}

/** Sample points as fractions of a ✓ tile: four frame-band midpoints plus a point on the stroke. */
export function tileSamples(tile: number, frame: number): SamplePoint[] {
  const m = frame / 2 / tile;
  return [
    { s: m, t: 0.5 },
    { s: 1 - m, t: 0.5 },
    { s: 0.5, t: m },
    { s: 0.5, t: 1 - m },
    { ...CHECK_STROKE_POINT }
  ];
}
export const SAMPLES_128 = tileSamples(128, 20);
export const SAMPLES_GRID5 = tileSamples(51, 8);

export function atlasMaterial(cell: CellBuilder, image: string, name = image): number {
  return cell.scene.material({ name, image: { name: image, image: geomImage(image)! }, sampler: NEAREST_CLAMP });
}

/** The red X plate every geometric test hides (or reveals). */
export function addXPlate(cell: CellBuilder, win: UvWin = X_TL, atlas = ATLAS_TL, size: [number, number] = [X_SIZE, X_SIZE]): void {
  cell.addQuad({
    name: "x.plate",
    center: [0, 0],
    size,
    layer: X_LAYER,
    material: { name: "x", image: { name: atlas, image: geomImage(atlas)! }, sampler: NEAREST_CLAMP },
    uv: win
  });
}

/** Register the ✓ plate as the cell's marker (expected green at the sample points). */
export function addCheckMarker(
  cell: CellBuilder,
  opts: { samples?: SamplePoint[]; oracle?: "occlude" | "reveal" | "subtractive" | "goldenOnly"; id?: string; size?: [number, number] } = {}
): void {
  cell.addMarker({
    id: opts.id ?? "check",
    oracle: opts.oracle ?? "occlude",
    box: cell.boxOf([0, 0], opts.size ?? [CHECK_SIZE, CHECK_SIZE], CHECK_LAYER),
    expected: "green",
    samplePoints: opts.samples ?? SAMPLES_128
  });
}

/** Corner order of every plate: BL, BR, TR, TL (counter-clockwise seen from +Z). */
export const corners = (size = CHECK_SIZE, z = CHECK_Z, height = size): [number, number, number][] => {
  const h = size / 2;
  const v = height / 2;
  return [[-h, -v, z], [h, -v, z], [h, v, z], [-h, v, z]];
};

/** Run `fn` on the primitives of the ✓ meshes only ("check.*"); wrong-viewer rewrites must not also destroy the red X plate. */
export function forCheckPrims(json: any, fn: (prim: any) => void): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const m of json.meshes) if (String(m.name).startsWith("check")) for (const pr of m.primitives) fn(pr);
}
/** UVs matching `corners`: BL, BR, TR, TL, with t running from the top edge down. */
export const cornerUvs = (w: UvWin): [number, number][] => [[w.u[0], w.v[1]], [w.u[1], w.v[1]], [w.u[1], w.v[0]], [w.u[0], w.v[0]]];

export const flat = (a: number[][]): number[] => a.flat();
export const bounds = (pts: number[][]): { min: number[]; max: number[] } => {
  const r = pts.map((p) => p.map(Math.fround));
  return {
    min: [0, 1, 2].map((i) => Math.min(...r.map((p) => p[i]))),
    max: [0, 1, 2].map((i) => Math.max(...r.map((p) => p[i])))
  };
};

/** Add a bufferView in buffer 0 (4-byte aligned). */
export const view0 = (doc: Doc, bytes: Uint8Array, extra: Record<string, unknown> = {}): number => doc.addView(bytes, extra);
export const floatBytes = f32;

/** Static NORMAL accessor (+Z) for `n` vertices. */
export const normalsZ = (doc: Doc, n: number): number => doc.addFloats(Array.from({ length: n }, () => [0, 0, 1]).flat(), "VEC3");

export const GREEN_FACTOR: [number, number, number, number] = [0, 0.305, 0.045, 1]; // linear value of the marker green

export interface MutantSpec {
  id: string;
  description: string;
  /** Does this wrong viewer change what the cell shows for these parameters? */
  effective(p: Params): boolean;
  /** Spec ids this mutant breaks (see Mutant.covers); omit to count it for every id of the module. */
  covers?: string[];
  rewrite?(json: any, p: Params): void; // eslint-disable-line @typescript-eslint/no-explicit-any
  evalOptions?: EvalOptions;
}

/**
 * Build a Mutant. `mutate(p)` returns the params of the broken viewer: `p` itself when the mutant
 * cannot change the result (the manifest then omits it), otherwise `p` plus `viewer: <id>`.
 */
export function mutant(s: MutantSpec): Mutant {
  return {
    id: s.id,
    description: s.description,
    ...(s.covers ? { covers: s.covers } : {}),
    mutate: (p) => (s.effective(p) ? { ...p, viewer: s.id } : p),
    rewrite: s.rewrite,
    evalOptions: s.evalOptions
  };
}
