/**
 * Shared machinery of the KHR_materials_* modules: swatch pairs (sphere or plate), the texture-slot test images, and the JSON
 * rewrites that make a correct viewer render what a broken one would (ignored extension / factor / texture / texCoord, swapped or
 * mis-decoded channels).
 *
 * Every module declares, per `property` x `variant`, a Design: a REFERENCE swatch (left) and a TEST swatch (right) and what the
 * render harness must find when it compares their mean colours over a region:
 *   "same"   comparePair: the two look identical. Both are written differently (texture x factor x channel vs. an equivalent
 *            factor, an extension vs. its core / sibling-extension equivalent), so the pair proves the decoding without a BRDF.
 *   "differ" mustDiffer: the reference lacks the extension (or has another parameter) and the look must change.
 * Mutants are JSON rewrites applied to BOTH swatches (a broken viewer breaks both), so an identity pair stops being an identity.
 *
 * Texture-slot trick: a test image is two texels wide (NEAREST, clamp). A sphere / plate carries two UV sets: TEXCOORD_0 lies in
 * the left half of the image, TEXCOORD_1 in the right half. A slot read through texCoord 0 sees the LEFT texel, through texCoord 1 the
 * RIGHT texel, so "texCoord ignored" reads the wrong (decoy) texel and the pair breaks.
 */
import type { CellBuilder } from "../../cell/cell";
import { extTex, materialIndex, addMaterialQuad, type MatSpec, type TexSlot } from "../../cell/materialQuad";
import { dataUri, fromDataUri } from "../../builder/bytes";
import { HOT } from "../../oracle/env";
import type { Box, OracleKind } from "../../oracle/types";
import { RGBAImage, type RGBA } from "../../raster/image";
import { decodePng, encodePng } from "../../raster/png";
import { NEAREST_CLAMP } from "../materialCommon";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const R = 0.2; // sphere radius
export const Y0 = 0.05; // swatch centre y in the cell (the label sits below)
export const X = { ref: -0.235, test: 0.235 };
export const PLATE = 0.43;

export const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
export const q8 = (x: number): number => Math.max(0, Math.min(255, Math.round(x * 255)));
export const dq = (b: number): number => r6(b / 255);
/** sRGB byte -> linear (0..1), and back. */
export const srgbDecode = (b: number): number => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const srgbEncode = (x: number): number => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));

/** A material of a swatch: core overrides plus extensions (`extTex` values become textureInfo). */
export interface Mat {
  base?: Partial<Omit<MatSpec, "name" | "extensions">>;
  ext?: Record<string, Record<string, unknown>>;
}
/** hot: the softbox band of a sphere; whole: the whole swatch; refractLeft: a small square on the left part of the sphere (refraction tests, see volume.ts). */
export type Region = "hot" | "whole" | "refractLeft" | "rim" | "centre" | "stripe";
export interface Design {
  kind: "same" | "differ";
  shape: "sphere" | "plate";
  region: Region;
  ref: Mat;
  test: Mat;
  /** Content behind a swatch (backdrops for transmission); called once per swatch with its centre x. */
  backdrop?: (cell: CellBuilder, x: number) => void;
  /** Plates only: emit TANGENT (needed by anisotropy / coat normal; plates of the other modules have none, the validator flags unused tangents). */
  tangent?: boolean;
  /** Plate layer of the swatch (default 2). */
  layer?: number;
  /** Spheres only: uniform node scale of the reference / test sphere (the mesh keeps radius R; used by the mesh-space thickness cell). */
  refScale?: number;
  testScale?: number;
}

/** The dielectric every env swatch starts from: a near-black blue-grey (diffuse light stays small, so reflections dominate and sRGB gamma amplifies differences), glossy enough to show the softbox. */
export const DIELECTRIC: Mat["base"] = { baseColorFactor: [0.02, 0.03, 0.05, 1], metallicFactor: 0, roughnessFactor: 0.5 };

/* ---------- images ---------- */
/** Two-texel image (left texel = TEXCOORD_0, right texel = TEXCOORD_1). */
export function texels(a: RGBA, b: RGBA = a): RGBAImage {
  const img = new RGBAImage(2, 1, a);
  img.set(1, 0, b);
  return img;
}
/** A texture slot over a two-texel image. `use` picks the UV set the material reads (0 = left texel, 1 = right texel). */
export function slot(name: string, left: RGBA, right: RGBA, use: 0 | 1 = 0, extra: { scale?: number } = {}): ReturnType<typeof extTex> {
  const s: TexSlot & { scale?: number } = { img: { name, image: texels(left, right) }, sampler: NEAREST_CLAMP, ...(use === 1 ? { texCoord: 1 as const } : {}), ...extra };
  return extTex(s);
}

