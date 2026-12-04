/**
 * Rich material quads for the material / texture modules: any glTF 2.0 core material feature,
 * TEXCOORD_0/1, COLOR_0 (VEC3/VEC4), reversed winding, explicit normals/tangents, JPEG images
 * and forced image sources. Additive to SceneBuilder: it only uses its public API and `doc`.
 */
import { sha256hex } from "../builder/bytes";
import type { DocImage } from "../builder/doc";
import { LAYER_DZ, type CellBuilder } from "./cell";
import type { SamplerSpec, SceneBuilder, UvRect } from "./scene";
import type { RGBAImage } from "../raster/image";
import { encodePng } from "../raster/png";
import { encodeJpeg, type JpegOptions } from "../raster/jpeg";

export interface MatImage {
  name: string;
  image: RGBAImage;
  format?: "png" | "jpeg";
  /** Baseline JPEG encoder options (one component, progressive). */
  jpeg?: JpegOptions;
  source?: DocImage["source"];
  /** Pre-encoded file bytes (written as they are, `format` only names the media type): fixtures of the image decoders (PNG colour types, embedded colour data, Exif). */
  bytes?: Uint8Array;
  /** Sidecar file name in the `glTF` layout (see DocImage): fixtures of the media type derived from the first bytes. */
  fileName?: string;
}
export interface TexSlot {
  img: MatImage;
  /** null / undefined = no sampler object. */
  sampler?: SamplerSpec | null;
  texCoord?: 0 | 1;
  /** Extensions of the textureInfo itself (KHR_texture_transform). */
  extensions?: Record<string, unknown>;
}
/** A texture reference inside `MatSpec.extensions` (`{ index, texCoord?, scale? }` is built when the material is emitted). */
export interface ExtTexture {
  __tex: TexSlot & { scale?: number };
}
export const extTex = (t: TexSlot & { scale?: number }): ExtTexture => ({ __tex: t });
const isExtTex = (v: unknown): v is ExtTexture => typeof v === "object" && v !== null && "__tex" in v;

export interface MatSpec {
  name: string;
  /** Material extensions (`KHR_materials_*`): extension name -> properties; `extTex(...)` values become textureInfo objects. */
  extensions?: Record<string, Record<string, unknown>>;
  baseColorFactor?: [number, number, number, number];
  baseTex?: TexSlot;
  /** default 0; `null` omits the property from the JSON, so the glTF default (1) applies. */
  metallicFactor?: number | null;
  /** default 1; `null` omits the property from the JSON, so the glTF default (1) applies. */
  roughnessFactor?: number | null;
  mrTex?: TexSlot;
  normalTex?: TexSlot & { scale?: number };
  occlusionTex?: TexSlot & { strength?: number };
  emissiveFactor?: [number, number, number];
  emissiveTex?: TexSlot;
  alphaMode?: "MASK" | "BLEND";
  alphaCutoff?: number;
  doubleSided?: boolean;
}
export interface MatQuadSpec {
  name: string;
  center: [number, number];
  size: [number, number];
  layer: number;
  material: MatSpec;
  uv0?: UvRect;
  uv1?: UvRect;
  /** Constant COLOR_0 on all four vertices; length 3 -> VEC3, 4 -> VEC4. */
  color0?: number[];
  /** The plate faces away from the viewer: reversed winding and -Z normals. */
  away?: boolean;
  /** Override the vertex normal (all four vertices). */
  normal?: [number, number, number];
  /** Emit a TANGENT attribute (1,0,0,1). */
  tangent?: boolean;
  /** Extra quad rotation is not needed; kept flat in XY. */
}

interface Caches {
  images: Map<string, number>;
  materials: Map<string, number>;
  meshes: Map<string, number>;
  names: Set<string>;
}
const caches = new WeakMap<SceneBuilder, Caches>();
const cachesOf = (s: SceneBuilder): Caches => {
  let c = caches.get(s);
  if (!c) caches.set(s, (c = { images: new Map(), materials: new Map(), meshes: new Map(), names: new Set() }));
  return c;
};

function imageIndex(scene: SceneBuilder, m: MatImage): number {
  const c = cachesOf(scene);
  const jpeg = m.format === "jpeg";
  const bytes = m.bytes ?? (jpeg ? encodeJpeg(m.image, 92, m.jpeg) : encodePng(m.image));
  const key = `${sha256hex(bytes)}:${m.source ?? ""}:${m.fileName ?? ""}`;
  const hit = c.images.get(key);
  if (hit !== undefined) return hit;
  let n = m.name;
  for (let i = 2; c.names.has(n) || scene.doc.images.some((x) => x.name === n); i++) n = `${m.name}_${i}`;
  c.names.add(n);
  const idx = scene.doc.addImage(n, bytes, jpeg ? "image/jpeg" : "image/png", m.source);
  if (m.fileName !== undefined) scene.doc.images[idx].fileName = m.fileName;
  c.images.set(key, idx);
  return idx;
}

