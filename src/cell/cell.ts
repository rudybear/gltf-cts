import type { Box, MarkerMeta, OracleKind, SamplePoint } from "../oracle/types";
import { renderLabel } from "../raster/font";
import type { RGBAImage } from "../raster/image";
import type { MaterialDef, SamplerSpec, SceneBuilder } from "./scene";

/** Cell geometry (world units). A cell is CELL_SIZE x CELL_SIZE in XY, facing +Z. */
export const CELL_SIZE = 1;
export const LAYER_DZ = 0.01;
export const LABEL_GAP = 0.04;
export const LABEL_MAX_H = 0.3;
const PLATE_COLOR: [number, number, number, number] = [0.45, 0.45, 0.45, 1];
const LABEL_SAMPLER: SamplerSpec = { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 };

export interface QuadSpec {
  name: string;
  center: [number, number];
  size: [number, number];
  /** z layer; the quad sits at z = layer * LAYER_DZ. */
  layer: number;
  material: MaterialDef;
  uv?: { u: [number, number]; v: [number, number] };
}

export interface TexturedMarkerSpec {
  id: string;
  oracle: OracleKind;
  center: [number, number];
  size: [number, number];
  layer: number;
  atlas: { key: string; image: RGBAImage };
  sampler: SamplerSpec | null;
  uv: { u: [number, number]; v: [number, number] };
  samplePoints: SamplePoint[];
}

export interface CellResult {
  node: number;
  /** Extra scene roots that must not sit under the cell node (e.g. skinned mesh nodes). */
  extraRoots?: number[];
  markers: MarkerMeta[];
  bounds: Box;
}

export function unionBox(a: Box | null, b: Box): Box {
  if (!a) return { min: [...b.min], max: [...b.max] };
  return {
    min: [0, 1, 2].map((i) => Math.min(a.min[i], b.min[i])) as Box["min"],
    max: [0, 1, 2].map((i) => Math.max(a.max[i], b.max[i])) as Box["max"]
  };
}

/** Add a label quad (dark text on light) as a node; returns {node, width, height}. */
const r = (x: number) => Math.round(x * 1e4) / 1e4;

export function addLabelQuad(
  scene: SceneBuilder,
  name: string,
  lines: string[],
  maxW: number,
  maxH: number,
  opts: { scale?: number } = {}
): { node: number; w: number; h: number } {
  const label = renderLabel(lines, { scale: opts.scale ?? 2 });
  const img = label.image;
  let w = maxW;
  let h = (w * label.height) / label.width;
  if (h > maxH) {
    h = maxH;
    w = (h * label.width) / label.height;
  }
  w = r(w);
  h = r(h);
  const mat = scene.material({ name: "label", image: { name: "label", image: img }, sampler: LABEL_SAMPLER });
  const mesh = scene.quadMesh(`${name}.mesh`, w, h, mat, { u: [0, r(label.width / img.width)], v: [0, r(label.height / img.height)] });
  return { node: scene.node({ name, mesh }), w, h };
}

/**
 * Standard test cell: neutral backplate (z = 0), marker/test-object layers at small +z
 * offsets, and a label quad below the cell with the parameter text.
 */
export class CellBuilder {
  private children: number[] = [];
  private markers: MarkerMeta[] = [];
  private extraRoots: number[] = [];
  private bounds: Box;

  constructor(
    readonly scene: SceneBuilder,
    readonly name: string,
    readonly labelLines: string[],
    readonly origin: [number, number] = [0, 0],
    /** Backplate size (default CELL_SIZE x CELL_SIZE); grid-style tests (interactivity) use a larger plate. */
    readonly size: [number, number] = [CELL_SIZE, CELL_SIZE]
  ) {
    const half = size[1] / 2;
    const halfW = size[0] / 2;
    const plateMat = scene.material({ name: "backplate", baseColorFactor: PLATE_COLOR });
    const plate = scene.quadMesh("backplate", size[0], size[1], plateMat);
    this.children.push(scene.node({ name: "backplate", mesh: plate }));
    this.bounds = {
      min: [origin[0] - halfW, origin[1] - half, 0],
      max: [origin[0] + halfW, origin[1] + half, 0]
    };

    const lbl = addLabelQuad(scene, "label", labelLines, size[0], LABEL_MAX_H);
    const ly = -half - LABEL_GAP - lbl.h / 2;
    scene.doc.json.nodes[lbl.node].translation = [0, Math.round(ly * 1e4) / 1e4, 0];
    this.children.push(lbl.node);
    this.bounds = unionBox(this.bounds, {
      min: [origin[0] - lbl.w / 2, origin[1] + ly - lbl.h / 2, 0],
      max: [origin[0] + lbl.w / 2, origin[1] + ly + lbl.h / 2, 0]
    });
  }

  /** Add a flat quad object at a z layer; returns its node index. */
  addQuad(q: QuadSpec): number {
    const mat = this.scene.material(q.material);
    const mesh = this.scene.quadMesh(q.name, q.size[0], q.size[1], mat, q.uv);
    const node = this.scene.node({ name: q.name, mesh, translation: [q.center[0], q.center[1], q.layer * LAYER_DZ] });
    this.children.push(node);
    return node;
  }

  /** World-space AABB of a quad placed in this cell. */
  boxOf(center: [number, number], size: [number, number], layer: number): Box {
    const z = layer * LAYER_DZ;
    const r = (x: number) => Math.round(x * 1e6) / 1e6;
    return {
      min: [r(this.origin[0] + center[0] - size[0] / 2), r(this.origin[1] + center[1] - size[1] / 2), z],
      max: [r(this.origin[0] + center[0] + size[0] / 2), r(this.origin[1] + center[1] + size[1] / 2), z]
    };
  }

  /** Attach an already-created node (built via `scene.node` / `scene.doc.push`) under the cell node. */
  addChild(node: number): void {
    this.children.push(node);
  }

  /** Add a node as an additional scene root instead of a cell child. */
  addRoot(node: number): void {
    this.extraRoots.push(node);
  }

  /** Attach an already-built node (e.g. from materialQuad.ts) to this cell. */
  addNode(node: number): void {
    this.children.push(node);
  }

  addMarker(m: Omit<MarkerMeta, "cell">): void {
    this.markers.push({ ...m, cell: this.name });
  }

  /** A textured quad whose pixels at `samplePoints` must read green in a correct viewer. */
  addUvMarker(s: TexturedMarkerSpec): void {
    this.addQuad({
      name: `marker.${s.id}`,
      center: s.center,
      size: s.size,
      layer: s.layer,
      material: { name: `marker.${s.id}`, image: { name: s.atlas.key, image: s.atlas.image }, sampler: s.sampler },
      uv: s.uv
    });
    this.addMarker({
      id: s.id,
      oracle: s.oracle,
      box: this.boxOf(s.center, s.size, s.layer),
      expected: "green",
      samplePoints: s.samplePoints,
      uvSelect: { atlas: s.atlas.key, u: s.uv.u, v: s.uv.v }
    });
  }

  finish(): CellResult {
    const node = this.scene.node({
      name: this.name,
      translation: [this.origin[0], this.origin[1], 0],
      children: this.children
    });
    const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
    const b = this.bounds;
    return {
      node,
      ...(this.extraRoots.length ? { extraRoots: this.extraRoots } : {}),
      markers: this.markers,
      bounds: { min: b.min.map(r6) as Box["min"], max: b.max.map(r6) as Box["max"] }
    };
  }
}
