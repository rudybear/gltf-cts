/**
 * Lit_NormalGate (lit.normalGate): SELF-VERIFYING shading-normal rules. Specification.adoc line numbers refer to the local copy used by the audit.
 *
 *   flat                   l.1818-1823  without NORMAL the primitive has implicit FLAT normals (one per triangle), also when triangles share vertices
 *                          (indexed / strip) and for every triangle topology. The normal follows the CCW winding.
 *   flat-tangents-ignored  l.1818        without NORMAL the provided TANGENTs are ignored (garbage tangents that would visibly change the shading)
 *   tangent-uv1            l.1826        generated tangents use the TEXCOORD set of the normal texture (texCoord 1, oriented differently from set 0);
 *                                        Sample-Assets #307 base case "provided normals and generated tangents", with its topology variants
 *   bitangent-w+1 / -1     l.1830, l.2873 B = cross(N, T) * w; the normal texture's green channel points along +Y (= along B)
 *   backface               l.2965        the normals of the back faces of a double-sided material are negated
 *   occ-*                  l.2885-2901   the occlusion texture only affects INDIRECT light; effective occlusion = 1 + strength * (R - 1)
 *
 * Oracle (reveal, the same trick as khr.lightsPunctual, staging `lighting: "asset"` = no light but the asset's own): the plate is a METAL (green base,
 * roughness 0.25) lit by ONE directional light that is placed on the mirror direction of the expected shading normal N (L = 2 (N.V) N - V for the
 * orthographic view V = +Z). Then the GGX peak sits exactly at the expected normal and falls to ~0 a few degrees away: the plate reads GREEN only
 * when the viewer's shading normal is N, and BLACK with a dim red X (emissive "ghost" texture) for any other normal. Every plausible wrong normal
 * (smooth instead of flat, +Z, tangents used, tangent from set 0, bitangent flipped, ...) is tens of degrees away, so it renders RED.
 * The test faces are the only ones that carry the ghost X (the neighbour faces of the shared-vertex roofs map to a black texel margin).
 * Occlusion cases use a diffuse plate: `occ-direct` under the asset light (the plate must stay lit although R = 0), the others under the
 * "furnace" staging (a uniform white environment = pure indirect light, no direct light) where occlusion is visible.
 * A viewer that ignores the occlusion texture altogether shows `occ-direct` correctly (the spec lets path tracers ignore it), but fails the
 * furnace cells.
 *
 * Mutants are JSON rewrites of what a broken viewer computes. `shadeAsset` below is an independent CPU reader (a spec-conforming viewer on the
 * glTF JSON) that proves: correct = every sample point green, every mutant red.
 */
import { CellBuilder } from "../../cell/cell";
import { SceneBuilder } from "../../cell/scene";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { dataUri, f32, fromDataUri } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { add3, cross3, dot3, norm3, scale3, type V3 } from "../../oracle/lit";
import { linearToSrgb8 } from "../../oracle/material";
import type { Colour, MarkerMeta, SamplePoint } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { decodePng } from "../../raster/png";
import { classifyColour } from "../../raster/markers";
import { NEAREST_CLAMP } from "../materialCommon";
import { mapSlotImages } from "../rewrite";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

const EXT = "KHR_lights_punctual";
export type V4 = [number, number, number, number];
export type UV = [number, number];
export type Q = [number, number, number, number];
export const rad = (d: number) => (d * Math.PI) / 180;
export const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
export const q8 = (x: number) => Math.round(x * 255);

export const CASES = ["flat", "flat-tangents-ignored", "tangent-uv1", "bitangent-w+1", "bitangent-w-1", "backface", "occ-direct", "occ-strength0", "occ-partial", "occ-full", "occ-none"] as const;
export const TOPOLOGIES = ["triangles", "triangles-noindex", "strip", "fan"] as const;
type Case = (typeof CASES)[number];
type Topology = (typeof TOPOLOGIES)[number];
const TOPOLOGY_CASES: Case[] = ["flat", "flat-tangents-ignored", "tangent-uv1"];
const isOcc = (c: Case): boolean => c.startsWith("occ-");

/* ---------------------------------------------------------------- design constants */
const TILT = rad(30); // flat slopes and the back-face normal
const K = Math.tan(TILT);
export const SW_Y = 0.05;
const HH = 0.2; // half height of the flat cases' plates (0.4 tall)
const WA = 0.3; // width of the tested face
export const PLATE = 0.36; // square plates of the other cases
export const ROUGH = 0.25;
export const LUX_SPEC = 0.5;
const LUX_DIFFUSE = Math.round(0.9 * Math.PI * 1000) / 1000;
const GHOST_RED = 140;
/** Tangent-space normal of the normal texture: 32 degrees toward (0.6, 0.8), both components non-zero so that swapping or mirroring either one is detectable. */
const TS_RAW: V3 = [Math.sin(rad(32)) * 0.6, Math.sin(rad(32)) * 0.8, Math.cos(rad(32))];
export const TEXEL: [number, number, number] = [q8((TS_RAW[0] + 1) / 2), q8((TS_RAW[1] + 1) / 2), q8((TS_RAW[2] + 1) / 2)];
export const decodeTexel = (t: number[]): V3 => norm3([(2 * t[0]) / 255 - 1, (2 * t[1]) / 255 - 1, (2 * t[2]) / 255 - 1]);
const TS = decodeTexel(TEXEL);
const GARBAGE_TANGENT: V4 = [1, 0, 0, 1];

/** Sample points on the strokes of the ghost X (texture fractions; the box-fraction map is the identity on the tested face). */
export const POINTS: SamplePoint[] = [{ s: 0.34, t: 0.34 }, { s: 0.66, t: 0.34 }, { s: 0.5, t: 0.5 }, { s: 0.34, t: 0.66 }, { s: 0.66, t: 0.66 }];