/* ---------- geometry ---------- */
const LAT = 24;
const LON = 40;
/** Sphere of radius R at the swatch position, with NORMAL, TANGENT (along +u, around the Y axis) and both UV sets (see the header). */
/** Texture slots of a material's extensions: any, and the UV sets they read. */
export function texUse(v: unknown, acc: { any: boolean; uv1: boolean } = { any: false, uv1: false }): { any: boolean; uv1: boolean } {
  if (typeof v !== "object" || v === null) return acc;
  if ("__tex" in v) {
    acc.any = true;
    if ((v as { __tex: { texCoord?: number } }).__tex.texCoord === 1) acc.uv1 = true;
    return acc;
  }
  for (const x of Object.values(v)) texUse(x, acc);
  return acc;
}

export function addSphere(cell: CellBuilder, name: string, x: number, mat: MatSpec, y: number = Y0, scale = 1): number {
  const use = texUse(mat.extensions);
  const baseNormal = !!mat.normalTex; // a base normalTexture needs TEXCOORD_0 and TANGENT (the sphere's tangent runs along +u)
  if (baseNormal) use.any = true;
  const scene = cell.scene;
  const doc = scene.doc;
  const pos: number[] = [], nor: number[] = [], tan: number[] = [], uv0: number[] = [], uv1: number[] = [], idx: number[] = [];
  for (let i = 0; i <= LAT; i++) {
    const th = (i / LAT) * Math.PI; // 0 = north pole
    for (let j = 0; j <= LON; j++) {
      const ph = (j / LON) * 2 * Math.PI;
      // +Z faces the camera: phi = 0 along +Z
      const n = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
      pos.push(...n.map((c) => r6(c * R)));
      nor.push(...n.map(r6));
      tan.push(r6(Math.cos(ph)), 0, r6(-Math.sin(ph)), 1);
      const u = j / LON, v = i / LAT;
      uv0.push(r6(0.05 + 0.4 * u), r6(v));
      uv1.push(r6(0.55 + 0.4 * u), r6(v));
    }
  }
  for (let i = 0; i < LAT; i++)
    for (let j = 0; j < LON; j++) {
      const a = i * (LON + 1) + j, b = a + LON + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1); // counter-clockwise seen from outside (u runs toward +X, v toward -Y at the front)
    }
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pos, [-R, -R, -R], [R, R, R]),
    NORMAL: doc.addFloats(nor, "VEC3"),
    ...(baseNormal || mat.extensions?.KHR_materials_anisotropy || mat.extensions?.KHR_materials_clearcoat?.clearcoatNormalTexture ? { TANGENT: doc.addFloats(tan, "VEC4") } : {}),
    ...(use.any ? { TEXCOORD_0: doc.addTexCoords(uv0) } : {}),
    ...(use.uv1 ? { TEXCOORD_1: doc.addTexCoords(uv1) } : {})
  };
  const material = materialIndex(scene, mat);
  const mesh = doc.push("meshes", { name, primitives: [{ attributes, indices: doc.addIndices16(idx), material, mode: 4 }] });
  const node = scene.node({ name, mesh, translation: [x, y, R * scale + 0.01] });
  if (scale !== 1) doc.json.nodes[node].scale = [scale, scale, scale];
  cell.addChild(node);
  return node;
}

export const matSpec = (name: string, m: Mat): MatSpec => ({ name, baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 1, ...m.base, ...(m.ext ? { extensions: m.ext } : {}) });

