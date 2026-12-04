/**
 * Buffer_Layout (buffer.layout): how vertex data is laid out in buffers.
 *
 * The ✓ plate's POSITION + TEXCOORD_0 come from a layout that must be decoded exactly: tight
 * (one bufferView per attribute) or interleaved (one view, byteStride), an accessor byteOffset that
 * is zero or non-zero, a bufferView byteOffset that is zero or non-zero, and one or two buffers.
 * Decoys: wherever an offset is "non-zero" the skipped bytes hold junk (9.0 floats) and every unused
 * region of buffer 0 holds other geometry, so ignoring an offset / stride / buffer index puts the
 * plate far away or garbles its UVs, and the red X shows.
 *
 * buffers=2: the vertex data lives in buffer 1 (a data-URI buffer, since GLB only allows buffer 0
 * as the BIN chunk) and the indices stay in buffer 0. The first byte of buffer 1 is the first vertex
 * view, which is the only way to get a bufferView byteOffset of exactly 0 in this suite (buffer 0
 * always starts with the backplate), so viewOffset=zero requires buffers=2.
 *
 * accessor.bufferView / accessor.count are isolated by two more mutants: the POSITION accessor read without its bufferView (all zeros: the plate collapses) and the index
 * accessor's count truncated 6 -> 3 (one triangle of the plate is missing). Every mutant lists the ids it breaks (`covers`).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import {
  addCheckMarker, addXPlate, forCheckPrims, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, mutant, normalsZ
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";

const JUNK = 9;

export const bufferLayout: FeatureModule = registerFeature({
  id: "buffer.layout",
  group: "Buffer_Layout",
  summary: "Vertex data layout: tight vs interleaved (byteStride), accessor/bufferView byteOffset, one or two buffers.",
  axes: [
    { name: "layout", values: ["tight", "interleaved"] },
    { name: "accessorOffset", values: ["zero", "nonzero"] },
    { name: "viewOffset", values: ["zero", "nonzero"] },
    { name: "buffers", values: [1, 2] }
  ],
  valid: (p) =>
    p.viewOffset === "zero" && p.buffers === 1
      ? "a bufferView byteOffset of 0 is only possible in a buffer the test fully controls (buffers=2); buffer 0 starts with the backplate"
      : true,
  // GLB may only carry buffer 0 (the BIN chunk); a second buffer is a data URI, which the validator warns about in GLB
  unsupportedFormats: (p) => (p.buffers === 2 ? ["glTF-Binary"] : []),
  oracle: "occlude",
  covers: [
    "bufferView.byteStride",
    "accessor.byteOffset",
    "bufferView.byteOffset",
    "bufferView.buffer",
    "buffer.uri",
    "behaviour.data-uri",
    "accessor.bufferView",
    "accessor.count",
    "bufferView.byteLength",
    "buffer.byteLength",
    "bufferView.target",
    "bufferView.target=34962",
    "bufferView.target=34963",
    "mesh.primitive.attributes=POSITION",
    "accessor.type=VEC3"
  ],
  coverWhere: {
    "bufferView.byteStride": { layout: ["interleaved"] },
    "accessor.byteOffset": { accessorOffset: ["nonzero"] },
    "bufferView.byteOffset": { viewOffset: ["nonzero"] },
    "bufferView.buffer": { buffers: ["2"] },
    "buffer.uri": { buffers: ["2"] },
    "behaviour.data-uri": { buffers: ["2"] },
    "bufferView.byteLength": "implicit",
    "buffer.byteLength": "implicit",
    "bufferView.target": "implicit",
    "bufferView.target=34962": "implicit",
    "bufferView.target=34963": "implicit",
    "mesh.primitive.attributes=POSITION": "implicit",
    "accessor.type=VEC3": "implicit"
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const pts = corners();
    const pos = pts.flat();
    const uv = cornerUvs(CHECK_BL).flat();
    const interleaved = p.layout === "interleaved";
    const accOff = p.accessorOffset === "nonzero";
    const viewOff = p.viewOffset === "nonzero";
    const two = p.buffers === 2;
    const junk = (n: number) => new Array<number>(n).fill(JUNK);

    // vertex bytes as separate views (relative offsets inside the vertex region)
    interface V { bytes: Uint8Array; stride?: number; accessors: { name: string; byteOffset: number }[] }
    const views: V[] = [];
    if (interleaved) {
      const lead = accOff ? 1 : 0; // one junk float before the position inside every vertex
      const data: number[] = [];
      for (let i = 0; i < 4; i++) data.push(...junk(lead), pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]);
      views.push({ bytes: f32(data), stride: (lead + 5) * 4, accessors: [{ name: "POSITION", byteOffset: lead * 4 }, { name: "TEXCOORD_0", byteOffset: (lead + 3) * 4 }] });
    } else {
      views.push({ bytes: f32([...(accOff ? junk(4) : []), ...pos]), accessors: [{ name: "POSITION", byteOffset: accOff ? 16 : 0 }] });
      views.push({ bytes: f32([...(accOff ? junk(2) : []), ...uv]), accessors: [{ name: "TEXCOORD_0", byteOffset: accOff ? 8 : 0 }] });
    }

    const attributes: Record<string, number> = {};
    const bind = (v: V, bv: number) => {
      for (const a of v.accessors) {
        const isPos = a.name === "POSITION";
        attributes[a.name] = doc.addAccessor({
          bufferView: bv,
          ...(a.byteOffset ? { byteOffset: a.byteOffset } : {}),
          componentType: CT.f32,
          count: 4,
          type: isPos ? "VEC3" : "VEC2",
          ...(isPos ? bounds(pts) : {})
        });
      }
    };
    const extra = (v: V) => ({ target: 34962, ...(v.stride ? { byteStride: v.stride } : {}) });
    if (two) {
      const parts: Uint8Array[] = [];
      let off = 0;
      const offsets: number[] = [];
      if (viewOff) {
        parts.push(f32(junk(4)));
        off = 16;
      }
      for (const v of views) {
        offsets.push(off);
        parts.push(v.bytes);
        off += v.bytes.length;
      }
      const all = new Uint8Array(off);
      let o = 0;
      for (const b of parts) (all.set(b, o), (o += b.length));
      const buf = doc.addBuffer(all);
      views.forEach((v, i) => bind(v, doc.push("bufferViews", { buffer: buf, byteOffset: offsets[i], byteLength: v.bytes.length, ...extra(v) })));
    } else {
      // buffer 0: views land at 4-byte aligned non-zero offsets after the backplate/label data
      for (const v of views) bind(v, doc.addView(v.bytes, extra(v)));
    }
    attributes.NORMAL = normalsZ(doc, 4);
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const material = atlasMaterial(cell, ATLAS_BL);
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material, mode: 4 }] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-byteStride",
      covers: ["bufferView.byteStride"],
      description: "Viewer ignores bufferView.byteStride and reads interleaved vertex data as tightly packed",
      effective: (p) => p.layout === "interleaved",
      rewrite: (j) => j.bufferViews.forEach((v: any) => delete v.byteStride) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-accessor-byteOffset",
      covers: ["accessor.byteOffset"],
      description: "Viewer ignores accessor.byteOffset (attributes inside an interleaved view, or after leading junk, are read from the view start)",
      effective: (p) => p.accessorOffset === "nonzero" || p.layout === "interleaved",
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.byteOffset) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-bufferView-byteOffset",
      covers: ["bufferView.byteOffset"],
      description: "Viewer ignores bufferView.byteOffset and reads the ✓ plate's views from the start of their buffer",
      effective: () => true,
      rewrite: (j) =>
        forCheckPrims(j, (pr) => {
          for (const a of [...Object.values(pr.attributes), pr.indices]) if (a !== undefined) delete j.bufferViews[j.accessors[a as number].bufferView].byteOffset;
        })
    }),
    mutant({
      id: "ignores-buffer-index",
      covers: ["bufferView.buffer", "buffer.uri", "behaviour.data-uri"],
      description: "Viewer reads every bufferView from buffer 0 (ignores bufferView.buffer)",
      effective: (p) => p.buffers === 2,
      rewrite: (j) => j.bufferViews.forEach((v: any) => (v.buffer = 0)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-accessor-bufferView",
      covers: ["accessor.bufferView"],
      description: "Viewer ignores accessor.bufferView on the plate's POSITION accessor and treats it as storage-less (all zeros): the plate collapses to a point and the X shows",
      effective: () => true,
      rewrite: (j) =>
        forCheckPrims(j, (pr) => {
          delete j.accessors[pr.attributes.POSITION].bufferView;
        })
    }),
    mutant({
      id: "truncates-accessor-count",
      covers: ["accessor.count"],
      description: "Viewer reads only the first half of the index accessor (count 6 -> 3): one triangle of the plate is missing and the X shows through",
      effective: () => true,
      rewrite: (j) =>
        forCheckPrims(j, (pr) => {
          j.accessors[pr.indices].count = 3;
        })
    })
  ]
});
