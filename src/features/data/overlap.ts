/**
 * Buffer_Overlap (buffer.overlap, audit G09, glTF-Sample-Assets issue #311 "Test for overlapping buffer views"): bufferViews may overlap; the spec does not
 * forbid it. The plate is two triangles in two primitives of one mesh:
 *   vertices in storage order   0 BL, 1 BR, 2 TL, 3 TR     (the layout of the issue)
 *   primitive A   POSITION accessor over a view that covers vertices 0..2, indices (0, 1, 2)     = BL, BR, TL
 *   primitive B   POSITION accessor over a view that covers vertices 1..3, indices (0, 2, 1)     = BR, TR, TL (storage 1, 2, 3 -> local 0, 1, 2)
 * so vertices 1 and 2 are SHARED by the two views and the triangles tile the plate. A hole or a skewed triangle in the plate shows the red X.
 *   views   partial    A = vertices 0..2, B = vertices 1..3 (the issue's layout)
 *           nested     A = vertices 0..3, B = vertices 1..3 (B inside A)
 *           identical  A and B are two views over the same 4 vertices, B's indices (1, 3, 2) pick its triangle
 *   attrs   positions  only POSITION overlaps; TEXCOORD_0 has separate data per primitive
 *           positions+uvs  TEXCOORD_0 overlaps in the same way
 * (The Sample Viewer's different winding of the second triangle in the issue came from flat normals generated without NORMAL; the plate carries NORMAL.)
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { mutant } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const sel = (a: number[][], idx: number[]): number[] => idx.flatMap((i) => a[i]);

export const bufferOverlap: FeatureModule = registerFeature({
  id: "buffer.overlap",
  group: "Buffer_Overlap",
  summary: "Overlapping bufferViews (issue #311): two POSITION accessors over views that share vertices 1 and 2 (also nested / identical views, and overlapping TEXCOORD_0); the two triangles tile the plate.",
  axes: [
    { name: "views", values: ["partial", "nested", "identical"] },
    { name: "attrs", values: ["positions", "positions+uvs"] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: ["behaviour.buffer-views-overlap", "bufferView.byteOffset", "bufferView.byteLength", "accessor.byteOffset"],
  coverWhere: { "accessor.byteOffset": "implicit" },
  coverNotes: { "behaviour.buffer-views-overlap": "the spec does not disallow overlapping bufferViews (issue #311); an engine that merges views or assumes disjoint ranges garbles the plate" },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const c = corners();
    const uvs = cornerUvs(CHECK_BL);
    // storage order: BL, BR, TL, TR
    const pos = [c[0], c[1], c[3], c[2]].map((v) => [...v]);
    const uv = [uvs[0], uvs[1], uvs[3], uvs[2]].map((v) => [...v]);
    const A = { rows: [0, 1, 2], idx: [0, 1, 2] };
    const nested = p.views === "nested";
    const identical = p.views === "identical";
    const B = identical ? { rows: [0, 1, 2, 3], idx: [1, 3, 2] } : { rows: [1, 2, 3], idx: [0, 2, 1] };
    const ARows = nested || identical ? [0, 1, 2, 3] : A.rows;
    /** Accessor factories for the two primitives. Overlapping: ONE block of all rows, two views into it; otherwise a separate block per primitive. */
    const attrs = (data: number[][], size: number, aRows: number[], bRows: number[], overlap: boolean, extra: (rows: number[]) => Record<string, unknown>) => {
      const type = size === 3 ? "VEC3" : "VEC2";
      if (overlap) {
        const off = doc.addRaw(f32(data.flat()));
        const view = (rows: number[]) => doc.push("bufferViews", { buffer: 0, byteOffset: off + rows[0] * size * 4, byteLength: rows.length * size * 4, target: 34962 });
        return [aRows, bRows].map((rows) => {
          const v = view(rows);
          return () => ({ bufferView: v, componentType: CT.f32, count: rows.length, type, ...extra(rows) });
        });
      }
      return [aRows, bRows].map((rows) => {
        const v = doc.addView(f32(sel(data, rows)), { target: 34962 });
        return () => ({ bufferView: v, componentType: CT.f32, count: rows.length, type });
      });
    };
    const posAcc = attrs(pos, 3, ARows, B.rows, true, (rows) => bounds(rows.map((i) => pos[i])));
    const uvAcc = attrs(uv, 2, ARows, B.rows, p.attrs === "positions+uvs", () => ({}));
    const prim = (k: number, rows: number[], idx: number[]) => ({
      attributes: {
        POSITION: doc.addAccessor(posAcc[k]()),
        TEXCOORD_0: doc.addAccessor(uvAcc[k]()),
        NORMAL: normalsZ(doc, rows.length)
      },
      indices: doc.addIndices16(idx),
      material: atlasMaterial(cell, ATLAS_BL),
      mode: 4
    });
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [prim(0, ARows, A.idx), prim(1, B.rows, B.idx)] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "views-clamped-to-disjoint",
      description: "Viewer keeps buffer views disjoint: the second primitive's POSITION view starts where the first view ends (reads the data after the shared vertices)",
      effective: () => true,
      rewrite: (j) => {
        const m = j.meshes.find((x: any) => x.name === "check.plate");
        const a = j.bufferViews[j.accessors[m.primitives[0].attributes.POSITION].bufferView];
        const b = j.bufferViews[j.accessors[m.primitives[1].attributes.POSITION].bufferView];
        b.byteOffset = a.byteOffset + a.byteLength;
      }
    }),
    mutant({
      id: "second-view-starts-at-first",
      description: "Viewer resolves the second overlapping view to the start of the first (reads vertices 0..2 for both primitives)",
      effective: (p) => p.views !== "identical",
      rewrite: (j) => {
        const m = j.meshes.find((x: any) => x.name === "check.plate");
        const a = j.bufferViews[j.accessors[m.primitives[0].attributes.POSITION].bufferView];
        const b = j.bufferViews[j.accessors[m.primitives[1].attributes.POSITION].bufferView];
        b.byteOffset = a.byteOffset;
      }
    })
  ]
});