function swatchBox(cell: CellBuilder, d: Design, x: number): Box {
  const z = d.shape === "sphere" ? R : (d.layer ?? 2) * 0.01;
  const ox = cell.origin[0] + x, oy = cell.origin[1] + Y0;
  const size = d.shape === "sphere" ? R : PLATE / 2;
  const [x0, x1, y0, y1] = d.shape === "sphere" && d.region === "hot"
    ? [-HOT.halfWidth * R, HOT.halfWidth * R, HOT.y0 * R, HOT.y1 * R]
    : d.shape === "sphere" && d.region === "rim" ? [-0.4 * R, 0.4 * R, 0.55 * R, 0.85 * R]
    : d.region === "refractLeft" ? [-0.15, -0.1, -0.025, 0.025]
    : d.region === "centre" ? [-0.04, 0.04, -0.04, 0.04]
    : d.region === "stripe" ? [-0.012, 0.012, -0.1, 0.1]
    : [-size, size, -size, size];
  return { min: [r6(ox + x0), r6(oy + y0), z], max: [r6(ox + x1), r6(oy + y1), z] };
}

/** Build reference (left) and test (right) swatches and the two pair markers. */
export function buildDesign(cell: CellBuilder, d: Design): void {
  for (const [role, x, mat] of [["reference", X.ref, d.ref], ["test", X.test, d.test]] as const) {
    d.backdrop?.(cell, x);
    const spec = matSpec(role, mat);
    if (d.shape === "sphere") addSphere(cell, role, x, spec, Y0, (role === "reference" ? d.refScale : d.testScale) ?? 1);
    else
      addMaterialQuad(cell, {
        name: role, center: [x, Y0], size: [PLATE, PLATE], layer: d.layer ?? 2, material: spec, tangent: !!d.tangent,
        ...(texUse(spec.extensions).any ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 1] as [number, number] } } : {}),
        ...(texUse(spec.extensions).uv1 ? { uv1: { u: [0.55, 0.95] as [number, number], v: [0, 1] as [number, number] } } : {})
      });
  }
  const oracle: OracleKind = d.kind === "same" ? "comparePair" : "mustDiffer";
  cell.addMarker({ id: "reference", oracle, box: swatchBox(cell, d, X.ref), expected: "green" });
  cell.addMarker({ id: "test", oracle, pairWith: "reference", box: swatchBox(cell, d, X.test), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }] });
}

/* ---------- mutants: JSON rewrites ---------- */
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const SWATCHES = ["reference", "test"];
const swatchMaterials = (j: GltfJson): Json[] => (j.materials ?? []).filter((m: Json) => SWATCHES.includes(m.name));
const extOf = (m: Json, ext: string): Json => m.extensions?.[ext];

/** The textureInfo objects of `slotName` in the swatches' `ext` extension. */
const slotInfos = (j: GltfJson, ext: string, slotName: string): Json[] => swatchMaterials(j).map((m) => extOf(m, ext)?.[slotName]).filter(Boolean);

export const dropProperty = (ext: string, prop: string) => (j: GltfJson): void => { for (const m of swatchMaterials(j)) if (extOf(m, ext)) delete extOf(m, ext)[prop]; };
export const dropExtension = (ext: string) => (j: GltfJson): void => { for (const m of swatchMaterials(j)) if (m.extensions) delete m.extensions[ext]; };
export const dropTexture = (ext: string, slotName: string) => dropProperty(ext, slotName);
/** A viewer that ignores `texCoord` reads TEXCOORD_0 for the slot. */
export const ignoreTexCoord = (ext: string, slotName: string) => (j: GltfJson): void => { for (const i of slotInfos(j, ext, slotName)) delete i.texCoord; };

/** Re-encode the images of `slotName` (in the swatches' `ext`) with every texel mapped through `fn` (shared images are rewritten once). */
export const mapTexture = (ext: string, slotName: string, fn: (t: RGBA) => RGBA) => (j: GltfJson): void => {
  const done = new Set<number>();
  for (const info of slotInfos(j, ext, slotName)) {
    const src = j.textures[info.index].source as number;
    if (done.has(src)) continue;
    done.add(src);
    const pic = decodePng(fromDataUri(j.images[src].uri));
    for (let y = 0; y < pic.height; y++) for (let x = 0; x < pic.width; x++) pic.set(x, y, fn(pic.get(x, y)));
    j.images[src].uri = dataUri(encodePng(pic), "image/png");
  }
};
/** Texel of a texture that a viewer wrongly reading `byte` as linear (instead of sRGB) would see, expressed as the byte a correct viewer needs. */
export const asLinearRead = (b: number): number => srgbEncode(b / 255);
/** What a viewer wrongly sRGB-decoding a LINEAR texture sees: the byte a correct viewer would need to see the same value. */
export const asSrgbRead = (b: number): number => Math.round(srgbDecode(b) * 255);
export const mapRgb = (fn: (b: number) => number) => (t: RGBA): RGBA => [fn(t[0]), fn(t[1]), fn(t[2]), t[3]];

