/**
 * KHR_mesh_quantization (ext.meshQuantization). Spec: gltf/extensions/2.0/Khronos/KHR_mesh_quantization/README.md
 *   l.36      the extension is NOT optional (no float fallback exists): it is listed in extensionsUsed AND extensionsRequired
 *   l.42-47   allowed attribute types: POSITION byte/ubyte/short/ushort (normalized or not), NORMAL / TANGENT normalized byte/short,
 *             TEXCOORD_n byte (n or not), ubyte, short (n or not), ushort
 *   l.49      every element is padded to a 4-byte boundary (a BYTE VEC3 normal has byteStride 4)
 *   l.51      POSITION / TEXCOORD may be normalized or not, signed or not; a non-normalized integer 2 is 2.0
 *   l.59-70   morph target deltas: POSITION byte/short (n or not), NORMAL / TANGENT normalized byte/short
 *   l.76-86   dequantization: POSITION through the NODE transform (non-skinned) or the skin's inverseBindMatrices (skinned);
 *             TEXCOORD through KHR_texture_transform offset / scale; morph deltas use the base positions' transform
 *   l.100-103 int-to-float: BYTE max(c / 127, -1), UNSIGNED_BYTE c / 255, SHORT max(c / 32767, -1), UNSIGNED_SHORT c / 65535
 *
 * Design (self-verifying, occlude family): a red X plate (0.8) with a green check plate (0.86, layer 2) over it. The check plate's data is
 * quantized; only a viewer that decodes it per the spec shows the plate at the right place and size, otherwise the red X shows (or the
 * plate is wrong / huge and the frame sample points are not green).
 *   position   POSITION of every allowed type (8). The integer range [lo, hi] of each type is chosen asymmetric (signed ranges are not
 *              centred, normalized unsigned spans 0..max, the signed normalized ones start at -128 / -32768 to exercise the clamp)
 *              so the dequantization is a node scale + translation (uniform scale).
 *   skin       the same plate, skinned with one joint at the origin of the cell; the dequantization lives in inverseBindMatrices (l.80)
 *   morph      the base plate is half size; the quantized morph target (default weight 1) widens it to the full size. Base and delta use
 *              the same type and the same node scale (l.86): byte / short, normalized or not
 *   texcoord   TEXCOORD_0 of every allowed type feeding a 4x4 tile atlas whose ONLY check tile is (1,1): any overshoot lands on an X tile
 *              on either side. xform=dequant: the integer range [lo, hi] maps to the check window through KHR_texture_transform
 *              offset / scale (spec l.84; for normalized types too); xform=direct: normalized ints that already ARE the window
 *   normal /   NORMAL resp. TANGENT of normalized byte / short in the lit staging: a swatch pair, the reference has the decoded values as
 *   tangent    floats (comparePair). Quantized vectors are not exactly unit length (l.53), the validator tolerance is respected by choosing
 *              the integer triple closest to unit length. Tangent: the UVs are the standard layout, the TANGENT points elsewhere and has
 *              w = -1 (-128 / -32768, exercising the clamp), so a viewer that ignores or misreads TANGENT shades differently
 * Not testable geometrically: the exact normalization divisor (127 vs 128, 32767 vs 32768) moves a position by < 0.003 units, below one pixel; a
 * wrong divisor on NORMAL / TANGENT is hidden by the renormalization in every shader. Those facts are listed under behaviour.* with notes.
 * Mutants are JSON rewrites of what a defective viewer reads (see `mutants`); tests/khrMeshQuantization.test.ts reads the asset per spec with
 * the CPU scene evaluator (tests/geom.test.ts machinery): correct = green everywhere, each effective mutant = not green and (where it can) red.
 */
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { litIntensity, norm3, type V3 } from "../../oracle/lit";
import { RGBAImage } from "../../raster/image";
import { checkMark, classifyColour, CHECK_STROKE_POINT, crossMark, composeAtlas } from "../../raster/markers";
import { sampleNearest } from "../../oracle/uvselect";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, CHECK_SIZE, CHECK_TL, CHECK_Z, cornerUvs, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_mesh_quantization";
export const EXT_TT = "KHR_texture_transform";