/** 64x64: black, a dim red X inside an 8-texel black margin (the neighbour faces sample the margin column, so they stay black). */
export function ghostImage(): RGBAImage {
  const img = new RGBAImage(64, 64, [0, 0, 0, 255]);
  img.line(10, 10, 54, 54, 7, [GHOST_RED, 0, 0, 255]);
  img.line(54, 10, 10, 54, 7, [GHOST_RED, 0, 0, 255]);
  return img;
}
export const GHOST = { name: "ghost_x", image: ghostImage() };
export const constImage = (c: number[]): RGBAImage => new RGBAImage(8, 8, [c[0], c[1], c[2], 255]);

/* ---------------------------------------------------------------- geometry */
export interface Prim {
  positions: V3[];
  uv0?: UV[];
  uv1?: UV[];
  normals?: V3[];
  tangents?: V4[];
  indices?: number[];
  mode: 4 | 5 | 6;
}
export interface Design {
  prim: Prim;
  mat: MatSpec;
  /** Node translation (x, y); z is always 0.01 above the backplate. */
  at: [number, number];
  /** World box (cell coordinates, relative to the cell centre) of the tested face. */
  box: { cx: number; cy: number; w: number; h: number };
  /** Expected shading normal under a spec-conforming viewer (gate cases). */
  nExp?: V3;
  lighting: "asset" | "furnace";
  light?: { lux: number; rot?: Q };
}

/** Triangles (index triples, CCW preserved) of a primitive. */
export function trianglesOf(prim: { indices?: number[]; mode: number; positions: unknown[] }): [number, number, number][] {
  const n = prim.indices ? prim.indices.length : prim.positions.length;
  const ix = (i: number) => (prim.indices ? prim.indices[i] : i);
  const out: [number, number, number][] = [];
  if (prim.mode === 4) for (let i = 0; i + 2 < n; i += 3) out.push([ix(i), ix(i + 1), ix(i + 2)]);
  else if (prim.mode === 5) for (let i = 0; i + 2 < n; i++) out.push(i % 2 === 0 ? [ix(i), ix(i + 1), ix(i + 2)] : [ix(i + 1), ix(i), ix(i + 2)]);
  else for (let i = 1; i + 1 < n; i++) out.push([ix(0), ix(i), ix(i + 1)]);
  return out;
}

