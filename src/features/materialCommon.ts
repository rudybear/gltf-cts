/** Shared bits of the material / texture modules: glyph plates, marker helpers, parameter parsing. */
import type { CellBuilder } from "../cell/cell";
import type { StackSim } from "../oracle/material";
import type { SamplePoint } from "../oracle/types";
import { GREEN, RED } from "../raster/markers";
import { RGBAImage, type RGBA } from "../raster/image";
import type { SamplerSpec } from "../cell/scene";

export const LINEAR_CLAMP: SamplerSpec = { magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 };
export const NEAREST_CLAMP: SamplerSpec = { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 };
export const FULL_UV = { u: [0, 1] as [number, number], v: [0, 1] as [number, number] };

/** Tile with a coloured background and a glyph (check or cross) drawn in `fg`; alpha of both is kept exactly. */
export function glyphTile(kind: "check" | "cross", size: number, bg: RGBA, fg: RGBA, strokeWidth = 12): RGBAImage {
  const img = new RGBAImage(size, size, bg);
  const k = size / 128;
  const w = strokeWidth * k;
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    // alpha-preserving thick line (RGBAImage.line blends and would alter alpha)
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * i) / steps;
      for (let dy = -Math.ceil(w / 2); dy <= Math.ceil(w / 2); dy++)
        for (let dx = -Math.ceil(w / 2); dx <= Math.ceil(w / 2); dx++)
          if (Math.hypot(dx, dy) <= w / 2) img.set(Math.round(x + dx), Math.round(y + dy), fg);
    }
  };
  if (kind === "check") {
    line(34 * k, 66 * k, 55 * k, 88 * k);
    line(55 * k, 88 * k, 96 * k, 38 * k);
  } else {
    line(32 * k, 32 * k, 96 * k, 96 * k);
    line(96 * k, 32 * k, 32 * k, 96 * k);
  }
  return img;
}

/** Solid green (check) or red (cross) plate with a white glyph; `alpha8` is written to every texel. */
export function plateArt(kind: "check" | "cross", size = 64, alpha8 = 255): RGBAImage {
  const fill: RGBA = [...(kind === "check" ? GREEN : RED)] as RGBA;
  fill[3] = alpha8;
  return glyphTile(kind, size, fill, [255, 255, 255, alpha8]);
}

/** Flat-region sample points of a plate (corners and top-middle never touch the glyph). */
export const FLAT_POINTS: SamplePoint[] = [
  { s: 0.1, t: 0.1 },
  { s: 0.9, t: 0.1 },
  { s: 0.1, t: 0.9 },
  { s: 0.9, t: 0.9 },
  { s: 0.5, t: 0.06 }
];

/** Register a stack marker: the box of the top layer plus the simulatable layer description. */
export function addStackMarker(cell: CellBuilder, id: string, center: [number, number], size: [number, number], topLayer: number, sim: StackSim, points: SamplePoint[] = FLAT_POINTS): void {
  cell.addMarker({ id, oracle: "reveal", box: cell.boxOf(center, size, topLayer), expected: "green", samplePoints: points, sim });
}

/** Sample point on the check stroke of a glyphTile (fraction of the tile). */
export const CHECK_POINT: SamplePoint = { s: 75.5 / 128, t: 63 / 128 };

export const str = (v: unknown): string => String(v);