/* ---- component types ---- */
export type QT = "i8" | "i8n" | "u8" | "u8n" | "i16" | "i16n" | "u16" | "u16n";
export interface QType { ct: number; size: 1 | 2; signed: boolean; norm: boolean; lo: number; hi: number }
export const QTYPES: Record<QT, QType> = {
  i8: { ct: CT.i8, size: 1, signed: true, norm: false, lo: -120, hi: 60 },
  i8n: { ct: CT.i8, size: 1, signed: true, norm: true, lo: -128, hi: 64 },
  u8: { ct: CT.u8, size: 1, signed: false, norm: false, lo: 20, hi: 200 },
  u8n: { ct: CT.u8, size: 1, signed: false, norm: true, lo: 32, hi: 255 },
  i16: { ct: CT.i16, size: 2, signed: true, norm: false, lo: -30000, hi: 10000 },
  i16n: { ct: CT.i16, size: 2, signed: true, norm: true, lo: -32768, hi: 16384 },
  u16: { ct: CT.u16, size: 2, signed: false, norm: false, lo: 10000, hi: 50000 },
  u16n: { ct: CT.u16, size: 2, signed: false, norm: true, lo: 4096, hi: 65535 }
};
export const ALL_TYPES = Object.keys(QTYPES) as QT[];
const MORPH_TYPES: QT[] = ["i8", "i8n", "i16", "i16n"];
const VECTOR_TYPES: QT[] = ["i8n", "i16n"];
const ATTRS = ["position", "skin", "morph", "texcoord", "normal", "tangent", "normalLong"] as const;
type Attr = (typeof ATTRS)[number];

/** int-to-float per spec l.100-103. */
export function decodeComp(t: QType, c: number): number {
  if (!t.norm) return c;
  return t.signed ? Math.max(c / (t.size === 1 ? 127 : 32767), -1) : c / (t.size === 1 ? 255 : 65535);
}

/** Little-endian element rows padded to 4 bytes per element (spec l.49). */
export function packInts(rows: number[][], t: QType): { bytes: Uint8Array; stride: number } {
  const n = rows[0].length;
  const stride = Math.ceil((n * t.size) / 4) * 4;
  const out = new Uint8Array(stride * rows.length);
  const dv = new DataView(out.buffer);
  rows.forEach((r, i) => r.forEach((c, k) => {
    const o = i * stride + k * t.size;
    if (t.size === 1) (t.signed ? dv.setInt8(o, c) : dv.setUint8(o, c));
    else (t.signed ? dv.setInt16(o, c, true) : dv.setUint16(o, c, true));
  }));
  return { bytes: out, stride };
}

function addQuantized(cell: CellBuilder, rows: number[][], t: QType, type: "VEC2" | "VEC3" | "VEC4", extra: Record<string, unknown> = {}): number {
  const doc = cell.scene.doc;
  const k = packInts(rows, t);
  const view = doc.addView(k.bytes, { target: 34962, byteStride: k.stride });
  return doc.addAccessor({ bufferView: view, componentType: t.ct, ...(t.norm ? { normalized: true } : {}), count: rows.length, type, ...extra });
}

/* ---- the quantized plate: corners BL, BR, TR, TL ---- */
const HALF = CHECK_SIZE / 2;
/** Uniform dequantization (scale, translation) mapping decoded lo..hi to -HALF..+HALF; z maps lo to CHECK_Z. */
export function dequant(t: QType): { s: number; tr: [number, number, number] } {
  const flo = decodeComp(t, t.lo), fhi = decodeComp(t, t.hi);
  const s = CHECK_SIZE / (fhi - flo);
  return { s, tr: [-HALF - s * flo, -HALF - s * flo, CHECK_Z - s * flo] };
}
const cornerRows = (lo: number, hi: number): number[][] => [[lo, lo, lo], [hi, lo, lo], [hi, hi, lo], [lo, hi, lo]];
const INDICES = [0, 1, 2, 0, 2, 3];

function addPlateMesh(cell: CellBuilder, attributes: Record<string, number>, name = "check.plate", extra: Record<string, unknown> = {}): number {
  const doc = cell.scene.doc;
  const indices = doc.addIndices16(INDICES);
  return doc.push("meshes", { name, primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_TL), mode: 4 }], ...extra });
}

function buildPosition(cell: CellBuilder, t: QType): void {
  const doc = cell.scene.doc;
  const { s, tr } = dequant(t);
  const POSITION = addQuantized(cell, cornerRows(t.lo, t.hi), t, "VEC3", { min: [t.lo, t.lo, t.lo], max: [t.hi, t.hi, t.lo] });
  const TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_TL).flat());
  const mesh = addPlateMesh(cell, { POSITION, TEXCOORD_0 });
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: tr, scale: [s, s, s] }));
}

function buildSkin(cell: CellBuilder, t: QType): void {
  const doc = cell.scene.doc;
  const { s, tr } = dequant(t);
  const POSITION = addQuantized(cell, cornerRows(t.lo, t.hi), t, "VEC3", { min: [t.lo, t.lo, t.lo], max: [t.hi, t.hi, t.lo] });
  const TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_TL).flat());
  const JOINTS_0 = doc.addAccessor({ bufferView: doc.addView(new Uint8Array(16), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" });
  const WEIGHTS_0 = doc.addFloats([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], "VEC4");
  const mesh = addPlateMesh(cell, { POSITION, TEXCOORD_0, JOINTS_0, WEIGHTS_0 });
  const joint = doc.push("nodes", { name: "skin.joint" });
  cell.addChild(joint);
  // the joint matrix is world(joint) * inverseBindMatrix: the inverse bind matrix IS the dequantization (spec l.80)
  const ibm = new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, tr[0], tr[1], tr[2], 1].map(Math.fround));
  const ibmAcc = doc.addAccessor({ bufferView: doc.addView(new Uint8Array(ibm.buffer.slice(0)), {}), componentType: CT.f32, count: 1, type: "MAT4" });
  const skin = doc.push("skins", { name: "skin", joints: [joint], inverseBindMatrices: ibmAcc });
  cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));
}