export const faceNormal = (a: V3, b: V3, c: V3): V3 => norm3(cross3([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
/** Vertex-averaged ("smooth") normals of a primitive: what a viewer that smooths shared vertices computes. */
export function smoothNormals(positions: V3[], tris: [number, number, number][]): V3[] {
  const acc: V3[] = positions.map(() => [0, 0, 0] as V3);
  for (const t of tris) {
    const n = faceNormal(positions[t[0]], positions[t[1]], positions[t[2]]);
    for (const k of t) acc[k] = add3(acc[k], n);
  }
  return acc.map(norm3);
}

/**
 * A quad (BL, BR, TR, TL) in the requested topology. `z(x)` gives the height (tilted quads). UVs are per corner.
 * triangles = indexed (4 vertices), triangles-noindex = 6 vertices, strip = [TL, BL, TR, BR], fan = [BL, BR, TR, TL].
 */
export function quad(top: Topology, hw: number, hh: number, z: (x: number) => number, uv?: UV[]): Prim {
  const c: V3[] = [[-hw, -hh, z(-hw)], [hw, -hh, z(hw)], [hw, hh, z(hw)], [-hw, hh, z(-hw)]];
  const pick = (order: number[]): Pick<Prim, "positions" | "uv0"> => ({ positions: order.map((i) => c[i]), ...(uv ? { uv0: order.map((i) => uv[i]) } : {}) });
  if (top === "triangles") return { ...pick([0, 1, 2, 3]), indices: [0, 1, 2, 0, 2, 3], mode: 4 };
  if (top === "triangles-noindex") return { ...pick([0, 1, 2, 0, 2, 3]), mode: 4 };
  if (top === "strip") return { ...pick([3, 0, 2, 1]), mode: 5 };
  return { ...pick([0, 1, 2, 3]), mode: 6 };
}
export const STD_UV: UV[] = [[0, 1], [1, 1], [1, 0], [0, 0]]; // BL, BR, TR, TL: u along +X, v down (+Y is up in the image)
const ROT_UV: UV[] = [[0, 0], [0, 1], [1, 1], [1, 0]]; // u along +Y, v along +X (T = +Y, B = -X: w = +1)
export const retarget = (prim: Prim, f: (p: Prim) => void): Prim => (f(prim), prim);

/**
 * A "roof": columns at x0 < x1 < x2 < x3 (rows t / b), faces x0-x1 (B), x1-x2 (A, the tested face, normal tilted TILT toward -X) and x2-x3 (B, tilted
 * the other way). The columns x1 / x2 are shared by A and its neighbours, so SMOOTH normals at them are (0, 0, 1): 30 degrees away from A's flat normal.
 * The shared vertices carry UV columns 0 (x0, x1) and 1 (x2, x3) so that the neighbours sample the ghost's black margin and only A shows the X.
 */
function roof(top: "triangles" | "strip"): Prim {
  const xs = [-0.2, -0.1, 0.2, 0.3];
  const zs = [K * 0.1, 0, K * WA, K * WA - K * 0.1]; // valley at x1, ridge at x2
  const us = [0, 0, 1, 1];
  const positions: V3[] = [];
  const uv0: UV[] = [];
  for (let i = 0; i < 4; i++) {
    positions.push([xs[i], HH, r6(zs[i])], [xs[i], -HH, r6(zs[i])]); // t, b
    uv0.push([us[i], 0], [us[i], 1]);
  }
  if (top === "strip") return { positions, uv0, mode: 5 };
  const indices: number[] = [];
  for (let c = 0; c < 3; c++) {
    const t0 = 2 * c, b0 = 2 * c + 1, t1 = 2 * c + 2, b1 = 2 * c + 3;
    indices.push(t0, b0, t1, t1, b0, b1);
  }
  return { positions, uv0, indices, mode: 4 };
}

/* ---------------------------------------------------------------- light placement */
/** L = 2 (N.V) N - V for V = +Z: the light direction whose GGX peak sits at normal N when seen from +Z. */
export function mirrorLight(n: V3): V3 {
  const d = n[2];
  return norm3([2 * d * n[0], 2 * d * n[1], 2 * d * n[2] - 1]);
}
/** Rotation taking +Z to `l`, so that the node's -Z axis (the light direction) is -l. */
export function rotationTo(l: V3): Q {
  const ax: V3 = [-l[1], l[0], 0]; // cross(Z, l)
  const s = Math.hypot(ax[0], ax[1]);
  if (s < 1e-9) return [0, 0, 0, 1];
  const a = Math.acos(Math.max(-1, Math.min(1, l[2])));
  const k = Math.sin(a / 2) / s;
  return [r6(ax[0] * k), r6(ax[1] * k), 0, r6(Math.cos(a / 2))];
}

export const tangentFrame = (t: V3, w: number, n: V3): V3 => norm3(add3(scale3(t, TS[0]), scale3(scale3(cross3(n, t), w), TS[1]), scale3(n, TS[2])));
const N_FLAT: V3 = [-Math.sin(TILT), 0, Math.cos(TILT)];
export const ROT_FRAME_N: V3 = tangentFrame([0, 1, 0], 1, [0, 0, 1]); // UV with u along +Y: T = +Y, B = -X

/* ---------------------------------------------------------------- the cases */
export const GATE_MAT = (name: string, extra: Partial<MatSpec> = {}): MatSpec => ({
  name, baseColorFactor: [0, 1, 0, 1], metallicFactor: 1, roughnessFactor: ROUGH, emissiveFactor: [1, 1, 1], emissiveTex: { img: GHOST, sampler: NEAREST_CLAMP }, ...extra
});
const NORMAL_TEX = (texCoord?: 0 | 1): NonNullable<MatSpec["normalTex"]> => ({ img: { name: "normal_tex", image: constImage(TEXEL) }, sampler: NEAREST_CLAMP, ...(texCoord ? { texCoord } : {}) });
export const per = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
export const square = (): Design["box"] => ({ cx: 0, cy: SW_Y, w: PLATE, h: PLATE });

export function designOf(p: Params): Design {
  const c = String(p.case) as Case;
  const top = String(p.topology) as Topology;
  const gate = (nExp: V3, prim: Prim, mat: MatSpec, box: Design["box"], at: [number, number]): Design => ({ prim, mat, at, box, nExp, lighting: "asset", light: { lux: LUX_SPEC, rot: rotationTo(mirrorLight(nExp)) } });
  const flatBox: Design["box"] = { cx: 0, cy: SW_Y, w: WA, h: 2 * HH };
  if (c === "flat") {
    const roofy = top === "triangles" || top === "strip";
    // the tested face's centre is x = 0.05 on the roof (columns -0.1 .. 0.2): shift the node so that it sits at the cell centre
    const prim = roofy ? roof(top as "triangles" | "strip") : quad(top, WA / 2, HH, (x) => r6(K * (x + WA / 2)), STD_UV);
    return gate(N_FLAT, prim, GATE_MAT("flat"), flatBox, [roofy ? -0.05 : 0, SW_Y]);
  }
  const half = PLATE / 2;
  if (c === "flat-tangents-ignored") {
    const prim = retarget(quad(top, half, half, () => 0, ROT_UV), (q) => (q.tangents = per(q.positions.length, GARBAGE_TANGENT)));
    return gate(ROT_FRAME_N, prim, GATE_MAT("flat-tangents-ignored", { normalTex: NORMAL_TEX() }), square(), [0, SW_Y]);
  }
  if (c === "tangent-uv1") {
    const prim = quad(top, half, half, () => 0, STD_UV);
    // set 1 rotated against set 0: the normal texture uses set 1, the ghost set 0
    const rot = quad(top, half, half, () => 0, ROT_UV);
    prim.uv1 = rot.uv0;
    prim.normals = per(prim.positions.length, [0, 0, 1] as V3);
    return gate(ROT_FRAME_N, prim, GATE_MAT("tangent-uv1", { normalTex: NORMAL_TEX(1) }), square(), [0, SW_Y]);
  }
  if (c === "bitangent-w+1" || c === "bitangent-w-1") {
    const w = c === "bitangent-w+1" ? 1 : -1;
    const prim = retarget(quad("triangles", half, half, () => 0, STD_UV), (q) => {
      q.normals = per(4, [0, 0, 1] as V3);
      q.tangents = per(4, [1, 0, 0, w] as V4);
    });
    return gate(tangentFrame([1, 0, 0], w, [0, 0, 1]), prim, GATE_MAT(c, { normalTex: NORMAL_TEX() }), square(), [0, SW_Y]);
  }
  if (c === "backface") {
    // planar plate wound clockwise (its back faces the camera) with provided normals that point AWAY: the flip makes them N_FLAT
    const prim = retarget(quad("triangles", half, half, () => 0, STD_UV), (q) => {
      q.normals = per(4, scale3(N_FLAT, -1));
      q.indices = [0, 2, 1, 0, 3, 2];
    });
    return gate(N_FLAT, prim, GATE_MAT("backface", { doubleSided: true }), square(), [0, SW_Y]);
  }
  // occlusion cases: diffuse plates, normal +Z
  const prim = retarget(quad("triangles", half, half, () => 0, STD_UV), (q) => (q.normals = per(4, [0, 0, 1] as V3)));
  const R = c === "occ-none" ? 255 : 0;
  const strength = c === "occ-strength0" ? 0 : c === "occ-partial" ? 0.25 : c === "occ-full" || c === "occ-none" ? undefined : 1;
  const occ: NonNullable<MatSpec["occlusionTex"]> = { img: { name: "occlusion_tex", image: constImage([R, 255 - R, 255 - R]) }, sampler: NEAREST_CLAMP, ...(strength !== undefined ? { strength } : {}) };
  const mat: MatSpec = c === "occ-full"
    ? { name: c, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.3, 0], occlusionTex: occ }
    : { name: c, baseColorFactor: [0, 1, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [1, 1, 1], emissiveTex: { img: GHOST, sampler: NEAREST_CLAMP }, occlusionTex: occ };
  return { prim, mat, at: [0, SW_Y], box: square(), lighting: c === "occ-direct" ? "asset" : "furnace", ...(c === "occ-direct" ? { light: { lux: LUX_DIFFUSE } } : {}) };
}

export const lightingOf = (p: Params): "asset" | "furnace" => (isOcc(String(p.case) as Case) && p.case !== "occ-direct" ? "furnace" : "asset");

export function build(p: Params, cell: CellBuilder): void {
  buildDesign(designOf(p), cell, { case: p.case, topology: p.topology });
}
/** Emit a Design (plate primitive, material, optional directional light) and its marker into the cell. */
export function buildDesign(d: Design, cell: CellBuilder, sim: Record<string, unknown>): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const pr = d.prim;
  const min = [0, 1, 2].map((i) => Math.min(...pr.positions.map((v) => v[i])));
  const max = [0, 1, 2].map((i) => Math.max(...pr.positions.map((v) => v[i])));
  const attributes: Record<string, number> = { POSITION: doc.addPositions(pr.positions.flat(), min, max) };
  if (pr.normals) attributes.NORMAL = doc.addFloats(pr.normals.flat(), "VEC3");
  if (pr.tangents) attributes.TANGENT = doc.addFloats(pr.tangents.flat(), "VEC4");
  if (pr.uv0) attributes.TEXCOORD_0 = doc.addTexCoords(pr.uv0.flat());
  if (pr.uv1) attributes.TEXCOORD_1 = doc.addTexCoords(pr.uv1.flat());
  const prim: Record<string, unknown> = { attributes, material: materialIndex(scene, d.mat), mode: pr.mode };
  if (pr.indices) prim.indices = doc.addIndices16(pr.indices);
  const mesh = doc.push("meshes", { name: "plate", primitives: [prim] });
  cell.addChild(scene.node({ name: "plate", mesh, translation: [d.at[0], d.at[1], 0.01] }));
  if (d.light) {
    const root = (doc.json.extensions ??= {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    root[EXT] = { lights: [{ type: "directional", color: [1, 1, 1], intensity: d.light.lux }] };
    cell.addRoot(doc.push("nodes", { name: "light", ...(d.light.rot ? { rotation: d.light.rot } : {}), extensions: { [EXT]: { light: 0 } } }));
    const used = ((doc.json.extensionsUsed ??= []) as string[]);
    if (!used.includes(EXT)) used.push(EXT);
  }
  cell.addMarker({ id: "plate", oracle: "reveal", box: cell.boxOf([d.box.cx, d.box.cy], [d.box.w, d.box.h], 1), expected: "green", samplePoints: POINTS, sim });
}

/* ---------------------------------------------------------------- the independent reader: glTF JSON -> colours */
const srgbToLin = (c: number): number => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const sRGB = (x: number): number => linearToSrgb8(Math.min(1, Math.max(0, x)));
const qRot = (q: Q, v: V3): V3 => {
  const [x, y, z, w] = q;
  const t: V3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
};
const bytesOf = (j: GltfJson): Uint8Array => fromDataUri(j.buffers[0].uri);
function readAcc(j: GltfJson, idx: number): { data: number[][]; type: string } {
  const a = j.accessors[idx];
  const v = j.bufferViews[a.bufferView];
  const bytes = bytesOf(j);
  const n = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
  const at = bytes.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const comp = a.componentType === CT.f32 ? 4 : 2;
  const dv = new DataView(bytes.buffer, at, a.count * n * comp);
  const data: number[][] = [];
  for (let i = 0; i < a.count; i++) {
    const row: number[] = [];
    for (let k = 0; k < n; k++) row.push(comp === 4 ? dv.getFloat32((i * n + k) * 4, true) : dv.getUint16((i * n + k) * 2, true));
    data.push(row);
  }
  return { data, type: a.type };
}
function texel(j: GltfJson, info: GltfJson | undefined, uv: (set: number) => UV | undefined): [number, number, number, number] | undefined {
  if (!info) return undefined;
  const t = uv(info.texCoord ?? 0);
  if (!t) return undefined;
  const pic = decodePng(fromDataUri(j.images[j.textures[info.index].source].uri));
  const x = Math.min(pic.width - 1, Math.max(0, Math.floor(t[0] * pic.width)));
  const y = Math.min(pic.height - 1, Math.max(0, Math.floor(t[1] * pic.height)));
  return pic.get(x, y) as [number, number, number, number];
}

export interface ShadeOptions {
  /** "asset": the light nodes of the asset; "furnace": a uniform white environment as the only light. */
  lighting: "asset" | "furnace";
  box: Design["box"];
}
/** Colour class at each sample point of the plate, as a spec-conforming viewer renders the glTF JSON. */
export function shadeAsset(j: GltfJson, o: ShadeOptions): Colour[] {
  const node = j.nodes.find((n: GltfJson) => n.name === "plate");
  const prim = j.meshes[node.mesh].primitives[0];
  const mat = j.materials[prim.material];
  const attr = (k: string): number[][] | undefined => (prim.attributes[k] !== undefined ? readAcc(j, prim.attributes[k]).data : undefined);
  const pos = attr("POSITION")!.map((r) => r as V3);
  const idx = prim.indices !== undefined ? readAcc(j, prim.indices).data.map((r) => r[0]) : undefined;
  const nrm = attr("NORMAL")?.map((r) => r as V3);
  const tan = attr("TANGENT")?.map((r) => r as V4);
  const uvs = [attr("TEXCOORD_0")?.map((r) => r as UV), attr("TEXCOORD_1")?.map((r) => r as UV)];
  const tris = trianglesOf({ indices: idx, mode: prim.mode ?? 4, positions: pos });
  const t = node.translation as V3;
  const used = new Set<string>(j.extensionsUsed ?? []);
  // directional lights of the asset (a viewer that ignores the extension sees none)
  const lights: { dir: V3; lux: number }[] = [];
  if (used.has(EXT)) {
    for (const n of j.nodes) {
      const li = n.extensions?.[EXT]?.light;
      if (li !== undefined) lights.push({ dir: qRot((n.rotation ?? [0, 0, 0, 1]) as Q, [0, 0, -1]), lux: j.extensions[EXT].lights[li].intensity ?? 1 });
    }
  }
  const pbr = mat.pbrMetallicRoughness ?? {};
  const base: V3 = (pbr.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3);
  const out: Colour[] = [];
  for (const sp of POINTS) {
    const x = o.box.cx - o.box.w / 2 + sp.s * o.box.w - t[0];
    const y = o.box.cy + o.box.h / 2 - sp.t * o.box.h - t[1];
    // the front-most triangle that covers (x, y) and is not culled
    let hit: { tri: [number, number, number]; b: V3; z: number; front: boolean } | undefined;
    for (const tri of tris) {
      const [a, b, c] = tri.map((i) => pos[i]);
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(det) < 1e-12) continue;
      const l1 = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det;
      const l2 = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
      const l0 = 1 - l1 - l2;
      if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
      const front = det > 0;
      if (!front && !mat.doubleSided) continue;
      const z = l0 * a[2] + l1 * b[2] + l2 * c[2];
      if (!hit || z > hit.z) hit = { tri, b: [l0, l1, l2], z, front };
    }
    if (!hit) { out.push("other"); continue; }
    const h = hit;
    const lerp = (rows: number[][]): number[] => rows[0].map((_, k) => h.tri.reduce((s, vi, m) => s + h.b[m] * rows[vi][k], 0));
    const pa = hit.tri.map((i) => pos[i]);
    const geo = faceNormal(pa[0], pa[1], pa[2]); // CCW geometric normal (flat normal)
    let N: V3 = nrm ? norm3(lerp(nrm) as V3) : geo;
    const uvAt = (set: number): UV | undefined => (uvs[set] ? (lerp(uvs[set]!) as UV) : undefined);
    // tangent space for the normal texture
    const nInfo = mat.normalTexture;
    let shade: V3 = N;
    if (nInfo) {
      const set = nInfo.texCoord ?? 0;
      let T: V3 | undefined;
      let w = 1;
      if (tan && nrm) { // provided normals AND tangents
        const tv = lerp(tan) as V4;
        T = norm3([tv[0], tv[1], tv[2]]);
        w = tv[3] < 0 ? -1 : 1;
      } else if (uvs[set]) { // generated: from positions, normals and the UV set of the normal texture
        const uv = hit.tri.map((i) => uvs[set]![i]);
        const e1 = [pa[1][0] - pa[0][0], pa[1][1] - pa[0][1], pa[1][2] - pa[0][2]];
        const e2 = [pa[2][0] - pa[0][0], pa[2][1] - pa[0][1], pa[2][2] - pa[0][2]];
        const du1 = uv[1][0] - uv[0][0], dv1 = uv[1][1] - uv[0][1], du2 = uv[2][0] - uv[0][0], dv2 = uv[2][1] - uv[0][1];
        const dd = du1 * dv2 - du2 * dv1;
        const tg = e1.map((_, k) => (e1[k] * dv2 - e2[k] * dv1) / dd) as V3; // dP/du
        const bt = e1.map((_, k) => (e2[k] * du1 - e1[k] * du2) / dd) as V3; // dP/dv
        T = norm3(add3(tg, scale3(N, -dot3(tg, N))));
        w = dot3(cross3(N, T), scale3(bt, -1)) < 0 ? -1 : 1; // the bitangent is -dP/dv (green points up in the image)
      }
      const tx = texel(j, nInfo, uvAt);
      if (T && tx) {
        const s = nInfo.scale ?? 1;
        const ts = decodeTexel(tx);
        const B = scale3(cross3(N, T), w);
        shade = norm3(add3(scale3(T, ts[0] * s), scale3(B, ts[1] * s), scale3(N, ts[2])));
      }
    }
    if (!hit.front) shade = scale3(shade, -1); // back face of a double-sided material: the normals are negated (l.2965)
    // metalness (blue) and roughness (green): factor x metallicRoughnessTexture (l.2740); both factors default to 1
    const mrt = texel(j, pbr.metallicRoughnessTexture, uvAt);
    const metal: number = (pbr.metallicFactor ?? 1) * (mrt ? mrt[2] / 255 : 1);
    const rough: number = (pbr.roughnessFactor ?? 1) * (mrt ? mrt[1] / 255 : 1);
    // occlusion (indirect only)
    let occ = 1;
    const oInfo = mat.occlusionTexture;
    const ot = texel(j, oInfo, uvAt);
    if (ot) occ = 1 + (oInfo.strength ?? 1) * (ot[0] / 255 - 1);
    // light
    let rgb: V3 = [0, 0, 0];
    if (o.lighting === "furnace") rgb = base.map((b) => b * (1 - metal) * occ) as V3; // irradiance 1 everywhere
    else {
      for (const L of lights) {
        const l = scale3(L.dir, -1);
        const NL = Math.max(0, dot3(shade, l));
        if (NL <= 0) continue;
        const V: V3 = [0, 0, 1];
        const Hh = norm3(add3(l, V));
        const NH = dot3(shade, Hh), NV = Math.max(1e-4, dot3(shade, V)), VH = dot3(V, Hh);
        const a = rough * rough, a2 = a * a;
        const D = a2 / (Math.PI * Math.pow(NH * NH * (a2 - 1) + 1, 2));
        const Vis = 0.5 / (NL * Math.sqrt(NV * NV * (1 - a2) + a2) + NV * Math.sqrt(NL * NL * (1 - a2) + a2));
        const spec = D * Vis * NL * L.lux;
        const diff = (NL * L.lux) / Math.PI;
        const F = (f0: number) => f0 + (1 - f0) * Math.pow(1 - VH, 5);
        rgb = rgb.map((v, k) => v + base[k] * (1 - metal) * diff + F(metal * base[k] + (1 - metal) * 0.04) * spec) as V3;
      }
    }
    // emissive
    const ef: V3 = mat.emissiveFactor ?? [0, 0, 0];
    const et = texel(j, mat.emissiveTexture, uvAt);
    const em: V3 = et ? [ef[0] * srgbToLin(et[0]), ef[1] * srgbToLin(et[1]), ef[2] * srgbToLin(et[2])] : ef;
    out.push(classifyColour([sRGB(rgb[0] + em[0]), sRGB(rgb[1] + em[1]), sRGB(rgb[2] + em[2])]) as Colour);
  }
  return out;
}

/* ---------------------------------------------------------------- mutants (JSON rewrites) */
export const plate = (j: GltfJson): GltfJson => j.meshes.find((m: GltfJson) => m.name === "plate").primitives[0];
export const matOf = (j: GltfJson): GltfJson => j.materials[plate(j).material];
/** Append a float accessor to the embedded buffer and attach it to the plate primitive. */
function addAttr(j: GltfJson, name: string, rows: number[][], type: "VEC3" | "VEC4"): void {
  const bytes = f32(rows.flat());
  const prev = bytesOf(j);
  const at = Math.ceil(prev.length / 4) * 4;
  const all = new Uint8Array(at + bytes.length);
  all.set(prev);
  all.set(bytes, at);
  j.buffers[0].uri = dataUri(all);
  j.buffers[0].byteLength = all.length;
  j.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, target: 34962 });
  j.accessors.push({ bufferView: j.bufferViews.length - 1, componentType: CT.f32, count: rows.length, type });
  plate(j).attributes[name] = j.accessors.length - 1;
}
/** Overwrite the floats of an existing accessor in place. */
export function mapAcc(j: GltfJson, idx: number, fn: (row: number[]) => number[]): void {
  const a = j.accessors[idx];
  const rows = readAcc(j, idx).data.map(fn);
  const bytes = bytesOf(j).slice();
  const v = j.bufferViews[a.bufferView];
  bytes.set(f32(rows.flat()), (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
  j.buffers[0].uri = dataUri(bytes);
}
const tris = (j: GltfJson) => {
  const pr = plate(j);
  const pos = readAcc(j, pr.attributes.POSITION).data.map((r) => r as V3);
  return { pos, tris: trianglesOf({ indices: pr.indices !== undefined ? readAcc(j, pr.indices).data.map((r) => r[0]) : undefined, mode: pr.mode ?? 4, positions: pos }) };
};
const topOf = (p: Params): string => String(p.topology);

const FLAT_IDS = ["behaviour.flat-normals-when-absent", "mesh.primitive.attributes=NORMAL"];
const mutants: Mutant[] = [
  {
    id: "smooth-normals-when-absent", covers: [...FLAT_IDS, "behaviour.flat-normals-shared-vertices"],
    description: "viewer averages the normals of the triangles sharing a vertex when NORMAL is absent (smooth instead of flat)",
    mutate: (p) => ({ ...p, viewer: "smooth-normals-when-absent" }),
    rewrite: (j) => { const t = tris(j); addAttr(j, "NORMAL", smoothNormals(t.pos, t.tris), "VEC3"); },
    appliesTo: (p) => p.case === "flat" && (topOf(p) === "triangles" || topOf(p) === "strip")
  },
  {
    id: "plus-z-normals-when-absent", covers: [...FLAT_IDS, "behaviour.flat-normals-triangle-assembly"],
    description: "viewer shades with a constant +Z normal when NORMAL is absent",
    mutate: (p) => ({ ...p, viewer: "plus-z-normals-when-absent" }),
    rewrite: (j) => addAttr(j, "NORMAL", readAcc(j, plate(j).attributes.POSITION).data.map(() => [0, 0, 1]), "VEC3"),
    appliesTo: (p) => p.case === "flat"
  },
  {
    id: "flat-normal-from-clockwise-order", covers: [...FLAT_IDS, "behaviour.flat-normals-triangle-assembly"],
    description: "viewer derives the flat normal from the clockwise vertex order (the normal points away from the front face)",
    mutate: (p) => ({ ...p, viewer: "flat-normal-from-clockwise-order" }),
    rewrite: (j) => { const t = tris(j); addAttr(j, "NORMAL", smoothNormals(t.pos, t.tris).map((n) => scale3(n, -1)), "VEC3"); },
    appliesTo: (p) => p.case === "flat" && (topOf(p) === "triangles-noindex" || topOf(p) === "fan")
  },
  {
    id: "tangents-used-without-normals", covers: ["behaviour.tangents-ignored-without-normals", "mesh.primitive.attributes=TANGENT", "mesh.primitive.attributes=NORMAL", "material.normalTexture"],
    description: "viewer uses the provided TANGENT although NORMAL is absent (it derives the flat normal and keeps the tangents)",
    mutate: (p) => ({ ...p, viewer: "tangents-used-without-normals" }),
    rewrite: (j) => addAttr(j, "NORMAL", readAcc(j, plate(j).attributes.POSITION).data.map(() => [0, 0, 1]), "VEC3"),
    appliesTo: (p) => p.case === "flat-tangents-ignored"
  },
  {
    id: "tangent-generated-from-texcoord0", covers: ["behaviour.tangent-generation", "behaviour.tangent-generation-normal-texcoord", "material.normalTexture"],
    description: "viewer generates the tangents from TEXCOORD_0 although the normal texture uses TEXCOORD_1",
    mutate: (p) => ({ ...p, viewer: "tangent-generated-from-texcoord0" }),
    rewrite: (j) => { delete matOf(j).normalTexture.texCoord; },
    appliesTo: (p) => p.case === "tangent-uv1"
  },
  {
    id: "tangent-assumed-x-axis", covers: ["behaviour.tangent-generation", "material.normalTexture"],
    description: "viewer ignores the texture coordinates when generating tangents and uses T = +X, B = +Y",
    mutate: (p) => ({ ...p, viewer: "tangent-assumed-x-axis" }),
    rewrite: (j) => addAttr(j, "TANGENT", readAcc(j, plate(j).attributes.POSITION).data.map(() => [1, 0, 0, 1]), "VEC4"),
    appliesTo: (p) => p.case === "tangent-uv1"
  },
  {
    id: "tangent-w-ignored", covers: ["behaviour.bitangent-handedness", "mesh.primitive.attributes=TANGENT", "material.normalTexture"],
    description: "viewer ignores the W component of TANGENT (always bitangent = cross(N, T))",
    mutate: (p) => ({ ...p, viewer: "tangent-w-ignored" }),
    rewrite: (j) => mapAcc(j, plate(j).attributes.TANGENT, (r) => [r[0], r[1], r[2], 1]),
    appliesTo: (p) => p.case === "bitangent-w-1"
  },
  {
    id: "bitangent-cross-tangent-normal", covers: ["behaviour.bitangent-handedness", "mesh.primitive.attributes=TANGENT", "material.normalTexture"],
    description: "viewer computes the bitangent as cross(T, N) * w (the wrong operand order)",
    mutate: (p) => ({ ...p, viewer: "bitangent-cross-tangent-normal" }),
    rewrite: (j) => mapAcc(j, plate(j).attributes.TANGENT, (r) => [r[0], r[1], r[2], -r[3]]),
    appliesTo: (p) => p.case === "bitangent-w+1" || p.case === "bitangent-w-1"
  },
  {
    id: "normal-texture-green-inverted", covers: ["behaviour.normal-texture-green-up", "material.normalTexture"],
    description: "viewer reads the normal texture's green channel inverted (DirectX convention, +Y down)",
    mutate: (p) => ({ ...p, viewer: "normal-texture-green-inverted" }),
    rewrite: (j) => mapSlotImages(j, "normal", (t) => [t[0], 255 - t[1], t[2], t[3]]),
    appliesTo: (p) => p.case === "bitangent-w+1" || p.case === "bitangent-w-1"
  },
  {
    id: "back-face-normals-not-flipped", covers: ["behaviour.backface-normal-flip", "material.doubleSided", "mesh.primitive.attributes=NORMAL"],
    description: "viewer lights back faces of a double-sided material with the un-negated normal",
    mutate: (p) => ({ ...p, viewer: "back-face-normals-not-flipped" }),
    rewrite: (j) => mapAcc(j, plate(j).attributes.NORMAL, (r) => r.map((x) => -x)),
    appliesTo: (p) => p.case === "backface"
  },
  {
    id: "occlusion-applied-to-direct-light", covers: ["behaviour.occlusion-indirect-only"],
    description: "viewer multiplies the direct light by the occlusion (the texture darkens a plate lit by a directional light)",
    mutate: (p) => ({ ...p, viewer: "occlusion-applied-to-direct-light" }),
    rewrite: (j) => {
      const m = matOf(j);
      const info = m.occlusionTexture;
      const pic = decodePng(fromDataUri(j.images[j.textures[info.index].source].uri));
      const eff = 1 + (info.strength ?? 1) * (pic.get(0, 0)[0] / 255 - 1);
      m.pbrMetallicRoughness.baseColorFactor = [0, 1, 0, 1].map((x, i) => (i < 3 ? r6(x * eff) : 1));
    },
    appliesTo: (p) => p.case === "occ-direct"
  },
  {
    id: "occlusion-strength-ignored", covers: ["behaviour.occlusion-strength-formula", "material.occlusionTextureInfo.strength", "material.occlusionTexture"],
    description: "viewer ignores occlusionTexture.strength (treated as 1)",
    mutate: (p) => ({ ...p, viewer: "occlusion-strength-ignored" }),
    rewrite: (j) => { delete matOf(j).occlusionTexture.strength; },
    appliesTo: (p) => p.case === "occ-strength0" || p.case === "occ-partial"
  },
  {
    id: "occlusion-ignored", covers: ["behaviour.occlusion-indirect-only", "material.occlusionTexture"],
    description: "viewer ignores the occlusion texture: indirect light is not dimmed",
    mutate: (p) => ({ ...p, viewer: "occlusion-ignored" }),
    rewrite: (j) => { delete matOf(j).occlusionTexture; },
    appliesTo: (p) => p.case === "occ-full"
  },
  {
    id: "occlusion-read-from-green", covers: ["material.occlusionTexture"],
    description: "viewer reads the occlusion from the G channel instead of R",
    mutate: (p) => ({ ...p, viewer: "occlusion-read-from-green" }),
    rewrite: (j) => mapSlotImages(j, "occlusion", (t) => [t[1], t[1], t[2], t[3]]),
    appliesTo: (p) => p.case === "occ-none" || p.case === "occ-full"
  }
];

function viewerColours(p: Params): Colour[] {
  const scene = new SceneBuilder({});
  const cell = new CellBuilder(scene, "sim", []);
  build(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  const m = mutants.find((x) => x.id === p.viewer);
  if (m) m.rewrite!(json, p);
  const d = designOf(p);
  return shadeAsset(json, { lighting: d.lighting, box: d.box });
}
export const litNormalGate: FeatureModule = registerFeature({
  id: "lit.normalGate",
  group: "Lit_NormalGate",
  summary: "Self-verifying shading-normal rules (asset-lights staging): implicit flat normals, ignored tangents without normals, tangents from the normal texture's UV set, bitangent handedness and green-up, back-face normal flip, and occlusion acting on indirect light only. A metal plate shows a GGX highlight only at the expected shading normal; any other normal leaves it black with a red X.",
  axes: [
    { name: "case", values: [...CASES] },
    { name: "topology", values: [...TOPOLOGIES] }
  ],
  valid: (p) => (TOPOLOGY_CASES.includes(p.case as Case) || p.topology === "triangles" ? true : "topology only varies for the flat / tangent cases"),
  oracle: "reveal",
  sheet: false,
  lighting: lightingOf,
  covers: [
    "behaviour.flat-normals-when-absent",
    "behaviour.flat-normals-shared-vertices",
    "behaviour.flat-normals-triangle-assembly",
    "behaviour.tangents-ignored-without-normals",
    "behaviour.tangent-generation",
    "behaviour.tangent-generation-normal-texcoord",
    "behaviour.bitangent-handedness",
    "behaviour.normal-texture-green-up",
    "behaviour.backface-normal-flip",
    "behaviour.occlusion-indirect-only",
    "behaviour.occlusion-strength-formula",
    "material.doubleSided",
    "material.normalTexture",
    "material.occlusionTexture",
    "material.occlusionTextureInfo.strength",
    "mesh.primitive.attributes=TANGENT",
    "mesh.primitive.attributes=NORMAL"
  ],
  coverWhere: {
    "behaviour.flat-normals-when-absent": { case: ["flat"] },
    "behaviour.flat-normals-shared-vertices": { case: ["flat"], topology: ["triangles", "strip"] },
    "behaviour.flat-normals-triangle-assembly": { case: ["flat"] },
    "behaviour.tangents-ignored-without-normals": { case: ["flat-tangents-ignored"] },
    "behaviour.tangent-generation": { case: ["tangent-uv1", "flat-tangents-ignored"] },
    "behaviour.tangent-generation-normal-texcoord": { case: ["tangent-uv1"] },
    "behaviour.bitangent-handedness": { case: ["bitangent-w+1", "bitangent-w-1"] },
    "behaviour.normal-texture-green-up": { case: ["bitangent-w+1", "bitangent-w-1"] },
    "behaviour.backface-normal-flip": { case: ["backface"] },
    "behaviour.occlusion-indirect-only": { case: ["occ-direct", "occ-full"] },
    "behaviour.occlusion-strength-formula": { case: ["occ-strength0", "occ-partial"] },
    "material.doubleSided": { case: ["backface"] },
    "material.normalTexture": { case: ["flat-tangents-ignored", "tangent-uv1", "bitangent-w+1", "bitangent-w-1"] },
    "material.occlusionTexture": { case: ["occ-direct", "occ-strength0", "occ-partial", "occ-full", "occ-none"] },
    "material.occlusionTextureInfo.strength": { case: ["occ-strength0", "occ-partial"] },
    "mesh.primitive.attributes=TANGENT": { case: ["bitangent-w+1", "bitangent-w-1", "flat-tangents-ignored"] },
    "mesh.primitive.attributes=NORMAL": { case: ["flat", "flat-tangents-ignored", "backface"] }
  },
  coverNotes: {
    "behaviour.tangent-generation": "SHOULD in the spec (l.1826): the exact MikkTSpace result on a regular planar quad (u along +Y); degenerate UV layouts and UV seams are not tested",
    "behaviour.backface-normal-flip": "the flip of the geometric / provided normal (l.2965); the spec does not say how tangents and bitangents behave on back faces, so a normal texture on a back face is not tested",
    "behaviour.occlusion-indirect-only": "occ-direct passes in a viewer that ignores occlusion altogether (allowed for path tracers); occ-full (furnace staging) needs it",
    "behaviour.occlusion-strength-formula": "strength 0 and 0.25 with R = 0 against the full-occlusion reading; the numeric mix is judged only as green / not green"
  },
  mutants,
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const colours = viewerColours(viewer);
    return markers.map(() => colours);
  }
});
