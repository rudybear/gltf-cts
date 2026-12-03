/**
 * Buffer_Stride (buffer.stride, audit G10): `byteStride` may exceed the element size (up to 252) and a view only needs `stride * (count - 1) + elementSize` bytes
 * (Specification.adoc l.1126-1132: byteStride 4..252, multiple of 4; l.1338, l.1357: an accessor must fit in its view with the last element NOT padded to a
 * full stride). The check plate's POSITION and TEXCOORD_0 live in buffer 1 (a data-URI buffer), the gaps between elements hold junk (9.0 floats):
 *   stride    24 (a few junk bytes per vertex) or 252 (the maximum: 240 junk bytes after each POSITION)
 *   layout    interleaved (one view, POSITION at 0 and TEXCOORD_0 at 12, shared stride) or separate (two views, each with its own stride gaps)
 *   viewLength  padded (count * stride bytes) or minimal (stride * (count - 1) + the last attribute's end: the buffer ends exactly with the last element,
 *               so a viewer that reads count * stride bytes runs past the buffer)
 * A viewer that ignores the stride reads junk (the plate lands off the red X). Existing Buffer_Layout covers tight and gap-free interleaved views.
 * Only glTF / glTF-Embedded are emitted (buffer 1 is a data URI).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";
import { mutant } from "./common";

const JUNK = 9;
export const bufferStride: FeatureModule = registerFeature({
  id: "buffer.stride",
  group: "Buffer_Stride",
  summary: "byteStride larger than the element size (24, the maximum 252) with junk in the gaps, interleaved or per-attribute, with a padded or a minimal view length (the last element is not padded to a full stride).",
  axes: [
    { name: "stride", values: [24, 252] },
    { name: "layout", values: ["interleaved", "separate"] },
    { name: "viewLength", values: ["padded", "minimal"] }
  ],
  unsupportedFormats: () => ["glTF-Binary"],
  oracle: "occlude",
  sheet: false,
  covers: ["bufferView.byteStride", "bufferView.byteLength", "behaviour.stride-gaps-and-minimal-view"],
  coverWhere: { "bufferView.byteLength": { viewLength: ["minimal"] } },
  coverNotes: { "behaviour.stride-gaps-and-minimal-view": "a minimal view ends with the last element (l.1338, l.1357); the buffer ends there too, so a viewer that reads count * stride bytes fails" },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const S = p.stride as number;
    const minimal = p.viewLength === "minimal";
    const pts = corners();
    const uv = cornerUvs(CHECK_BL);
    const junk = (n: number) => new Array<number>(n).fill(JUNK);
    const parts: number[][] = [];
    // one element row = `stride` bytes = stride / 4 floats
    const row = (lead: number[]) => [...lead, ...junk(S / 4 - lead.length)];
    let views: { off: number; len: number; stride: number }[];
    let accessors: { view: number; byteOffset: number; type: string; count: 4; extra?: object }[];
    if (p.layout === "interleaved") {
      const data = pts.flatMap((c, i) => row([...c, ...uv[i]]));
      parts.push(data);
      const len = minimal ? S * 3 + 20 : S * 4;
      views = [{ off: 0, len, stride: S }];
      accessors = [{ view: 0, byteOffset: 0, type: "VEC3", count: 4, extra: bounds(pts) }, { view: 0, byteOffset: 12, type: "VEC2", count: 4 }];
    } else {
      const posData = pts.flatMap((c) => row(c));
      const uvData = uv.flatMap((t) => row(t));
      parts.push(posData, uvData);
      const posLen = minimal ? S * 3 + 12 : S * 4;
      const uvLen = minimal ? S * 3 + 8 : S * 4;
      views = [{ off: 0, len: posLen, stride: S }, { off: S * 4, len: uvLen, stride: S }]; // the second block starts after the first (padded) block
      accessors = [{ view: 0, byteOffset: 0, type: "VEC3", count: 4, extra: bounds(pts) }, { view: 1, byteOffset: 0, type: "VEC2", count: 4 }];
    }
    let bytes = f32(parts.flat());
    // minimal: the buffer ends with the last element (no trailing stride padding)
    const end = Math.max(...views.map((v) => v.off + v.len));
    bytes = bytes.slice(0, end);
    const buffer = doc.addBuffer(bytes);
    const viewIdx = views.map((v) => doc.push("bufferViews", { buffer, byteOffset: v.off, byteLength: v.len, byteStride: v.stride, target: 34962 }));
    const attributes: Record<string, number> = {
      POSITION: doc.addAccessor({ bufferView: viewIdx[accessors[0].view], byteOffset: accessors[0].byteOffset || undefined, componentType: CT.f32, count: 4, type: "VEC3", ...accessors[0].extra }),
      TEXCOORD_0: doc.addAccessor({ bufferView: viewIdx[accessors[1].view], ...(accessors[1].byteOffset ? { byteOffset: accessors[1].byteOffset } : {}), componentType: CT.f32, count: 4, type: "VEC2" }),
      NORMAL: normalsZ(doc, 4)
    };
    if (attributes.POSITION === undefined) throw new Error("unreachable");
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-byteStride",
      description: "Viewer ignores bufferView.byteStride and reads the vertex data tightly packed (it reads the junk in the gaps)",
      effective: () => true,
      rewrite: (j) => j.bufferViews.forEach((v: any) => delete v.byteStride) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
