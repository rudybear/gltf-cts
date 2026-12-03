/**
 * Accessor_SparseUse (accessor.sparseUse): sparse substitution on the accessors the base `accessor.sparse` module does not
 * touch. Specification.adoc l.1531-1542 ("Sparse Accessor Usage"): sparse applies to ANY accessor; sparse accessors exist
 * for morph targets (Khronos glTF-Sample-Assets issue #61: "sparse accessors AND morphing"). Sparse indices of all three
 * component types are crossed with every use. Sparse animation input / output live in `animation.sparse`.
 *
 * use=morphDelta     the POSITION delta accessor of a morph target is sparse (default weight 1). Base positions: the plate
 *                    with its top edge pulled down to a thin strip; deltas lift vertices 2, 3 (sparse) and vertex 1's x
 *                    (base data when present, sparse when absent). Present: the delta base holds a decoy at vertices 2, 3.
 * use=indices        the primitive's `indices` accessor (UNSIGNED_SHORT, six entries) is sparse. Present: the base has the
 *                    first triangle and a degenerate second one; absent: only the non-zero indices are listed.
 * use=uvUnorm8|16    TEXCOORD_0 stored as normalized UNSIGNED_BYTE / UNSIGNED_SHORT is sparse (normalized-integer sparse
 *                    values). Base present: vertices 0, 1 correct, 2, 3 on an X tile; sparse [2, 3] substitutes the check
 *                    window (vertex order BL, BR, TL, TR) (absent: the zero default is texel (0,0), an X tile). unorm8 elements (2 bytes) sit in a byteStride 4 base view as the spec requires for vertex
 *                    attributes, the sparse values are tightly packed (2 bytes per element, l.1505).
 * use=ibm            skin.inverseBindMatrices (MAT4) is sparse. Two joints; present: joint 0's matrix from the base, joint 1's
 *                    (a scale) replaced; absent: both replaced (a zero default would collapse the mesh).
 * use=interleaved    POSITION is sparse and its base bufferView is INTERLEAVED (byteStride 20: position + texcoord). The
 *                    sparse values are tightly packed, not strided (l.1503-1507). Base present only.
 * use=full           sparse.count == accessor.count: every element, the last one included, is replaced; the base (decoys)
 *                    or the zero default is never visible.
 * indexType          u8 | u16 | u32 sparse index component type.
 * base               present: a base bufferView with decoys at the replaced slots; absent: no bufferView (zero default).
 */
