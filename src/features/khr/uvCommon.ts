/**
 * Shared helpers of the KHR_* (non-material) extension modules: a quad with arbitrary per-vertex UVs (and an optional second
 * set), reading / rewriting float accessors of an embedded buffer (mutant rewrites bake what a broken viewer would compute into
 * the data), the four-tile check atlases, and sample-point helpers. Browser-safe.
 */
import { dataUri, f32, fromDataUri } from "../../builder/bytes";
import type { CellBuilder } from "../../cell/cell";
import type { SamplerSpec } from "../../cell/scene";
import type { SamplePoint } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { checkMark, classifyColour, composeAtlas, crossMark, CHECK_STROKE_POINT } from "../../raster/markers";

export type GltfJson = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type V2 = [number, number];

export const NEAREST_REPEAT: SamplerSpec = { magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 };
export const NEAREST_CLAMP: SamplerSpec = { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 };

/** Sample points as fractions of a check tile (128 texels, 20 texel frame): four frame-band midpoints and a point on the check stroke. */
export const TILE_SAMPLES: SamplePoint[] = (() => {
  const m = 20 / 2 / 128;
  // 0.53 rather than 0.5 along a band: a transformed sample point must never sit exactly on a texel boundary (float-rounding ambiguity)
  return [{ s: m, t: 0.53 }, { s: 1 - m, t: 0.53 }, { s: 0.53, t: m }, { s: 0.53, t: 1 - m }, { ...CHECK_STROKE_POINT }];
})();

/** Window inside a 2x2 atlas tile, inset by 1.5 texels of 256 so edge fragments never read the neighbouring tile. */
export const TILE_INSET = 0.006;
/** UV rectangle of tile k (0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right) of a 2x2 atlas. */
export function tileWindow(k: number): { u: V2; v: V2 } {
  const c = k % 2, r = Math.floor(k / 2);
  return { u: [c * 0.5 + TILE_INSET, c * 0.5 + 0.5 - TILE_INSET], v: [r * 0.5 + TILE_INSET, r * 0.5 + 0.5 - TILE_INSET] };
}
const atlasMemo = new Map<number, RGBAImage>();
/** 256x256 atlas of 2x2 tiles of 128 texels: tile `k` is the green check, the other three are red X tiles. */
export function checkAtlas(k: number): RGBAImage {
  let a = atlasMemo.get(k);
  if (!a) {
    const tile = (i: number) => (i === k ? checkMark(128, { frame: 20 }) : crossMark(128, { frame: 20 }));
    a = composeAtlas([[tile(0), tile(1)], [tile(2), tile(3)]]);
    atlasMemo.set(k, a);
  }
  return a;
}
export const atlasName = (prefix: string, k: number): string => `${prefix}_atlas_${k}`;

/** Nearest-texel sample with REPEAT wrapping. */
export function sampleRepeat(img: RGBAImage, u: number, v: number): number[] {
  const wrap = (c: number) => c - Math.floor(c);
  const x = Math.min(img.width - 1, Math.floor(wrap(u) * img.width));
  const y = Math.min(img.height - 1, Math.floor(wrap(v) * img.height));
  return img.get(x, y);
}
export const colourOf = (px: number[]) => classifyColour(px);

/** Bilinear position inside a quad whose corners are BL, BR, TR, TL; (s, t) = fractions from the left / from the top. */
export function atQuad(c: V2[], s: number, t: number): V2 {
  const [bl, br, tr, tl] = c;
  const lerp = (a: V2, b: V2, k: number): V2 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const bottom = lerp(bl, br, s);
  const top = lerp(tl, tr, s);
  return lerp(top, bottom, t);
}

/** Round to 6 decimals so generated floats are stable text. */
export const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;

export interface QuadOpts {
  name: string;
  center: V2;
  size: V2;
  layer: number;
  material: number;
  /** TEXCOORD_n corners in the order BL, BR, TR, TL. */
  uvs?: V2[][];
  normals?: boolean;
  /** Emit TANGENT (1, 0, 0, 1) on every vertex (a normalTexture needs it for a deterministic frame). */
  tangent?: boolean;
}
/** A quad (positions BL, BR, TR, TL; indices 0,1,2 / 0,2,3) with any number of TEXCOORD sets; returns the node index. */
export function addUvQuad(cell: CellBuilder, q: QuadOpts): number {
  const scene = cell.scene;
  const doc = scene.doc;
  const hw = q.size[0] / 2, hh = q.size[1] / 2;
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0], [-hw, -hh, 0], [hw, hh, 0])
  };
  if (q.normals !== false) attributes.NORMAL = doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3");
  if (q.tangent) attributes.TANGENT = doc.addFloats([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], "VEC4");
  (q.uvs ?? []).forEach((set, i) => { attributes[`TEXCOORD_${i}`] = doc.addTexCoords(set.flatMap((p) => [r6(p[0]), r6(p[1])])); });
  const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: q.name, primitives: [{ attributes, indices, material: q.material, mode: 4 }] });
  const node = scene.node({ name: q.name, mesh, translation: [q.center[0], q.center[1], q.layer * 0.01] });
  cell.addChild(node);
  return node;
}

/** Float32 contents of an accessor (VEC2 / VEC3 / ... flat) of a document whose buffer 0 is a data URI (the embedded rendition). */
export function readFloats(json: GltfJson, accessor: number): number[] {
  const a = json.accessors[accessor];
  const bv = json.bufferViews[a.bufferView];
  const bytes = fromDataUri(json.buffers[bv.buffer ?? 0].uri);
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as string]! * a.count;
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset + off, n * 4);
  return Array.from({ length: n }, (_, i) => view.getFloat32(i * 4, true));
}
/** Overwrite the float32 contents of an accessor in place (the data URI of its buffer is re-encoded). */
export function writeFloats(json: GltfJson, accessor: number, values: number[]): void {
  const a = json.accessors[accessor];
  const bv = json.bufferViews[a.bufferView];
  const buf = json.buffers[bv.buffer ?? 0];
  const bytes = fromDataUri(buf.uri).slice();
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  bytes.set(f32(values.map(Math.fround)), off);
  buf.uri = dataUri(bytes);
}

/** First material whose name matches. */
export const materialNamed = (json: GltfJson, name: string): GltfJson | undefined => (json.materials ?? []).find((m: GltfJson) => m.name === name);
export const meshNamed = (json: GltfJson, name: string): GltfJson | undefined => (json.meshes ?? []).find((m: GltfJson) => m.name === name);