/** Morph: ints of the plate corners are +-K in total = +-b base + +-d delta (K decoded = 1.0 for normalized types). */
const MORPH_BD: Record<string, { b: number; d: number }> = { i8: { b: 40, d: 60 }, i8n: { b: 64, d: 63 }, i16: { b: 8000, d: 12000 }, i16n: { b: 16384, d: 16383 } };
export function morphScale(t: QType, b: number, d: number): number {
  return HALF / decodeComp(t, b + d);
}
function buildMorph(cell: CellBuilder, name: QT): void {
  const doc = cell.scene.doc;
  const t = QTYPES[name];
  const { b, d } = MORPH_BD[name];
  const s = morphScale(t, b, d);
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const POSITION = addQuantized(cell, signs.map(([x, y]) => [x * b, y * b, 0]), t, "VEC3", { min: [-b, -b, 0], max: [b, b, 0] });
  const TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_TL).flat());
  const target = addQuantized(cell, signs.map(([x, y]) => [x * d, y * d, 0]), t, "VEC3", { min: [-d, -d, 0], max: [d, d, 0] });
  const mesh = addPlateMesh(cell, { POSITION, TEXCOORD_0 }, "check.plate", { weights: [1] });
  (doc.json.meshes[mesh].primitives[0] as GltfJson).targets = [{ POSITION: target }];
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: [0, 0, CHECK_Z], scale: [s, s, s] }));
}

/* ---- texture coordinates ---- */
const AT = 4; // 4x4 tiles of 128 texels
export const UV_WIN: [number, number] = [0.255, 0.495]; // inside tile (1,1) = [0.25, 0.5], inset > 1.5 texels
let uvAtlasMemo: RGBAImage | undefined;
export function uvAtlas(): RGBAImage {
  if (!uvAtlasMemo) {
    uvAtlasMemo = composeAtlas(Array.from({ length: AT }, (_, r) => Array.from({ length: AT }, (_, c) => (r === 1 && c === 1 ? checkMark(128, { frame: 20 }) : crossMark(128, { frame: 20 })))));
  }
  return uvAtlasMemo;
}
export const UV_ATLAS = "mq_uv_atlas";
export interface UvDesign { lo: number; hi: number; scale?: number; offset?: number }
const UV_SAMPLES = [{ s: 0.078, t: 0.53 }, { s: 0.922, t: 0.53 }, { s: 0.53, t: 0.078 }, { s: 0.53, t: 0.922 }, { ...CHECK_STROKE_POINT }];
type UvViewer = "correct" | "ignores-normalized" | "treats-as-normalized" | "signed-read-as-unsigned" | "unsigned-read-as-signed" | "ignores-dequantization";
/** Colours at the sample points for one viewer reading the integer range [lo, hi] (the plate maps u lo -> hi left to right, v lo -> hi top to bottom). */
export function uvColours(name: QT, d: UvDesign, viewer: UvViewer): string[] {
  const t = QTYPES[name];
  const bits = t.size * 8;
  const read = (c: number): number => {
    switch (viewer) {
      case "ignores-normalized": return c;
      case "treats-as-normalized": return decodeComp({ ...t, norm: true }, c);
      case "signed-read-as-unsigned": return decodeComp(t, t.signed && c < 0 ? c + 2 ** bits : c);
      case "unsigned-read-as-signed": return decodeComp(t, !t.signed && c >= 2 ** (bits - 1) ? c - 2 ** bits : c);
      default: return decodeComp(t, c);
    }
  };
  const tr = (f: number): number => (d.scale !== undefined && viewer !== "ignores-dequantization" ? f * d.scale + d.offset! : f);
  const atlas = uvAtlas();
  return UV_SAMPLES.map((p) => {
    const u = tr(read(d.lo + p.s * (d.hi - d.lo))), v = tr(read(d.lo + p.t * (d.hi - d.lo)));
    return classifyColour(sampleNearest(atlas, u, v, "CLAMP_TO_EDGE", "CLAMP_TO_EDGE"));
  });
}
const UV_VIEWERS: UvViewer[] = ["ignores-normalized", "treats-as-normalized", "signed-read-as-unsigned", "unsigned-read-as-signed", "ignores-dequantization"];
const uvMemo = new Map<string, UvDesign>();
/**
 * Integer corner range of the TEXCOORD plate and (xform=dequant) the KHR_texture_transform that maps its decoded range onto the window.
 * A wrong decoding often collapses the window to a point, which could land on the green frame or stroke; the range is chosen (first of a
 * fixed candidate list) so that every wrong reading shows at least one non-green sample point.
 */