import { concat, f32, u16, u32, u8 } from "../../builder/bytes";
import { CT, type Doc } from "../../builder/doc";
import { clean, invert, mul, rotation, scaling, transformPoint, translation, type Mat4 } from "../../oracle/mat4";
import {
  addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, ATLAS_TL, bounds, CHECK_BL, CHECK_SIZE, CHECK_TL, CHECK_Z, corners, cornerUvs,
  mutant, normalsZ, X_TR
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const ICT = { u8: CT.u8, u16: CT.u16, u32: CT.u32 } as const;
type Comp = "f32" | "u16" | "u8";
const CSIZE: Record<Comp, number> = { f32: 4, u16: 2, u8: 1 };
const rowBytes = (row: number[], comp: Comp): Uint8Array => (comp === "f32" ? f32(row) : comp === "u16" ? u16(row) : u8(row));
const pack = (rows: number[][], comp: Comp, stride?: number): Uint8Array => {
  const raw = rows[0].length * CSIZE[comp];
  const st = stride ?? raw;
  const out = new Uint8Array(st * rows.length);
  rows.forEach((r, i) => out.set(rowBytes(r, comp), i * st));
  return out;
};
const idxBytes = (t: "u8" | "u16" | "u32", ids: number[]): Uint8Array => (t === "u8" ? u8(ids) : t === "u16" ? u16(ids) : u32(ids));

interface SparseSpec {
  componentType: number;
  type: "SCALAR" | "VEC2" | "VEC3" | "MAT4";
  comp: Comp;
  indexType: "u8" | "u16" | "u32";
  /** Element count of the accessor, the replaced indices and the replacement elements (tightly packed). */
  count: number;
  ids: number[];
  values: number[][];
  /** Base elements (all `count` of them) when present; absent = no bufferView. */
  base?: number[][];
  baseView?: Record<string, unknown>;
  /** Bytes between base elements (4-byte padded vertex attribute elements). */
  baseStride?: number;
  extra?: Record<string, unknown>;
}

/** An accessor with an optional base bufferView and `sparse` indices / values (their own unstrided, untargeted views). */
function sparseAccessor(doc: Doc, s: SparseSpec): number {
  const iv = doc.addView(idxBytes(s.indexType, s.ids));
  const vv = doc.addView(pack(s.values, s.comp));
  const acc: Record<string, unknown> = { componentType: s.componentType, count: s.count, type: s.type, ...s.extra };
  if (s.base) acc.bufferView = doc.addView(pack(s.base, s.comp, s.baseStride), { ...s.baseView, ...(s.baseStride ? { byteStride: s.baseStride } : {}) });
  acc.sparse = { count: s.ids.length, indices: { bufferView: iv, componentType: ICT[s.indexType] }, values: { bufferView: vv } };
  return doc.addAccessor(acc);
}

const R90: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const SKEL_T: [number, number, number] = [0.1, -0.05, 0];
const J_LOCAL: { t: [number, number, number]; r?: [number, number, number, number] }[] = [{ t: [0.25, 0.15, 0] }, { t: [-0.2, 0.1, 0], r: R90 }];
const IBM: Mat4[] = [translation([-0.1, 0.05, 0]), scaling([1.25, 0.8, 1])];
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const USES = ["morphDelta", "indices", "uvUnorm8", "uvUnorm16", "ibm", "interleaved", "full"];

export const sparseUse: FeatureModule = registerFeature({
  id: "accessor.sparseUse",
  group: "Accessor_SparseUse",
  summary:
    "Sparse accessors on morph target deltas, indices, normalized texcoords, inverseBindMatrices, an interleaved base bufferView and a fully replaced accessor, with every sparse index type, with and without a base bufferView.",
  axes: [
    { name: "use", values: USES },
    { name: "base", values: ["present", "absent"] },
    { name: "indexType", values: ["u8", "u16", "u32"] }
  ],
  valid: (p) => (p.use === "interleaved" && p.base === "absent" ? "an interleaved base needs a base bufferView" : true),
  oracle: "occlude",
  covers: [
    "accessor.sparse", "accessor.sparse.count", "accessor.sparse.indices", "accessor.sparse.values",
    "accessor.sparse.indices.bufferView", "accessor.sparse.values.bufferView", "accessor.sparse.indices.componentType",
    "accessor.sparse.indices.componentType=5121", "accessor.sparse.indices.componentType=5123", "accessor.sparse.indices.componentType=5125",
    "behaviour.sparse-substitution", "behaviour.sparse-without-bufferview-zero-filled", "behaviour.sparse-any-accessor",
    "behaviour.sparse-morph-target-delta", "behaviour.sparse-indices-accessor", "behaviour.sparse-inverse-bind-matrices",
    "behaviour.sparse-normalized-values", "behaviour.sparse-interleaved-base", "behaviour.sparse-count-equals-accessor-count",
    "accessor.normalized", "bufferView.byteStride", "mesh.primitive.targets", "mesh.primitive.targets=POSITION",
    "skin.inverseBindMatrices", "mesh.primitive.indices", "mesh.primitive.attributes=POSITION", "mesh.primitive.attributes=TEXCOORD_0"
  ],
  coverWhere: {
    "accessor.sparse.indices.componentType=5121": { indexType: ["u8"] },
    "accessor.sparse.indices.componentType=5123": { indexType: ["u16"] },
    "accessor.sparse.indices.componentType=5125": { indexType: ["u32"] },
    "behaviour.sparse-without-bufferview-zero-filled": { base: ["absent"] },
    "behaviour.sparse-morph-target-delta": { use: ["morphDelta"] },
    "behaviour.sparse-indices-accessor": { use: ["indices"] },
    "behaviour.sparse-inverse-bind-matrices": { use: ["ibm"] },
    "behaviour.sparse-normalized-values": { use: ["uvUnorm8", "uvUnorm16"] },
    "behaviour.sparse-interleaved-base": { use: ["interleaved"] },
    "behaviour.sparse-count-equals-accessor-count": { use: ["full"] },
    "accessor.normalized": { use: ["uvUnorm8", "uvUnorm16"] },
    "bufferView.byteStride": { use: ["uvUnorm8", "interleaved"] },
    "mesh.primitive.targets": { use: ["morphDelta"] },
    "mesh.primitive.targets=POSITION": { use: ["morphDelta"] },
    "skin.inverseBindMatrices": { use: ["ibm"] },
    "mesh.primitive.indices": { use: ["indices"] },
    "mesh.primitive.attributes=POSITION": { use: ["interleaved", "full"] },
    "mesh.primitive.attributes=TEXCOORD_0": { use: ["uvUnorm8", "uvUnorm16"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const present = p.base === "present";
    const indexType = p.indexType as "u8" | "u16" | "u32";
    const W = CHECK_SIZE;
    const local: number[][] = [[0, 0, 0], [W, 0, 0], [W, W, 0], [0, W, 0]];
    const attributes: Record<string, number> = {};
    const prim: Record<string, unknown> = { mode: 4 };
    let nodeT: [number, number, number] | undefined;
    let mesh: Record<string, unknown> | undefined;
    let skinNode = false;

    const plainUv = (win = CHECK_BL) => (attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(win).flat()));
    const lb = bounds(local);

    switch (p.use as string) {
      case "morphDelta": {
        const E = 0.04;
        const g = W - E;
        const g1 = 0.25;
        const base = [[0, 0, 0], [W - g1, 0, 0], [W, E, 0], [0, E, 0]];
        const bb = bounds(base);
        attributes.POSITION = doc.addPositions(base.flat(), bb.min, bb.max);
        plainUv();
        const finalDelta = [[0, 0, 0], [g1, 0, 0], [0, g, 0], [0, g, 0]];
        const dm = bounds(finalDelta);
        const spec = (ids: number[], baseRows?: number[][]): SparseSpec => ({
          componentType: CT.f32, type: "VEC3", comp: "f32", indexType, count: 4, ids, values: ids.map((i) => finalDelta[i]), base: baseRows,
          baseView: { target: 34962 }, extra: dm
        });
        const delta = present
          ? sparseAccessor(doc, spec([2, 3], [[0, 0, 0], [g1, 0, 0], [0, -g, 0], [0, -g, 0]]))
          : sparseAccessor(doc, spec([1, 2, 3]));
        prim.targets = [{ POSITION: delta }];
        mesh = { weights: [1] };
        nodeT = [-W / 2, -W / 2, CHECK_Z];
        break;
      }
      case "indices": {
        const q = corners();
        attributes.POSITION = doc.addPositions(q.flat(), ...(Object.values(bounds(q)) as [number[], number[]]));
        plainUv();
        const full = [0, 1, 2, 0, 2, 3];
        prim.indices = present
          ? sparseAccessor(doc, { componentType: CT.u16, type: "SCALAR", comp: "u16", indexType, count: 6, ids: [4, 5], values: [[2], [3]], base: [[0], [1], [2], [0], [1], [1]], baseView: { target: 34963 } })
          : sparseAccessor(doc, { componentType: CT.u16, type: "SCALAR", comp: "u16", indexType, count: 6, ids: [1, 2, 4, 5], values: [1, 2, 2, 3].map((x) => [x]) });
        void full;
        break;
      }
      case "uvUnorm8":
      case "uvUnorm16": {
        // vertex order BL, BR, TL, TR: the last vertex (TR) is shared by both triangles (0 1 3, 0 3 2), so losing it is a big error
        const [bl, br, tr, tl] = corners();
        const q = [bl, br, tl, tr];
        attributes.POSITION = doc.addPositions(q.flat(), ...(Object.values(bounds(q)) as [number[], number[]]));
        prim.indices = doc.addIndices16([0, 1, 3, 0, 3, 2]);
        const u8m = p.use === "uvUnorm8";
        const max = u8m ? 255 : 65535;
        const enc = (rows: number[][]) => rows.map((r) => r.map((v) => Math.round(v * max)));
        const reorder = (uv: [number, number][]) => [uv[0], uv[1], uv[3], uv[2]];
        const good = enc(reorder(cornerUvs(CHECK_BL)));
        const bad = enc(reorder(cornerUvs(X_TR)));
        const common = { componentType: u8m ? CT.u8 : CT.u16, type: "VEC2" as const, comp: (u8m ? "u8" : "u16") as Comp, indexType, count: 4, extra: { normalized: true } };
        attributes.TEXCOORD_0 = present
          ? sparseAccessor(doc, { ...common, ids: [2, 3], values: [good[2], good[3]], base: [good[0], good[1], bad[2], bad[3]], baseView: { target: 34962 }, ...(u8m ? { baseStride: 4 } : {}) })
          : sparseAccessor(doc, { ...common, ids: [0, 1, 2, 3], values: good });
        break;
      }
      case "ibm": {
        skinNode = true;
        break;
      }
      case "interleaved": {
        // [position (12 bytes), texcoord (8 bytes)] per vertex, stride 20; the sparse POSITION replaces vertices 2, 3
        const zero = [0, 0, 0];
        const uv = cornerUvs(CHECK_BL);
        const rows = [local[0], local[1], zero, zero].map((pos, i) => [...pos, ...uv[i]]);
        const view = doc.addView(pack(rows, "f32"), { target: 34962, byteStride: 20 });
        const iv = doc.addView(idxBytes(indexType, [2, 3]));
        const vv = doc.addView(pack([local[2], local[3]], "f32"));
        attributes.POSITION = doc.addAccessor({
          bufferView: view, componentType: CT.f32, count: 4, type: "VEC3", ...lb,
          sparse: { count: 2, indices: { bufferView: iv, componentType: ICT[indexType] }, values: { bufferView: vv } }
        });
        attributes.TEXCOORD_0 = doc.addAccessor({ bufferView: view, byteOffset: 12, componentType: CT.f32, count: 4, type: "VEC2" });
        nodeT = [-W / 2, -W / 2, CHECK_Z];
        break;
      }
      case "full": {
        const decoy = local.map((c) => [c[0] + 0.3, c[1], c[2]]);
        attributes.POSITION = sparseAccessor(doc, {
          componentType: CT.f32, type: "VEC3", comp: "f32", indexType, count: 4, ids: [0, 1, 2, 3], values: local, base: present ? decoy : undefined, baseView: { target: 34962 }, extra: lb
        });
        plainUv();
        nodeT = [-W / 2, -W / 2, CHECK_Z];
        break;
      }
    }

    if (skinNode) {
      buildSkin(cell, doc, p, present, indexType);
      return;
    }
    attributes.NORMAL = normalsZ(doc, 4);
    prim.attributes = attributes;
    if (prim.indices === undefined) prim.indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    prim.material = atlasMaterial(cell, ATLAS_BL);
    const meshIdx = doc.push("meshes", { name: "check.plate", primitives: [prim], ...mesh });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh: meshIdx, translation: nodeT }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-sparse",
      description: "Viewer ignores accessor.sparse everywhere and uses only the base data (zeros when there is no bufferView)",
      effective: () => true,
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.sparse) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "sparse-only-on-position",
      description: "Viewer applies sparse substitution only to POSITION vertex attributes (not to morph target deltas, indices, other attributes or inverseBindMatrices)",
      effective: (p) => p.use !== "interleaved" && p.use !== "full",
      rewrite: (j) => {
        const pos = new Set<number>();
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pos.add(pr.attributes.POSITION))); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.accessors.forEach((a: any, i: number) => !pos.has(i) && delete a.sparse); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    mutant({
      id: "ignores-sparse-base",
      description: "Viewer applies the sparse values onto zeros instead of the base bufferView data",
      effective: (p) => p.base === "present" && p.use !== "full",
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && delete a.bufferView) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "sparse-indices-as-u16",
      description: "Viewer reads the sparse index list as UNSIGNED_SHORT whatever its componentType",
      // one replaced index (ibm, base present) reads the same as UNSIGNED_SHORT: the zero padding supplies the high byte
      effective: (p) => p.indexType !== "u16" && !(p.use === "ibm" && p.base === "present"),
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && (a.sparse.indices.componentType = 5123)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "sparse-last-element-dropped",
      description: "Viewer substitutes only the first sparse.count - 1 elements (off by one: the last replaced element keeps its base value)",
      // a single replaced element (ibm, base present) cannot lose its last one: sparse.count must stay >= 1
      effective: (p) => !(p.use === "ibm" && p.base === "present"),
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && a.sparse.count > 1 && (a.sparse.count -= 1)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "base-stride-ignored",
      description: "Viewer ignores the byteStride of the interleaved base bufferView of a sparse accessor and reads it tightly packed",
      effective: (p) => p.use === "interleaved" || (p.use === "uvUnorm8" && p.base === "present"),
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && a.bufferView !== undefined && delete j.bufferViews[a.bufferView].byteStride) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "sparse-normalized-not-decoded",
      description: "Viewer reads normalized integer attributes (base and sparse values) as raw integers",
      effective: (p) => p.use === "uvUnorm8" || p.use === "uvUnorm16",
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.normalized) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});

