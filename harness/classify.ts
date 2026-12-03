/** Pure pixel classification of marker regions (no node:/DOM imports). */
import type { MarkerMeta } from "../src/oracle/types";
import { classifyColour } from "../src/raster/markers";
import { projectBox, shrinkRect, type OrthoCamera, type PixelRect } from "./camera";
import { THRESHOLDS, type Thresholds } from "./thresholds";

/** RGBA8 pixels, row-major, top row first. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface RegionStats {
  /** Pixels classified. */
  n: number;
  green: number;
  red: number;
  other: number;
  /** Mean colour (RGB, 0..255) of the classified pixels. */
  mean: [number, number, number];
}

export interface MarkerStats extends RegionStats {
  id: string;
  cell?: string;
  oracle: MarkerMeta["oracle"];
  /** How pixels were chosen: shrunken rectangle, sample-point patches, or nothing (off-screen). */
  mode: "area" | "points";
  /** Fractions of n. */
  fGreen: number;
  fRed: number;
  /** Camera tests: a region that must show no red (clipped geometry); green is not required. */
  forbidRed?: true;
  /** Animated marker (a frame of `MarkerMeta.timed`): any failing sample point counts (see THRESHOLDS.timedGreenMin). */
  timed?: true;
  /** comparePair / mustDiffer only: reference marker id and max-channel difference of the mean colours. */
  pair?: { with: string; diff: number };
}

const emptyStats = (): RegionStats => ({ n: 0, green: 0, red: 0, other: 0, mean: [0, 0, 0] });

/** Classify the pixels whose centres lie inside the rectangle. */
export function regionStats(img: Pixels, r: PixelRect): RegionStats {
  const s = emptyStats();
  const sum = [0, 0, 0];
  const xa = Math.max(0, Math.ceil(r.x0 - 0.5));
  const xb = Math.min(img.width - 1, Math.floor(r.x1 - 0.5));
  const ya = Math.max(0, Math.ceil(r.y0 - 0.5));
  const yb = Math.min(img.height - 1, Math.floor(r.y1 - 0.5));
  for (let y = ya; y <= yb; y++)
    for (let x = xa; x <= xb; x++) {
      const i = (y * img.width + x) * 4;
      const px = [img.data[i], img.data[i + 1], img.data[i + 2]];
      const c = classifyColour(px);
      s[c]++;
      s.n++;
      for (let k = 0; k < 3; k++) sum[k] += px[k];
    }
  if (s.n) s.mean = sum.map((v) => v / s.n) as [number, number, number];
  return s;
}

/** Merge several regions' counts (pooled fractions and pixel-weighted mean). */
export function mergeStats(list: RegionStats[]): RegionStats {
  const s = emptyStats();
  const sum = [0, 0, 0];
  for (const r of list) {
    s.n += r.n; s.green += r.green; s.red += r.red; s.other += r.other;
    for (let k = 0; k < 3; k++) sum[k] += r.mean[k] * r.n;
  }
  if (s.n) s.mean = sum.map((v) => v / s.n) as [number, number, number];
  return s;
}

/** Max per-channel absolute difference of two colours (0..255). */
export const colourDistance = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

const frac = (n: number, total: number) => (total ? n / total : 0);

/**
 * Stats for one marker. With `samplePoints` (uvSelect-style markers whose art is white with a few
 * coloured features) small patches are classified around each point; otherwise the marker rectangle,
 * shrunk by `t.shrink`, is classified as a whole.
 */
export function markerStats(img: Pixels, size: { width: number; height: number }, cam: OrthoCamera, m: MarkerMeta, t: Thresholds = THRESHOLDS): MarkerStats {
  // camera tests carry the rectangle on the screen (viewport fractions); the others are projected through the fixed front camera
  const rect = m.screenBox
    ? { x0: m.screenBox.x0 * size.width, y0: m.screenBox.y0 * size.height, x1: m.screenBox.x1 * size.width, y1: m.screenBox.y1 * size.height }
    : projectBox(cam, size, m.box);
  let region: RegionStats;
  let mode: MarkerStats["mode"];
  if (m.samplePoints?.length && m.oracle !== "comparePair" && m.oracle !== "mustDiffer" && m.oracle !== "goldenOnly") {
    mode = "points";
    const w = rect.x1 - rect.x0;
    const h = rect.y1 - rect.y0;
    const rad = Math.max(1, Math.min(3, Math.round(Math.min(w, h) / t.patchDivisor)));
    region = mergeStats(
      m.samplePoints.map((p) => {
        const cx = rect.x0 + p.s * w;
        const cy = rect.y0 + p.t * h;
        return regionStats(img, { x0: cx - rad, y0: cy - rad, x1: cx + rad, y1: cy + rad });
      })
    );
  } else {
    mode = "area";
    region = regionStats(img, shrinkRect(rect, t.shrink));
  }
  return { id: m.id, cell: m.cell, oracle: m.oracle, mode, ...region, fGreen: frac(region.green, region.n), fRed: frac(region.red, region.n), ...(m.forbidRed ? { forbidRed: true as const } : {}), ...(m.timed ? { timed: true as const } : {}) };
}