export function uvDesign(name: QT, xform: string): UvDesign {
  const key = `${name}|${xform}`;
  const hit = uvMemo.get(key);
  if (hit) return hit;
  const t = QTYPES[name];
  let out: UvDesign;
  if (xform === "direct") {
    const n = t.signed ? (t.size === 1 ? 127 : 32767) : t.size === 1 ? 255 : 65535;
    out = { lo: Math.round(UV_WIN[0] * n), hi: Math.round(UV_WIN[1] * n) };
  } else {
    const k = t.size === 1 ? 1 : 256;
    const ranges: [number, number][] = t.signed
      ? [-128, -120, -100, -90, -80].flatMap((lo) => [100, 90, 80, 70, 60, 50, 40, 30, 20, 120, 110].map((hi) => [lo * k, hi * k] as [number, number]))
      : [20, 10, 40, 60, 5].flatMap((lo) => [235, 220, 200, 180, 240, 250].map((hi) => [lo * k, hi * k] as [number, number]));
    const make = ([lo, hi]: [number, number]): UvDesign => {
      const flo = decodeComp(t, lo), fhi = decodeComp(t, hi);
      const scale = (UV_WIN[1] - UV_WIN[0]) / (fhi - flo);
      return { lo, hi, scale, offset: UV_WIN[0] - scale * flo };
    };
    out = make(ranges[0]);
    for (const r of ranges) {
      const d = make(r);
      const effective = (v: UvViewer) => (v === "ignores-normalized" ? t.norm : v === "treats-as-normalized" ? !t.norm : v === "signed-read-as-unsigned" ? t.signed : v === "unsigned-read-as-signed" ? !t.signed : true);
      const ok = uvColours(name, d, "correct").every((c) => c === "green") && UV_VIEWERS.filter(effective).every((v) => uvColours(name, d, v).some((c) => c !== "green"));
      if (ok) { out = d; break; }
    }
  }
  uvMemo.set(key, out);
  return out;
}
function buildTexcoord(cell: CellBuilder, name: QT, xform: string): void {
  const doc = cell.scene.doc;
  const t = QTYPES[name];
  const d = uvDesign(name, xform);
  const half = CHECK_SIZE / 2;
  const POSITION = doc.addPositions([-half, -half, 0, half, -half, 0, half, half, 0, -half, half, 0], [-half, -half, 0], [half, half, 0]);
  // vertices BL, BR, TR, TL: u runs lo -> hi left to right, v lo -> hi top to bottom
  const TEXCOORD_0 = addQuantized(cell, [[d.lo, d.hi], [d.hi, d.hi], [d.hi, d.lo], [d.lo, d.lo]], t, "VEC2");
  const scene = cell.scene;
  const img = scene.image(UV_ATLAS, uvAtlas());
  const info: Record<string, unknown> = { index: scene.texture(img, scene.sampler(NEAREST_CLAMP)) };
  if (d.scale !== undefined) info.extensions = { [EXT_TT]: { offset: [d.offset, d.offset], scale: [d.scale, d.scale] } };
  // one material per cell: the transform differs per type (a shared, deduplicated material would be overwritten)
  const material = doc.push("materials", { name: `mq.uv.${name}.${xform}`, pbrMetallicRoughness: { baseColorTexture: info, metallicFactor: 0, roughnessFactor: 1 } });
  const indices = doc.addIndices16(INDICES);
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes: { POSITION, TEXCOORD_0 }, indices, material, mode: 4 }] });
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: [0, 0, CHECK_Z] }));
}

/* ---- lit pair: NORMAL / TANGENT ---- */
const HW = 0.215, SW_Y = 0.05;
const QUAD: V3[] = [[-HW, -HW, 0], [HW, -HW, 0], [HW, HW, 0], [-HW, HW, 0]];
const N0: V3 = norm3([-0.8, 0.35, 0.5]);
const T0: V3 = norm3([-0.5, -0.866, 0]);
/** Tangent-space normal in the (flat) normal map: tilted along +T and +B. */
export const TS_N: V3 = norm3([0.75, 0.433, 0.5]);
const rad8 = (n: V3): number[] => n.map((x) => Math.round(((x + 1) / 2) * 255));