function texInfo(scene: SceneBuilder, t: TexSlot, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const img = imageIndex(scene, t.img);
  const smp = t.sampler ? scene.sampler(t.sampler) : null;
  const info: Record<string, unknown> = { index: scene.texture(img, smp) };
  if (t.texCoord) info.texCoord = t.texCoord;
  if (t.extensions) info.extensions = t.extensions;
  return { ...info, ...extra };
}

function resolveExt(scene: SceneBuilder, v: unknown): unknown {
  if (isExtTex(v)) return texInfo(scene, v.__tex, v.__tex.scale !== undefined ? { scale: v.__tex.scale } : {});
  if (Array.isArray(v) || typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveExt(scene, x)]));
}

export function materialIndex(scene: SceneBuilder, m: MatSpec): number {
  const pbr: Record<string, unknown> = {};
  if (m.baseColorFactor) pbr.baseColorFactor = m.baseColorFactor;
  if (m.baseTex) pbr.baseColorTexture = texInfo(scene, m.baseTex);
  if (m.metallicFactor !== null) pbr.metallicFactor = m.metallicFactor ?? 0;
  if (m.roughnessFactor !== null) pbr.roughnessFactor = m.roughnessFactor ?? 1;
  if (m.mrTex) pbr.metallicRoughnessTexture = texInfo(scene, m.mrTex);
  const mat: Record<string, unknown> = { name: m.name, pbrMetallicRoughness: pbr };
  if (m.normalTex) mat.normalTexture = texInfo(scene, m.normalTex, m.normalTex.scale !== undefined ? { scale: m.normalTex.scale } : {});
  if (m.occlusionTex) mat.occlusionTexture = texInfo(scene, m.occlusionTex, m.occlusionTex.strength !== undefined ? { strength: m.occlusionTex.strength } : {});
  if (m.emissiveTex) mat.emissiveTexture = texInfo(scene, m.emissiveTex);
  if (m.emissiveFactor) mat.emissiveFactor = m.emissiveFactor;
  if (m.alphaMode) mat.alphaMode = m.alphaMode;
  if (m.alphaCutoff !== undefined) mat.alphaCutoff = m.alphaCutoff;
  if (m.doubleSided) mat.doubleSided = true;
  if (m.extensions) mat.extensions = resolveExt(scene, m.extensions);
  const c = cachesOf(scene);
  const key = JSON.stringify(mat);
  const hit = c.materials.get(key);
  if (hit !== undefined) return hit;
  const idx = scene.doc.push("materials", mat);
  c.materials.set(key, idx);
  return idx;
}

function meshIndex(scene: SceneBuilder, q: MatQuadSpec, material: number): number {
  const key = JSON.stringify([q.name, q.size, material, q.uv0, q.uv1, q.color0, q.away, q.normal, q.tangent]);
  const c = cachesOf(scene);
  const hit = c.meshes.get(key);
  if (hit !== undefined) return hit;
  const [w, h] = q.size;
  const hw = w / 2;
  const hh = h / 2;
  const doc = scene.doc;
  const pos = doc.addPositions([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0], [-hw, -hh, 0], [hw, hh, 0]);
  const n = q.normal ?? [0, 0, q.away ? -1 : 1];
  const attributes: Record<string, number> = { POSITION: pos, NORMAL: doc.addFloats([...n, ...n, ...n, ...n], "VEC3") };
  if (q.tangent) attributes.TANGENT = doc.addFloats([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], "VEC4");
  const uvs = (uv: UvRect) => {
    const at = (s: number, t: number) => [uv.u[0] + (uv.u[1] - uv.u[0]) * s, uv.v[0] + (uv.v[1] - uv.v[0]) * t];
    return doc.addTexCoords([...at(0, 1), ...at(1, 1), ...at(1, 0), ...at(0, 0)]);
  };
  if (q.uv0) attributes.TEXCOORD_0 = uvs(q.uv0);
  if (q.uv1) attributes.TEXCOORD_1 = uvs(q.uv1);
  if (q.color0) {
    const k = q.color0.length === 4 ? "VEC4" : "VEC3";
    attributes.COLOR_0 = doc.addFloats([...q.color0, ...q.color0, ...q.color0, ...q.color0], k);
  }
  const indices = doc.addIndices16(q.away ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  const idx = doc.push("meshes", { name: q.name, primitives: [{ attributes, indices, material, mode: 4 }] });
  c.meshes.set(key, idx);
  return idx;
}

/** A material quad node at z = layer * LAYER_DZ that is NOT attached to the cell: the caller parents it (under a node a probe animates, say). Returns the node index. */
export function materialQuadNode(scene: SceneBuilder, q: MatQuadSpec): number {
  const material = materialIndex(scene, q.material);
  const mesh = meshIndex(scene, q, material);
  return scene.node({ name: q.name, mesh, translation: [q.center[0], q.center[1], q.layer * LAYER_DZ] });
}

/** Add a material quad to the cell at z = layer * LAYER_DZ; returns the node index. */
export function addMaterialQuad(cell: CellBuilder, q: MatQuadSpec): number {
  const node = materialQuadNode(cell.scene, q);
  cell.addNode(node);
  return node;
}
