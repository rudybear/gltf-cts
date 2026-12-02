/**
 * Accessor_Sparse (accessor.sparse): sparse accessors with and without a base bufferView.
 *
 * target=POSITION   the ✓ plate's POSITION accessor is sparse. Local corners are [0,W]^2 (node moved to
 *                   centre it) so vertex 0 = (0,0,0) is the zero default. Base present: base holds the correct
 *                   BL, BR and zeros for TR, TL; sparse [2,3] substitutes them (a viewer ignoring sparse
 *                   draws degenerate triangles). Base absent: sparse [1,2,3] fills everything but vertex 0.
 * target=TEXCOORD_0 positions are plain; the UV accessor is sparse. Base present: base UVs are right for
 *                   BL, BR and on the X tile for TR, TL; sparse [2,3] substitutes the check window. Base absent: base = zeros (texel (0,0)
 *                   is a red X tile) and sparse [0..3] supplies the check window.
 * indexType         the sparse index componentType (ubyte/ushort/uint).
 * offsets           sparse.indices.byteOffset and / or sparse.values.byteOffset (Specification.adoc l.1464, 1495): none | indices | values |
 *                   both. With an offset the bufferView starts with decoy bytes: 4 decoy bytes [1,0,1,0] before the indices (a viewer that
 *                   ignores the offset reads indices 1, 1 or 1, 0, ... and substitutes at the wrong vertices, collapsing the plate) and 16 zero bytes before the
 *                   values (it reads zero positions / UVs: a collapsed plate, or UV (0,0) on a red X tile; a 9.0 decoy let a huge triangle sweep across the plate with check UVs). The offsets are multiples of the index size / of 4.
 */
