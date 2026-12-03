import type { Doc } from "../builder/doc";
import type { Box, MarkerMeta } from "../oracle/types";
import { addLabelQuad, CellBuilder, unionBox } from "./cell";
import { SceneBuilder } from "./scene";

export interface CellSpec {
  /** Node name, e.g. "wrapS=REPEAT,wrapT=CLAMP_TO_EDGE". */
  name: string;
  labelLines: string[];
  /** Backplate size of a single-cell asset (default 1 x 1). */
  size?: [number, number];
  build(cell: CellBuilder): void;
  /** Single-cell assets only: adjust the finished document (scenes etc.). */
  finalize?(doc: Doc): void;
}

export interface SceneSpec {
  minVersion?: "2.0" | "2.1";
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export interface AssetResult {
  doc: Doc;
  markers: MarkerMeta[];
  bounds: Box;
}

export const SHEET_PITCH_X = 1.25;
export const SHEET_PITCH_Y = 1.6;

/** One cell in its own asset, centred at the origin. */
export function composeCell(spec: CellSpec, sceneSpec: SceneSpec = {}): AssetResult {
  const scene = new SceneBuilder(sceneSpec);
  const cell = new CellBuilder(scene, spec.name, spec.labelLines, [0, 0], spec.size);
  spec.build(cell);
  const r = cell.finish();
  const doc = scene.finish(spec.name, [r.node, ...(r.extraRoots ?? [])]);
  spec.finalize?.(doc);
  return { doc, markers: r.markers, bounds: r.bounds };
}

/**
 * Lay N cells out in a grid inside ONE asset (one node per cell, named by params) with a
 * title label above. Images, samplers, textures and materials are deduplicated by the scene.
 */
export function composeSheet(
  title: string,
  cells: CellSpec[],
  sceneSpec: SceneSpec = {},
  columns = Math.max(1, Math.ceil(Math.sqrt(cells.length)))
): AssetResult {
  const scene = new SceneBuilder(sceneSpec);
  const roots: number[] = [];
  const markers: MarkerMeta[] = [];
  let bounds: Box | null = null;
  cells.forEach((spec, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const origin: [number, number] = [col * SHEET_PITCH_X, -row * SHEET_PITCH_Y];
    const cell = new CellBuilder(scene, spec.name, spec.labelLines, origin);
    spec.build(cell);
    const r = cell.finish();
    roots.push(r.node, ...(r.extraRoots ?? []));
    markers.push(...r.markers);
    bounds = unionBox(bounds, r.bounds);
  });
  const width = (columns - 1) * SHEET_PITCH_X + 1;
  const t = addLabelQuad(scene, "title", [title], width, 0.3, { scale: 3 });
  const cx = ((columns - 1) * SHEET_PITCH_X) / 2;
  const ty = 0.5 + 0.2 + t.h / 2;
  scene.doc.json.nodes[t.node].translation = [Math.round(cx * 1e4) / 1e4, Math.round(ty * 1e4) / 1e4, 0];
  roots.unshift(t.node);
  bounds = unionBox(bounds, { min: [cx - t.w / 2, ty - t.h / 2, 0], max: [cx + t.w / 2, ty + t.h / 2, 0] });
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
  const b = bounds as unknown as Box;
  return { doc: scene.finish(title, roots), markers, bounds: { min: b.min.map(r6) as Box["min"], max: b.max.map(r6) as Box["max"] } };
}