/** The integer triple (closest to the direction) whose decoded vector is nearest to unit length. */
export function quantUnit(v: V3, t: QType): number[] {
  const k = t.size === 1 ? 127 : 32767;
  const base = v.map((x) => Math.round(x * k));
  let best = base, bestErr = Infinity;
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
    const c = [base[0] + dx, base[1] + dy, base[2] + dz];
    const dec = c.map((x) => decodeComp(t, x));
    const err = Math.abs(Math.hypot(dec[0], dec[1], dec[2]) - 1) + 0.0005 * (Math.abs(dx) + Math.abs(dy) + Math.abs(dz));
    if (err < bestErr) { bestErr = err; best = c; }
  }
  return best;
}
export const tangentW = (t: QType): number => (t.size === 1 ? -128 : -32768);
export interface LitDesign { rows: number[][]; decoded: number[][] }
/** normalLong: a quantized normal that is NOT unit length (decoded (-1.00, -0.70, 0.90), length 1.5): the viewer must renormalize it (README l.53). */
const LONG: V3 = [-1, -0.7, 0.9];
export function litDesign(attr: "normal" | "tangent", name: QT, long = false): LitDesign {
  const t = QTYPES[name];
  if (long) {
    const k = t.size === 1 ? 127 : 32767;
    const row = LONG.map((x) => Math.round(x * k));
    return { rows: [row, row, row, row], decoded: [row.map((x) => decodeComp(t, x))] };
  }
  const c = quantUnit(attr === "normal" ? N0 : T0, t);
  const row = attr === "normal" ? c : [...c, tangentW(t)];
  return { rows: [row, row, row, row], decoded: [row.map((x) => decodeComp(t, x))] };
}
function addSwatch(cell: CellBuilder, name: string, x: number, attrs: (doc: GltfJson) => Record<string, number>, mat: MatSpec): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const attributes: Record<string, number> = { POSITION: doc.addPositions(QUAD.flat(), [-HW, -HW, 0], [HW, HW, 0]), ...attrs(doc.json) };
  const mesh = doc.push("meshes", { name, primitives: [{ attributes, indices: doc.addIndices16(INDICES), material: materialIndex(scene, mat), mode: 4 }] });
  cell.addChild(scene.node({ name, mesh, translation: [x, SW_Y, 0.01] }));
}
function buildLit(cell: CellBuilder, attr: "normal" | "tangent", name: QT, long = false): void {
  const doc = cell.scene.doc;
  const t = QTYPES[name];
  const design = litDesign(attr, name, long);
  const dec = design.decoded[0];
  const base: MatSpec = { name: "mq.lit", baseColorFactor: [0.9, 0.9, 0.9, 1], metallicFactor: 0, roughnessFactor: 1 };
  const flat = (n: V3): RGBAImage => new RGBAImage(8, 8, [...rad8(n), 255] as [number, number, number, number]);
  const mat: MatSpec = attr === "tangent" ? { ...base, name: "mq.lit.tangent", normalTex: { img: { name: "mq_nmap", image: flat(TS_N) }, sampler: NEAREST_CLAMP } } : base;
  // standard UV layout (u along +X, v down): the generated tangent would be +X, the authored one is T0
  const uvs = (): number => doc.addTexCoords([0, 1, 1, 1, 1, 0, 0, 0]);
  const nz = (): number => doc.addFloats(Array(4).fill([0, 0, 1]).flat(), "VEC3");
  if (attr === "normal") {
    // the reference holds the (renormalized) decoded normal as floats
    addSwatch(cell, "reference", -0.235, () => ({ NORMAL: doc.addFloats(Array(4).fill(long ? norm3(dec as V3) : dec).flat(), "VEC3") }), mat);
    addSwatch(cell, "test", 0.235, () => ({ NORMAL: addQuantized(cell, design.rows, t, "VEC3") }), mat);
  } else {
    addSwatch(cell, "reference", -0.235, () => ({ NORMAL: nz(), TEXCOORD_0: uvs(), TANGENT: doc.addFloats(Array(4).fill([...dec]).flat(), "VEC4") }), mat);
    addSwatch(cell, "test", 0.235, () => ({ NORMAL: nz(), TEXCOORD_0: uvs(), TANGENT: addQuantized(cell, design.rows, t, "VEC4") }), mat);
  }
  const sw = (x: number) => cell.boxOf([x, SW_Y], [2 * HW, 2 * HW], 1);
  cell.addMarker({ id: "reference", oracle: "comparePair", box: sw(-0.235), expected: "green" });
  cell.addMarker({ id: "test", oracle: "comparePair", pairWith: "reference", box: sw(0.235), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { attr, type: name } });
}

/* ---- lit CPU model (used by the tests and `simulate`) ---- */
/** Shading intensity of the lit swatch from the decoded NORMAL (normalized) or from the decoded TANGENT frame. */
export function litFromAttribute(attr: "normal" | "tangent", row: number[]): number {
  if (attr === "normal") return litIntensity(norm3([row[0], row[1], row[2]]));
  const T = norm3([row[0], row[1], row[2]]);
  const w = row[3]; // the decoded w multiplies the bitangent (a viewer that misreads it gets a different frame)
  const N: V3 = [0, 0, 1];
  const B: V3 = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]].map((x) => x * w) as V3;
  const n = norm3([T[0] * TS_N[0] + B[0] * TS_N[1] + N[0] * TS_N[2], T[1] * TS_N[0] + B[1] * TS_N[1] + N[1] * TS_N[2], T[2] * TS_N[0] + B[2] * TS_N[1] + N[2] * TS_N[2]]);
  return litIntensity(n);
}