import { concat, f32, u16, u32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import {
  addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, CHECK_SIZE, CHECK_Z, corners, cornerUvs, mutant,
  normalsZ, X_TR
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";

const ICT = { u8: CT.u8, u16: CT.u16, u32: CT.u32 } as const;

export const sparse: FeatureModule = registerFeature({
  id: "accessor.sparse",
  group: "Accessor_Sparse",
  summary: "Sparse accessors: with/without a base bufferView, sparse index type, on POSITION or TEXCOORD_0.",
  axes: [
    { name: "base", values: ["present", "absent"] },
    { name: "indexType", values: ["u8", "u16", "u32"] },
    { name: "target", values: ["POSITION", "TEXCOORD_0"] },
    { name: "offsets", values: ["none", "indices", "values", "both"] }
  ],
  oracle: "occlude",
  covers: [
    "accessor.sparse",
    "accessor.sparse.count",
    "accessor.sparse.indices",
    "accessor.sparse.values",
    "accessor.sparse.indices.bufferView",
    "accessor.sparse.values.bufferView",
    "accessor.sparse.indices.byteOffset",
    "accessor.sparse.values.byteOffset",
    "accessor.sparse.indices.componentType",
    "accessor.sparse.indices.componentType=5121",
    "accessor.sparse.indices.componentType=5123",
    "accessor.sparse.indices.componentType=5125",
    "behaviour.sparse-substitution",
    "behaviour.sparse-without-bufferview-zero-filled",
    "mesh.primitive.attributes=POSITION",
    "mesh.primitive.attributes=TEXCOORD_0"
  ],
  coverWhere: {
    "accessor.sparse.indices.componentType=5121": { indexType: ["u8"] },
    "accessor.sparse.indices.componentType=5123": { indexType: ["u16"] },
    "accessor.sparse.indices.componentType=5125": { indexType: ["u32"] },
    "behaviour.sparse-without-bufferview-zero-filled": { base: ["absent"] },
    "accessor.sparse.indices.byteOffset": { offsets: ["indices", "both"] },
    "accessor.sparse.values.byteOffset": { offsets: ["values", "both"] },
    "mesh.primitive.attributes=POSITION": { target: ["POSITION"] },
    "mesh.primitive.attributes=TEXCOORD_0": { target: ["TEXCOORD_0"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const present = p.base === "present";
    const ict = p.indexType as "u8" | "u16" | "u32";
    const idxBytes = (ids: number[]) => (ict === "u8" ? u8(ids) : ict === "u16" ? u16(ids) : u32(ids));
    const attributes: Record<string, number> = {};

    const sparseAccessor = (type: "VEC2" | "VEC3", base: number[][] | undefined, ids: number[], values: number[][], extra: Record<string, unknown>) => {
      const n = type === "VEC3" ? 3 : 2;
      const baseView = base ? doc.addView(f32(base.flat()), { target: 34962 }) : undefined;
      const offIdx = p.offsets === "indices" || p.offsets === "both" ? 4 : 0;
      const offVal = p.offsets === "values" || p.offsets === "both" ? 16 : 0;
      const iv = doc.addView(concat([Uint8Array.from([1, 0, 1, 0].slice(0, offIdx)), idxBytes(ids)]));
      const vv = doc.addView(concat([f32(new Array(offVal / 4).fill(0)), f32(values.flat())]));
      return doc.addAccessor({
        ...(baseView !== undefined ? { bufferView: baseView } : {}),
        componentType: CT.f32,
        count: 4,
        type,
        ...extra,
        sparse: {
          count: ids.length,
          indices: { bufferView: iv, ...(offIdx ? { byteOffset: offIdx } : {}), componentType: ICT[ict] },
          values: { bufferView: vv, ...(offVal ? { byteOffset: offVal } : {}) }
        }
      });
      void n;
    };

    let nodeT: [number, number, number] | undefined;
    if (p.target === "POSITION") {
      const W = CHECK_SIZE;
      const local: number[][] = [[0, 0, 0], [W, 0, 0], [W, W, 0], [0, W, 0]];
      const b = bounds(local);
      const zero = [0, 0, 0];
      attributes.POSITION = present
        ? sparseAccessor("VEC3", [local[0], local[1], zero, zero], [2, 3], [local[2], local[3]], b)
        : sparseAccessor("VEC3", undefined, [1, 2, 3], [local[1], local[2], local[3]], b);
      attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_BL).flat());
      nodeT = [-W / 2, -W / 2, CHECK_Z];
    } else {
      const q = corners();
      attributes.POSITION = doc.addPositions(q.flat(), ...(Object.values(bounds(q)) as [number[], number[]]));
      const good = cornerUvs(CHECK_BL);
      const bad = cornerUvs(X_TR);
      attributes.TEXCOORD_0 = present
        ? sparseAccessor("VEC2", [good[0], good[1], bad[2], bad[3]], [2, 3], [good[2], good[3]], {})
        : sparseAccessor("VEC2", undefined, [0, 1, 2, 3], good, {});
    }
    attributes.NORMAL = normalsZ(doc, 4);
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh, translation: nodeT }));
    addCheckMarker(cell);
    void u32;
  },
  mutants: [
    mutant({
      id: "ignores-sparse-indices-byteOffset",
      description: "Viewer ignores sparse.indices.byteOffset and reads the index list from the start of its bufferView",
      effective: (p) => p.offsets === "indices" || p.offsets === "both",
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && delete a.sparse.indices.byteOffset) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-sparse-values-byteOffset",
      description: "Viewer ignores sparse.values.byteOffset and reads the replacement values from the start of their bufferView",
      effective: (p) => p.offsets === "values" || p.offsets === "both",
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && delete a.sparse.values.byteOffset) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-sparse",
      description: "Viewer ignores accessor.sparse and uses only the base data (zeros when there is no bufferView)",
      effective: () => true,
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.sparse) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-sparse-base",
      description: "Viewer applies sparse substitution onto zeros instead of the base bufferView data",
      effective: (p) => p.base === "present",
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && delete a.bufferView) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "sparse-indices-as-u16",
      description: "Viewer reads the sparse index list as UNSIGNED_SHORT whatever its componentType",
      effective: (p) => p.indexType !== "u16",
      rewrite: (j) => j.accessors.forEach((a: any) => a.sparse && (a.sparse.indices.componentType = 5123)) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