/** use=ibm: the skinned plate of Skin_Static (two joints, ubyte JOINTS_0, skeleton set) with a sparse inverseBindMatrices accessor. */
function buildSkin(cell: Parameters<NonNullable<FeatureModule["build"]>>[1], doc: Doc, p: Params, present: boolean, indexType: "u8" | "u16" | "u32"): void {
  const nj = 2;
  const skel = doc.push("nodes", { name: "skin.skeleton", translation: SKEL_T, children: [] as number[] });
  const jointNodes: number[] = [];
  for (let j = 0; j < nj; j++) {
    const n: Record<string, unknown> = { name: `skin.joint${j}`, translation: J_LOCAL[j].t };
    if (J_LOCAL[j].r) n.rotation = J_LOCAL[j].r;
    jointNodes.push(doc.push("nodes", n));
  }
  doc.json.nodes[skel].children = jointNodes;
  cell.addChild(skel);
  const world = (j: number): Mat4 => {
    const l = mul(translation(J_LOCAL[j].t), rotation(J_LOCAL[j].r ?? [0, 0, 0, 1]));
    return mul(translation([cell.origin[0], cell.origin[1], 0]), mul(translation(SKEL_T), l));
  };
  const N = Array.from({ length: nj }, (_, j) => mul(world(j), IBM[j]));
  const vj: number[][] = [[0], [1], [1], [0, 1]];
  const vw: number[][] = [[1], [1], [1], [0.5, 0.5]];
  const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
  const loc = target.map((c, i) => {
    const S = new Array<number>(16).fill(0);
    vj[i].forEach((j, k) => N[j].forEach((x, m) => (S[m] += vw[i][k] * x)));
    return transformPoint(invert(S), c).map((x) => Math.fround(clean(x)));
  });
  const b = bounds(loc);
  const attributes: Record<string, number> = { POSITION: doc.addPositions(loc.flat(), b.min, b.max) };
  attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_TL).flat());
  attributes.NORMAL = normalsZ(doc, 4);
  const pad4 = (a: number[]) => [...a, 0, 0, 0, 0].slice(0, 4);
  attributes.JOINTS_0 = doc.addAccessor({ bufferView: doc.addView(u8(vj.flatMap(pad4)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" });
  attributes.WEIGHTS_0 = doc.addFloats(vw.flatMap(pad4), "VEC4");
  const ibms = IBM.map((m) => m.map(clean));
  const inverseBindMatrices = sparseAccessor(doc, {
    componentType: CT.f32, type: "MAT4", comp: "f32", indexType, count: nj,
    ...(present ? { ids: [1], values: [ibms[1]], base: [ibms[0], IDENT] } : { ids: [0, 1], values: ibms })
  });
  const skin = doc.push("skins", { name: "skin", joints: jointNodes, inverseBindMatrices, skeleton: skel });
  const mesh = doc.push("meshes", {
    name: "check.plate",
    primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4 }]
  });
  cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));
  addCheckMarker(cell);
  void p; void concat;
}