/* ---- mutants ---- */
type Viewer =
  | "ignores-normalized" | "treats-as-normalized" | "signed-read-as-unsigned" | "unsigned-read-as-signed" | "ignores-dequantization" | "ignores-stride-padding" | "ignores-attribute" | "morph-delta-outside-node-transform" | "no-renormalization";

const q = (p: Params): QType => QTYPES[p.type as QT];
const attrOf = (p: Params): Attr => p.attr as Attr;

/** Accessor indices of the quantized vertex data of the asset (POSITION / NORMAL / TANGENT / TEXCOORD_0 of the primitives and their morph targets). */
export function quantizedAccessors(json: GltfJson): number[] {
  const out = new Set<number>();
  for (const m of json.meshes ?? []) for (const pr of m.primitives ?? []) {
    for (const [k, v] of Object.entries<number>(pr.attributes)) if (["POSITION", "NORMAL", "TANGENT", "TEXCOORD_0"].includes(k)) out.add(v);
    for (const tg of pr.targets ?? []) for (const v of Object.values<number>(tg)) out.add(v);
  }
  return [...out].filter((i) => json.accessors[i].componentType !== CT.f32);
}
const checkPrims = (json: GltfJson): GltfJson[] => (json.meshes as GltfJson[]).filter((m) => m.name === "check.plate" || m.name === "test").flatMap((m) => m.primitives);

const wire: Record<Viewer, (json: GltfJson, p: Params) => void> = {
  "ignores-normalized": (j) => quantizedAccessors(j).forEach((i) => delete j.accessors[i].normalized),
  "treats-as-normalized": (j) => quantizedAccessors(j).forEach((i) => (j.accessors[i].normalized = true)),
  "signed-read-as-unsigned": (j) => quantizedAccessors(j).forEach((i) => { const a = j.accessors[i]; if (a.componentType === CT.i8) a.componentType = CT.u8; else if (a.componentType === CT.i16) a.componentType = CT.u16; }),
  "unsigned-read-as-signed": (j) => quantizedAccessors(j).forEach((i) => { const a = j.accessors[i]; if (a.componentType === CT.u8) a.componentType = CT.i8; else if (a.componentType === CT.u16) a.componentType = CT.i16; }),
  "ignores-dequantization": (j, p) => {
    if (attrOf(p) === "skin") j.skins.forEach((s: GltfJson) => delete s.inverseBindMatrices);
    else if (attrOf(p) === "texcoord") for (const m of j.materials) { const bt = m.pbrMetallicRoughness?.baseColorTexture; if (bt?.extensions) { delete bt.extensions[EXT_TT]; if (!Object.keys(bt.extensions).length) delete bt.extensions; } }
    else for (const n of j.nodes) if (n.name === "check.plate") { delete n.scale; n.translation = [0, 0, n.translation[2]]; }
  },
  // the delta is added AFTER the node transform instead of in the base positions' space (README l.86): world = s * base + delta, expressed as weight 1 / s
  "morph-delta-outside-node-transform": (j, p) => {
    if (attrOf(p) !== "morph") return;
    const node = (j.nodes as GltfJson[]).find((n) => n.name === "check.plate")!;
    const mesh = j.meshes[node.mesh];
    mesh.weights = (mesh.weights as number[]).map((w) => w / node.scale[0]);
  },
  "ignores-stride-padding": (j) => quantizedAccessors(j).forEach((i) => delete j.bufferViews[j.accessors[i].bufferView].byteStride),
  // a viewer that shades with the quantized normal as it is: diffuse light scales with its length (1.4), modelled as the test swatch's base colour times that length
  "no-renormalization": (j, p) => {
    if (attrOf(p) !== "normalLong") return;
    const prim = j.meshes.find((m: GltfJson) => m.name === "test").primitives[0];
    const dec = litDesign("normal", p.type as QT, true).decoded[0];
    const len = Math.hypot(dec[0], dec[1], dec[2]);
    const m = structuredClone(j.materials[prim.material]);
    m.pbrMetallicRoughness.baseColorFactor = m.pbrMetallicRoughness.baseColorFactor.map((x: number, i: number) => (i < 3 ? x * len : x));
    prim.material = j.materials.push(m) - 1;
  },
  "ignores-attribute": (j, p) => {
    if (attrOf(p) === "normalLong") return;
    const key = attrOf(p) === "normal" ? "NORMAL" : "TANGENT";
    for (const pr of checkPrims(j)) if (pr.attributes[key] !== undefined && j.meshes.find((m: GltfJson) => m.primitives.includes(pr)).name === "test") delete pr.attributes[key];
  }
};