export interface MutantDef {
  id: string;
  description: string;
  covers: string[];
  rewrite: (j: GltfJson, p: Params) => void;
  /** Permutations the rewrite is a real change on (default: all). */
  appliesTo?: (p: Params) => boolean;
}
export function mutants(defs: MutantDef[]): Mutant[] {
  return defs.map((d) => ({ id: d.id, description: d.description, covers: d.covers, mutate: (p: Params) => ({ ...p, broken: d.id }), rewrite: d.rewrite, ...(d.appliesTo ? { appliesTo: d.appliesTo } : {}) }));
}

/** Common FeatureModule fields of every KHR_materials_* module (the module adds id, group, summary, axes, covers, build, mutants...). */
export const KHR_DEFAULTS: Pick<FeatureModule, "oracle" | "golden"> = { oracle: "comparePair", golden: true };
export const cover = (ext: string, ...props: string[]): string[] => props.map((p) => `${ext}/${p}`);

/** Set a property of the swatches' extension to `value` ("viewer ignores the factor": treated as the neutral 1). */
export const setProperty = (ext: string, prop: string, value: unknown, only?: string) => (j: GltfJson): void => { for (const m of swatchMaterials(j)) if (extOf(m, ext) && (!only || m.name === only)) extOf(m, ext)[prop] = value; };
/** Remove `scale` from a normal-texture-style slot ("scale ignored"). */
export const dropScale = (ext: string, slotName: string) => (j: GltfJson): void => { for (const i of slotInfos(j, ext, slotName)) delete i.scale; };

export interface PropertyDef {
  variants: string[];
  design(variant: string): Design;
}
export interface KhrModuleOptions {
  id: string;
  group: string;
  summary: string;
  extensions: string[];
  lighting?: FeatureModule["lighting"];
  props: Record<string, PropertyDef>;
  covers: string[];
  coverWhere?: FeatureModule["coverWhere"];
  coverNotes?: FeatureModule["coverNotes"];
  /** false: no sheet (the cells use different stagings, which a sheet cannot carry). */
  sheet?: false;
  mutants: MutantDef[];
}
/** A table-driven module: axes `property` x `variant` (only the variants a property declares are valid). */
export function khrModule(o: KhrModuleOptions): FeatureModule {
  const variants = [...new Set(Object.values(o.props).flatMap((p) => p.variants))];
  return {
    id: o.id, group: o.group, summary: o.summary,
    axes: [{ name: "property", values: Object.keys(o.props) }, { name: "variant", values: variants }],
    valid: (p) => (o.props[String(p.property)]?.variants.includes(String(p.variant)) ? true : `property ${p.property} has no variant ${p.variant}`),
    oracle: "comparePair", golden: true,
    minVersion: "2.0", extensionsUsed: o.extensions,
    covers: o.covers, ...(o.coverWhere ? { coverWhere: o.coverWhere } : {}), ...(o.coverNotes ? { coverNotes: o.coverNotes } : {}),
    ...(o.lighting ? { lighting: o.lighting } : {}),
    ...(o.sheet === false ? { sheet: false as const } : {}),
    mutants: mutants(o.mutants),
    build: (p, cell) => buildDesign(cell, o.props[String(p.property)].design(String(p.variant)))
  };
}

/** sRGB texel (bytes) -> linear factor triple, the factor a correct viewer decodes the texel to. */
export const lin3 = (t: readonly number[]): [number, number, number] => [r6(srgbDecode(t[0])), r6(srgbDecode(t[1])), r6(srgbDecode(t[2]))];
/** Linear colour -> sRGB texel (opaque). */
export const texelOf = (c: readonly number[]): RGBA => [srgbEncode(c[0]), srgbEncode(c[1]), srgbEncode(c[2]), 255];

/** An opaque, rough, matte plate at the swatch position: the "looks like this" half of transmission-style pairs and the backdrops behind them. */
export function addBackdrop(cell: CellBuilder, name: string, center: [number, number], size: [number, number], rgb: [number, number, number], layer = 1): void {
  addMaterialQuad(cell, { name, center, size, layer, material: { name, baseColorFactor: [rgb[0], rgb[1], rgb[2], 1], metallicFactor: 0, roughnessFactor: 1 } });
}
