/**
 * Shared pieces of the skin / instancing modules (skin.meshNode, skin.winding, skin.morphOrder, mesh.instancing,
 * mesh.instancingAnim): a skeleton + skin builder, a skinned (or rigid) check-plate primitive, and the helpers the
 * baked mutants use (node worlds of an embedded glTF, blended skin matrices, buffer patching).
 *
 * Plates are authored in WORLD space: the vertices are the inverse image of the target square under the vertex's
 * blended skin matrix, so a correct viewer lands the plate on the red X (see skinStatic.ts for the idea).
 */
import { dataUri, f32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { localWith } from "../../oracle/animation";
import { clean, identity, invert, mul, rotation, scaling, translation, transformPoint, type Mat4 } from "../../oracle/mat4";
import { b64decode, loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { atlasMaterial, ATLAS_TL, bounds, CHECK_TL, cornerUvs, mutant, type MutantSpec, type UvWin } from "./common";
import type { Mutant } from "../types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type V3 = [number, number, number];
export type V4 = [number, number, number, number];
/** Local TRS of a node. */
export interface Local {
  t?: V3;
  r?: V4;
  s?: V3;
}
export const R90: V4 = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
export const localMat = (l: Local): Mat4 => mul(translation(l.t ?? [0, 0, 0]), mul(rotation(l.r ?? [0, 0, 0, 1]), scaling(l.s ?? [1, 1, 1])));
export const trsOf = (l: Local): Record<string, number[]> => ({ ...(l.t ? { translation: l.t } : {}), ...(l.r ? { rotation: l.r } : {}), ...(l.s ? { scale: l.s } : {}) });
export const originMat = (cell: CellBuilder): Mat4 => translation([cell.origin[0], cell.origin[1], 0]);

export interface Kit {
  /** Skeleton root node (child of the cell node). */
  skel: number;
  joints: number[];
  skin: number;
  /** Joint world matrices (cell origin included) at the pose the nodes carry. */
  world: Mat4[];
  worldSkel: Mat4;
  /** Skin matrices N_j = world(joint_j) * inverseBindMatrix_j. */
  N: Mat4[];
}
export interface KitSpec {
  skel: Local;
  joints: Local[];
  /** Local transforms of the joints at the bind pose (default: `joints`): inverseBindMatrix = inverse(bind world). */
  bind?: Local[];
  /** Explicit inverse bind matrices (overrides `bind`). */
  ibm?: Mat4[];
  /** Set `skin.skeleton` to the skeleton root. */
  skeletonSet: boolean;
  name?: string;
  /** Do not attach the skeleton root to the cell (the caller parents it). */
  detached?: boolean;
}

/** Skeleton root -> joints (siblings) -> skin with inverseBindMatrices. */
export function addSkin(cell: CellBuilder, k: KitSpec): Kit {
  const doc = cell.scene.doc;
  const nm = k.name ?? "skin";
  const skel = doc.push("nodes", { name: `${nm}.skeleton`, ...trsOf(k.skel), children: [] as number[] });
  const joints = k.joints.map((j, i) => doc.push("nodes", { name: `${nm}.joint${i}`, ...trsOf(j) }));
  doc.json.nodes[skel].children = joints;
  if (!k.detached) cell.addChild(skel);
  const org = originMat(cell);
  const worldSkel = mul(org, localMat(k.skel));
  const world = k.joints.map((j) => mul(worldSkel, localMat(j)));
  const bindWorld = (k.bind ?? k.joints).map((j) => mul(worldSkel, localMat(j)));
  const ibm = k.ibm ?? bindWorld.map((w) => invert(w));
  const N = world.map((w, i) => mul(w, ibm[i]));
  const ibmView = doc.addView(f32(ibm.flatMap((m) => m.map(clean))));
  const def: Record<string, unknown> = {
    name: nm,
    joints,
    inverseBindMatrices: doc.addAccessor({ bufferView: ibmView, componentType: CT.f32, count: joints.length, type: "MAT4" })
  };
  if (k.skeletonSet) def.skeleton = skel;
  return { skel, joints, skin: doc.push("skins", def), world, worldSkel, N };
}

/** Per-vertex blend of the skin matrices: sum of weight * N_j (what the spec's vertex matrix is). */
export function blend(N: Mat4[], j: number[], w: number[]): Mat4 {
  const S = new Array<number>(16).fill(0);
  j.forEach((ji, k) => N[ji].forEach((x, m) => (S[m] += w[k] * x)));
  return S;
}

export interface PrimSpec {
  /** Vertex positions (BL, BR, TR, TL) in the mesh's own space. */
  positions: number[][];
  /** Per-vertex joints / weights (omit for a mesh without skin attributes). */
  joints?: number[][];
  weights?: number[][];
  /** Reverse the triangle index order (the plate then faces the other way: author for a negative-determinant rule). */
  reverse?: boolean;
  uv?: UvWin;
  atlas?: string;
  /** Morph targets: one POSITION delta array (4 x vec3) each, plus the default weights. */
  targets?: number[][][];
  weightsDefault?: number[];
  name?: string;
}

/** A single-sided check plate mesh (see header); returns the mesh index. */
export function addPlateMesh(cell: CellBuilder, s: PrimSpec): number {
  const doc = cell.scene.doc;
  const pos = s.positions.map((c) => c.map((x) => Math.fround(clean(x))));
  const b = bounds(pos);
  const attributes: Record<string, number> = { POSITION: doc.addPositions(pos.flat(), b.min, b.max) };
  attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(s.uv ?? CHECK_TL).flat());
  if (s.joints && s.weights) {
    const pad4 = (a: number[]) => [...a, 0, 0, 0, 0].slice(0, 4);
    const view = doc.addView(u8(s.joints.flatMap(pad4)), { target: 34962 });
    attributes.JOINTS_0 = doc.addAccessor({ bufferView: view, componentType: CT.u8, count: 4, type: "VEC4" });
    attributes.WEIGHTS_0 = doc.addFloats(s.weights.flatMap(pad4), "VEC4");
  }
  const indices = doc.addIndices16(s.reverse ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  const prim: Record<string, unknown> = { attributes, indices, material: atlasMaterial(cell, s.atlas ?? ATLAS_TL), mode: 4 };
  if (s.targets) {
    prim.targets = s.targets.map((rows) => {
      const bb = bounds(rows);
      return { POSITION: doc.addAccessor({ bufferView: doc.addView(f32(rows.flat().map(clean)), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: bb.min, max: bb.max }) };
    });
  }
  const mesh: Record<string, unknown> = { name: s.name ?? "check.plate", primitives: [prim] };
  if (s.weightsDefault) mesh.weights = s.weightsDefault;
  return doc.push("meshes", mesh);
}

/* ---------- helpers of the baked mutants (operate on an embedded glTF JSON) ---------- */

export function parentMap(j: any): Map<number, number> {
  const p = new Map<number, number>();
  (j.nodes ?? []).forEach((n: any, i: number) => (n.children ?? []).forEach((c: number) => p.set(c, i)));
  return p;
}
/** World matrix of a node at its rest pose (the cell node's translation included). */
export function worldOf(j: any, i: number, parent = parentMap(j)): Mat4 {
  const l = localWith(j.nodes[i]);
  const p = parent.get(i);
  return p === undefined ? l : mul(worldOf(j, p, parent), l);
}
export const detOf = (m: Mat4): number => {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  return a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
};
/** Lowest common ancestor-or-self of a set of nodes. */
export function lca(j: any, nodes: number[]): number {
  const parent = parentMap(j);
  const chain = (n: number) => {
    const c: number[] = [];
    for (let i: number | undefined = n; i !== undefined; i = parent.get(i)) c.unshift(i);
    return c;
  };
  const chains = nodes.map(chain);
  let best = chains[0][0];
  for (let d = 0; chains.every((c) => c[d] !== undefined && c[d] === chains[0][d]); d++) best = chains[0][d];
  return best;
}
/** Reverse the winding of every check primitive's index buffer (a plate culled / un-culled in the other winding). */
export function reverseCheckIndices(j: any): void {
  const done = new Set<number>();
  for (const m of j.meshes) {
    if (!String(m.name).startsWith("check")) continue;
    for (const pr of m.primitives) {
      if (pr.indices === undefined || done.has(pr.indices)) continue;
      done.add(pr.indices);
      const idx = readAccessor(j, loadBuffers(j), pr.indices).map((e) => e[0]);
      for (let t = 0; t + 2 < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
      pr.indices = addU16Accessor(j, idx);
    }
  }
}
/** Append a UNSIGNED_SHORT SCALAR accessor to buffer 0 of an embedded glTF; returns its index. */
export function addU16Accessor(j: any, values: number[]): number {
  const old = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
  const off = Math.ceil(old.length / 4) * 4;
  const grown = new Uint8Array(off + Math.ceil((values.length * 2) / 4) * 4);
  grown.set(old);
  grown.set(new Uint8Array(Uint16Array.from(values).buffer), off);
  j.buffers[0] = { byteLength: grown.length, uri: dataUri(grown) };
  const bv = j.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: values.length * 2, target: 34963 }) - 1;
  return j.accessors.push({ bufferView: bv, componentType: 5123, count: values.length, type: "SCALAR" }) - 1;
}
  /** Skin matrices N_j = world(joint) * IBM of a skin in an embedded glTF. */
export function skinMatrices(j: any, skin: number): Mat4[] {
  const sk = j.skins[skin];
  const parent = parentMap(j);
  const ibm = sk.inverseBindMatrices !== undefined ? readAccessor(j, loadBuffers(j), sk.inverseBindMatrices) : undefined;
  return sk.joints.map((jn: number, k: number) => mul(worldOf(j, jn, parent), ibm ? ibm[k] : identity()));
}
export const linear3 = (m: Mat4): Mat4 => [m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1];
export { invert, mul, transformPoint, identity };

/** `mutant` whose JSON rewrite is a no-op wherever the mutant is declared ineffective. */
export const gmutant = (s: MutantSpec): Mutant => mutant({ ...s, ...(s.rewrite ? { rewrite: (j: any, p) => (s.effective(p) ? s.rewrite!(j, p) : undefined) } : {}) });