/** Static rule: can this wrong viewer change what the cell shows? (the tests then verify it numerically). */
function effective(id: Viewer, p: Params): boolean {
  const a = attrOf(p), t = q(p);
  const geo = a === "position" || a === "skin" || a === "morph" || a === "texcoord";
  switch (id) {
    case "ignores-normalized": return geo && t.norm; // raw NORMAL / TANGENT ints are renormalized by every shader: no visible effect
    case "treats-as-normalized": return geo && !t.norm;
    case "signed-read-as-unsigned": return t.signed;
    case "unsigned-read-as-signed": return !t.signed;
    case "ignores-dequantization": return a === "position" || a === "skin" || a === "morph" || (a === "texcoord" && p.xform === "dequant");
    case "ignores-stride-padding": return a === "texcoord" ? t.size === 1 : geo; // the lit swatches use one constant vector: a garbled stride is below the pair tolerance
    case "ignores-attribute": return a === "normal" || a === "tangent";
    case "no-renormalization": return a === "normalLong";
    case "morph-delta-outside-node-transform": return a === "morph";
  }
}

const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "ignores-normalized", description: "accessor.normalized is ignored: normalized integers are read as raw integers (positions / UVs / deltas are 127x .. 65535x too big)", covers: ["KHR_mesh_quantization/behaviour.normalized-int-decoding", "KHR_mesh_quantization/behaviour.morph-target-types"] },
  { id: "treats-as-normalized", description: "non-normalized integers are treated as normalized (value / 127 .. 65535): the quantized range collapses", covers: ["KHR_mesh_quantization/behaviour.position-integer-types", "KHR_mesh_quantization/behaviour.texcoord-integer-types"] },
  { id: "signed-read-as-unsigned", description: "BYTE / SHORT data is read as UNSIGNED_BYTE / UNSIGNED_SHORT (negative values wrap)", covers: ["KHR_mesh_quantization/behaviour.position-integer-types", "KHR_mesh_quantization/behaviour.texcoord-integer-types", "KHR_mesh_quantization/behaviour.morph-target-types"] },
  { id: "unsigned-read-as-signed", description: "UNSIGNED_BYTE / UNSIGNED_SHORT data is read as BYTE / SHORT (large values turn negative)", covers: ["KHR_mesh_quantization/behaviour.position-integer-types", "KHR_mesh_quantization/behaviour.texcoord-integer-types"] },
  { id: "ignores-dequantization", description: "the dequantization transform is dropped: node scale + translation (position, morph), inverseBindMatrices (skin) or KHR_texture_transform (texcoord) are ignored", covers: ["KHR_mesh_quantization/behaviour.position-dequant-node-transform", "KHR_mesh_quantization/behaviour.position-dequant-inverse-bind", "KHR_mesh_quantization/behaviour.texcoord-dequant-via-texture-transform"] },
  { id: "ignores-stride-padding", description: "elements are read tightly packed although each element is padded to 4 bytes (BYTE VEC3 stride 4, SHORT VEC3 stride 8)", covers: ["KHR_mesh_quantization/behaviour.four-byte-element-alignment"] },
  { id: "morph-delta-outside-node-transform", description: "the morph target deltas are applied after the node's dequantization transform instead of in the space of the base positions (the same transform, README l.86): the delta is not scaled by the node", covers: ["KHR_mesh_quantization/behaviour.morph-deltas-same-transform"] },
  { id: "no-renormalization", description: "the quantized NORMAL is not renormalized (its length is 1.5): diffuse shading scales with the length of the vector, modelled as the swatch's base colour times 1.5", covers: ["KHR_mesh_quantization/behaviour.normals-renormalized"] },
  { id: "ignores-attribute", description: "a quantized NORMAL / TANGENT attribute is ignored (flat +Z normal / tangents generated from the UVs)", covers: ["KHR_mesh_quantization/behaviour.normal-tangent-normalized-types"] }
];
export const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id, p) ? { ...p, viewer: s.id } : p),
  rewrite: (json, p) => wire[s.id](json, p)
}));

