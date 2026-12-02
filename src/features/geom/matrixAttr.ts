/**
 * Accessor_Matrix (accessor.matrix): MAT2 and MAT3 accessors, which core attributes never use but which are valid accessor types
 * (Specification.adoc l.1236-1237). Their element layout pads every column to a 4-byte boundary for MAT2 with 1-byte components
 * and for MAT3 with 1- and 2-byte components (l.1285-1296): MAT2 BYTE = 2 columns x (2 + 2 pad) = 8 bytes, MAT3 BYTE = 3 x (3 + 1 pad)
 * = 12, MAT3 SHORT = 3 x (6 + 2 pad) = 24 bytes; every other combination is already 4-byte aligned.
 *
 * Each cell is a ✓ plate whose vertex data is read from one view that ALSO carries a custom `_MATRIX` attribute (an application-specific
 * semantic, l.1664: must start with an underscore, ignored by the viewer): the matrix element comes first in every vertex, so POSITION and
 * TEXCOORD_0 sit behind it at accessor byteOffsets of (element size) and (element size + 12). layout=separate keeps `_MATRIX` in its own
 * view after the plate's data instead (byteStride = element size: the glTF-Validator mis-sizes padded MAT elements and flags a view
 * without a stride as unaligned).
 *
 * HONEST LIMIT: no viewer-visible behaviour depends on a MAT2 / MAT3 element size (the viewer ignores `_MATRIX`; the offsets are explicit),
 * so the oracle only proves the asset still loads and shows the ✓ (a viewer that rejects the accessor or mis-parses the view fails). The
 * coverage matrix therefore marks accessor.type=MAT2/MAT3 "weak" (every asset contains it, no mutant isolates it). The mutants here
 * (ignored byteStride) prove the layout is decoded, not the matrix padding.
 */
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, mutant, normalsZ } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const COMPONENTS = ["i8", "u8", "i16", "u16", "f32"] as const;
const CTS = { i8: CT.i8, u8: CT.u8, i16: CT.i16, u16: CT.u16, f32: CT.f32 } as const;
const SIZE = { i8: 1, u8: 1, i16: 2, u16: 2, f32: 4 } as const;
const COLS = { MAT2: 2, MAT3: 3 } as const;

/** Bytes of one element (with the column padding of the spec) and its element size. */
function matrixElement(type: "MAT2" | "MAT3", comp: (typeof COMPONENTS)[number]): { bytes: Uint8Array; size: number } {
  const n = COLS[type];
  const cs = SIZE[comp];
  const col = Math.ceil((n * cs) / 4) * 4; // every column starts on a 4-byte boundary
  const out = new Uint8Array(col * n).fill(0xa5); // padding bytes are junk on purpose: a reader must skip them
  const dv = new DataView(out.buffer);
  for (let c = 0; c < n; c++)
    for (let r = 0; r < n; r++) {
      const at = c * col + r * cs;
      const v = c === r ? 1 : 0; // identity matrix
      if (comp === "f32") dv.setFloat32(at, v, true);
      else if (cs === 2) dv.setInt16(at, v, true);
      else dv.setInt8(at, v);
    }
  return { bytes: out, size: col * n };
}

export const matrixAttr: FeatureModule = registerFeature({
  id: "accessor.matrix",
  group: "Accessor_Matrix",
  summary: "MAT2 / MAT3 accessors (every component type, with the spec's column padding) as a custom _MATRIX attribute next to the plate's POSITION / TEXCOORD_0; the viewer must still load it.",
  axes: [
    { name: "matType", values: ["MAT2", "MAT3"] },
    { name: "component", values: [...COMPONENTS] },
    { name: "layout", values: ["interleaved", "separate"] }
  ],
  oracle: "occlude",
  covers: [
    "accessor.type",
    "accessor.type=MAT2",
    "accessor.type=MAT3",
    "accessor.componentType",
    "accessor.componentType=5120",
    "accessor.componentType=5122",
    "bufferView.byteStride"
  ],
  coverWhere: {
    "accessor.type=MAT2": "implicit",
    "accessor.type=MAT3": "implicit",
    "accessor.componentType=5120": "implicit",
    "accessor.componentType=5122": "implicit",
    "bufferView.byteStride": { layout: ["interleaved"] }
  },
  coverNotes: {
    "accessor.type=MAT2": "loads-and-shows-the-check only: the viewer ignores the _MATRIX attribute, so nothing renderable depends on the MAT element size",
    "accessor.type=MAT3": "loads-and-shows-the-check only: the viewer ignores the _MATRIX attribute, so nothing renderable depends on the MAT element size"
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const type = p.matType as "MAT2" | "MAT3";
    const comp = p.component as (typeof COMPONENTS)[number];
    const pts = corners();
    const pos = pts.flat();
    const uv = cornerUvs(CHECK_BL).flat();
    const m = matrixElement(type, comp);
    const attributes: Record<string, number> = {};
    const matAcc = (bufferView: number, byteOffset?: number) =>
      doc.addAccessor({ bufferView, ...(byteOffset ? { byteOffset } : {}), componentType: CTS[comp], count: 4, type });
    if (p.layout === "interleaved") {
      const stride = m.size + 20;
      const buf = new Uint8Array(stride * 4);
      const dv = new DataView(buf.buffer);
      for (let i = 0; i < 4; i++) {
        buf.set(m.bytes, i * stride);
        [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]].forEach((v, k) => dv.setFloat32(i * stride + m.size + k * 4, v, true));
        [uv[i * 2], uv[i * 2 + 1]].forEach((v, k) => dv.setFloat32(i * stride + m.size + 12 + k * 4, v, true));
      }
      const bv = doc.addView(buf, { target: 34962, byteStride: stride });
      attributes.POSITION = doc.addAccessor({ bufferView: bv, byteOffset: m.size, componentType: CT.f32, count: 4, type: "VEC3", ...bounds(pts) });
      attributes.TEXCOORD_0 = doc.addAccessor({ bufferView: bv, byteOffset: m.size + 12, componentType: CT.f32, count: 4, type: "VEC2" });
      attributes._MATRIX = matAcc(bv);
    } else {
      attributes.POSITION = doc.addPositions(pos, ...(Object.values(bounds(pts)) as [number[], number[]]));
      attributes.TEXCOORD_0 = doc.addTexCoords(uv);
      const all = new Uint8Array(m.size * 4);
      for (let i = 0; i < 4; i++) all.set(m.bytes, i * m.size);
      // the explicit byteStride (= element size) is needed: the glTF-Validator computes a padded MAT element's size without its column
      // padding and rejects the tightly packed view as unaligned (MESH_PRIMITIVE_ACCESSOR_UNALIGNED) although it is 4-byte aligned
      attributes._MATRIX = matAcc(doc.addView(all, { target: 34962, byteStride: m.size }));
    }
    attributes.NORMAL = normalsZ(doc, 4);
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-byteStride",
      description: "Viewer ignores bufferView.byteStride and reads the interleaved (matrix + position + uv) vertices as tightly packed",
      effective: (p) => p.layout === "interleaved",
      rewrite: (j) => j.bufferViews.forEach((v: any) => delete v.byteStride) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-accessor-byteOffset",
      description: "Viewer ignores accessor.byteOffset: POSITION / TEXCOORD_0 are read from the start of the interleaved element, i.e. from the matrix bytes",
      effective: (p) => p.layout === "interleaved",
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.byteOffset) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