/** Stats for every marker of an asset; comparePair markers also get the colour distance to their reference. */
export function assetStats(img: Pixels, size: { width: number; height: number }, cam: OrthoCamera, markers: MarkerMeta[], t: Thresholds = THRESHOLDS): MarkerStats[] {
  const stats = markers.map((m) => markerStats(img, size, cam, m, t));
  markers.forEach((m, i) => {
    if ((m.oracle !== "comparePair" && m.oracle !== "mustDiffer") || !m.pairWith) return;
    const j = markers.findIndex((o, k) => k !== i && o.id === m.pairWith && o.cell === m.cell);
    if (j >= 0) stats[i].pair = { with: m.pairWith, diff: colourDistance(stats[i].mean, stats[j].mean) };
  });
  return stats;
}

/** goldenOnly markers (and comparePair markers without a resolvable reference) carry no assertion. */
export const isAsserted = (s: MarkerStats): boolean => (s.oracle === "comparePair" || s.oracle === "mustDiffer" ? !!s.pair : s.oracle !== "goldenOnly");

/** Real asset: does this marker show what a correct viewer shows? */
export function markerPasses(s: MarkerStats, t: Thresholds = THRESHOLDS): boolean {
  if (s.n === 0) return false;
  if (s.forbidRed) return s.fRed <= t.realRedMax;
  if (s.timed) return s.fGreen >= t.timedGreenMin && s.fRed <= t.timedRedMax;
  if (s.oracle === "comparePair") return !!s.pair && s.pair.diff <= t.pairTolerance;
  // mustDiffer: the extension (or parameter) must change the look by more than the tolerance
  if (s.oracle === "mustDiffer") return !!s.pair && s.pair.diff > t.differMin;
  // mustRefuse: the render must NOT show the red X (a correct viewer refuses to load; one that loads anyway shows it)
  if (s.oracle === "mustRefuse") return s.fRed < t.mutantRedMin;
  return s.fGreen >= (s.mode === "points" ? t.pointsGreenMin : t.realGreenMin) && s.fRed <= t.realRedMax;
}

/** Mutant render: does this marker visibly show the failure? */
export function markerCatches(s: MarkerStats, t: Thresholds = THRESHOLDS): boolean {
  if (s.n === 0) return false;
  if (s.forbidRed) return s.fRed >= t.mutantRedMin;
  if (s.timed) return s.fGreen < t.timedGreenMin || s.fRed > t.timedRedMax;
  if (s.oracle === "comparePair") return !!s.pair && s.pair.diff > t.pairTolerance;
  if (s.oracle === "mustDiffer") return !!s.pair && s.pair.diff <= t.pairTolerance;
  if (s.oracle === "mustRefuse") return s.fRed >= t.mutantRedMin;
  return s.fRed >= (s.mode === "points" ? t.pointsRedMin : t.mutantRedMin) || s.fGreen < (s.mode === "points" ? t.pointsGreenMin : t.mutantGreenMax);
}

export type Verdict = "pass" | "fail" | "info";
export type MutantVerdict = "caught" | "missed" | "info";

export function judgeReal(stats: MarkerStats[], t: Thresholds = THRESHOLDS): Verdict {
  const asserted = stats.filter(isAsserted);
  if (!asserted.length) return "info";
  return asserted.every((s) => markerPasses(s, t)) ? "pass" : "fail";
}
export function judgeMutant(stats: MarkerStats[], t: Thresholds = THRESHOLDS): MutantVerdict {
  const asserted = stats.filter(isAsserted);
  if (!asserted.length) return "info";
  return asserted.some((s) => markerCatches(s, t)) ? "caught" : "missed";
}

/** Fraction of the whole frame classified red (same classifier as the markers). */
export function redFraction(img: Pixels): number {
  let red = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) if (classifyColour([img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]) === "red") red++;
  return n ? red / n : 0;
}