export const meshQuantizationModule: FeatureModule = registerFeature({
  id: "ext.meshQuantization",
  group: "KHR_mesh_quantization",
  summary: "KHR_mesh_quantization (required): quantized POSITION / TEXCOORD / morph deltas / skinned positions (dequantized by node transform, KHR_texture_transform or inverseBindMatrices) cover a red X only when decoded; quantized NORMAL / TANGENT are compared under lighting.",
  axes: [
    { name: "attr", values: [...ATTRS] },
    { name: "type", values: ALL_TYPES },
    { name: "xform", values: ["dequant", "direct"] }
  ],
  valid: (p) => {
    const a = attrOf(p);
    if (a === "morph" && !MORPH_TYPES.includes(p.type as QT)) return "morph target deltas allow byte / short only (spec l.63)";
    if ((a === "normal" || a === "tangent" || a === "normalLong") && !VECTOR_TYPES.includes(p.type as QT)) return "NORMAL / TANGENT allow normalized byte / short only (spec l.45-46)";
    if (p.xform === "direct") {
      if (a !== "texcoord") return "the xform axis only varies for texcoord";
      if (!q(p).norm) return "direct (no dequantization transform) needs normalized integers";
    }
    return true;
  },
  oracle: "occlude",
  lighting: (p) => (p.attr === "normal" || p.attr === "tangent" || p.attr === "normalLong" ? "lit" : undefined),
  extensionsUsed: [EXT],
  extensionsRequired: [EXT],
  covers: [
    "KHR_mesh_quantization/behaviour.position-integer-types", "KHR_mesh_quantization/behaviour.texcoord-integer-types", "KHR_mesh_quantization/behaviour.normal-tangent-normalized-types",
    "KHR_mesh_quantization/behaviour.morph-target-types", "KHR_mesh_quantization/behaviour.must-be-required",
    "KHR_mesh_quantization/behaviour.position-dequant-node-transform", "KHR_mesh_quantization/behaviour.texcoord-dequant-via-texture-transform",
    "KHR_mesh_quantization/behaviour.position-dequant-inverse-bind", "KHR_mesh_quantization/behaviour.normalized-int-decoding",
    "KHR_mesh_quantization/behaviour.four-byte-element-alignment", "KHR_mesh_quantization/behaviour.morph-deltas-same-transform", "KHR_mesh_quantization/behaviour.normals-renormalized"
  ],
  coverWhere: {
    "KHR_mesh_quantization/behaviour.position-integer-types": { attr: ["position", "skin"] },
    "KHR_mesh_quantization/behaviour.texcoord-integer-types": { attr: ["texcoord"] },
    "KHR_mesh_quantization/behaviour.normal-tangent-normalized-types": { attr: ["normal", "tangent"] },
    "KHR_mesh_quantization/behaviour.morph-target-types": { attr: ["morph"] },
    "KHR_mesh_quantization/behaviour.must-be-required": "implicit",
    "KHR_mesh_quantization/behaviour.position-dequant-node-transform": { attr: ["position", "morph"] },
    "KHR_mesh_quantization/behaviour.texcoord-dequant-via-texture-transform": { attr: ["texcoord"], xform: ["dequant"] },
    "KHR_mesh_quantization/behaviour.position-dequant-inverse-bind": { attr: ["skin"] },
    "KHR_mesh_quantization/behaviour.normalized-int-decoding": { type: ["i8n", "i16n", "u8n", "u16n"] },
    "KHR_mesh_quantization/behaviour.morph-deltas-same-transform": { attr: ["morph"] },
    "KHR_mesh_quantization/behaviour.normals-renormalized": { attr: ["normalLong"] },
    "KHR_mesh_quantization/behaviour.four-byte-element-alignment": [{ attr: ["position", "skin", "morph"] }, { attr: ["texcoord"], type: ["i8", "i8n", "u8", "u8n"] }]
  },
  coverNotes: {
    "KHR_mesh_quantization/behaviour.must-be-required": "the extension is listed in extensionsRequired; a viewer without it must refuse (not tested: every engine supports it, and the unsupported case is covered by ext.required)",
    "KHR_mesh_quantization/behaviour.normalized-int-decoding": "positions are only checked to ~0.3% (a divisor of 128 instead of 127 moves a vertex < 1 pixel); NORMAL / TANGENT compare shading",
    "KHR_mesh_quantization/behaviour.normals-renormalized": "a comparePair under lighting (weak oracle): the over-long quantized normal must shade like its normalized float twin; the viewer that skips the renormalization is modelled as a brighter swatch",
    "KHR_mesh_quantization/behaviour.normal-tangent-normalized-types": "a wrong normalization divisor is hidden by the shader's renormalization; the mutants are sign / attribute handling",
    "KHR_mesh_quantization/behaviour.four-byte-element-alignment": "checked on the geometric cells (VEC3 byte / short, VEC2 byte); VEC2 short is naturally aligned and the lit NORMAL / TANGENT swatches carry one constant vector, so a garbled stride stays below the pair tolerance"
  },
  mutants,
  build(p, cell) {
    const a = attrOf(p);
    const doc = cell.scene.doc;
    if (a === "texcoord" && p.xform === "dequant") doc.json.extensionsUsed = [EXT, EXT_TT];
    if (a === "normal" || a === "tangent" || a === "normalLong") { buildLit(cell, a === "tangent" ? "tangent" : "normal", p.type as QT, a === "normalLong"); return; }
    addXPlate(cell);
    const t = q(p);
    if (a === "position") buildPosition(cell, t);
    else if (a === "skin") buildSkin(cell, t);
    else if (a === "morph") buildMorph(cell, p.type as QT);
    else buildTexcoord(cell, p.type as QT, String(p.xform));
    addCheckMarker(cell);
  }
});
