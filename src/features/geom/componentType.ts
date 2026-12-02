/**
 * Accessor_ComponentType (accessor.componentType): index and attribute component types.
 *
 * indices        none / UNSIGNED_BYTE / UNSIGNED_SHORT / UNSIGNED_INT: the ✓ plate only covers the X
 *                when its triangles are decoded (non-indexed = six unrolled vertices).
 * texcoord       float / normalized UNSIGNED_BYTE / normalized UNSIGNED_SHORT feeding a 256 px 5x5 atlas
 *                whose only check tile is (0,0). The UV window is [0, 0.2]; 0.2 = 51/255 = 13107/65535 is
 *                exact in both normalised encodings. A viewer that ignores `normalized` samples far outside
 *                the window (clamp-to-edge) and shows the red X tiles.
 * color          COLOR_0 VEC3/VEC4 x float/unorm8/unorm16 (subtractive): the plate's texture is the check
 *                drawn in orange-red (255,150,60) on black; COLOR_0 = (0,1,1[,1]) multiplies the red channel
 *                away, leaving the green (0,150,60) check. Ignoring COLOR_0 (or decoding it wrongly) leaves
 *                the red-classified orange.
 * Unsigned byte/short attribute elements are padded to 4-byte alignment through byteStride, as the spec requires.
 *
 * One factor at a time: only indices=UNSIGNED_SHORT varies texcoord and colour; they never vary together
 * (the colour cases use a different texture than the atlas cases).
 */
import { f32, u16, u32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import {
  addCheckMarker, addXPlate, forCheckPrims, atlasMaterial, ATLAS_TL, bounds, CHECK_GRID5, corners, cornerUvs, FULL, GRID5, mutant,
  normalsZ, SAMPLES_128, SAMPLES_GRID5, TINTED
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const INDICES = ["none", "u8", "u16", "u32"];
const TEXCOORDS = ["float", "unorm8", "unorm16"];
const COLORS = ["none", "vec3_float", "vec3_unorm8", "vec3_unorm16", "vec4_float", "vec4_unorm8", "vec4_unorm16"];

const colorKind = (c: string) => c.split("_") as [string, string]; // [vec3|vec4, float|unorm8|unorm16]

/** Pack rows of values into a tightly or padded vertex view. `bytes` per component; stride padded to 4. */
function pack(rows: number[][], comp: "f32" | "u8" | "u16"): { bytes: Uint8Array; stride: number } {
  const cs = comp === "f32" ? 4 : comp === "u16" ? 2 : 1;
  const raw = rows[0].length * cs;
  const stride = Math.ceil(raw / 4) * 4;
  const out = new Uint8Array(stride * rows.length);
  rows.forEach((row, i) => {
    const b = comp === "f32" ? f32(row) : comp === "u16" ? new Uint8Array(u16(row).buffer.slice(0)) : u8(row);
    out.set(b, i * stride);
  });
  return { bytes: out, stride };
}

export const componentType: FeatureModule = registerFeature({
  id: "accessor.componentType",
  group: "Accessor_ComponentType",
  summary: "Index (none/u8/u16/u32), TEXCOORD_0 (float/unorm8/unorm16) and COLOR_0 (VEC3/VEC4 x float/unorm8/unorm16) component types.",
  axes: [
    { name: "indices", values: INDICES },
    { name: "texcoord", values: TEXCOORDS },
    { name: "color", values: COLORS }
  ],
  valid: (p) => {
    if (p.color !== "none" && p.texcoord !== "float") return "colour cases use their own float-UV texture; one factor varies at a time";
    if (p.indices !== "u16" && (p.texcoord !== "float" || p.color !== "none")) return "texcoord / colour axes vary only with UNSIGNED_SHORT indices (one factor at a time)";
    return true;
  },
  oracle: "occlude",
  covers: [
    "accessor.componentType",
    "accessor.componentType=5121",
    "accessor.componentType=5123",
    "accessor.componentType=5125",
    "accessor.componentType=5126",
    "accessor.normalized",
    "behaviour.normalized-integer-decoding",
    "accessor.type",
    "accessor.type=SCALAR",
    "accessor.type=VEC2",
    "accessor.type=VEC3",
    "accessor.type=VEC4",
    "mesh.primitive.indices",
    "behaviour.non-indexed-primitives",
    "mesh.primitive.attributes=TEXCOORD_0",
    "mesh.primitive.attributes=COLOR_0"
  ],
  coverWhere: {
    "accessor.componentType=5121": [{ indices: ["u8"] }, { texcoord: ["unorm8"] }, { color: ["vec3_unorm8", "vec4_unorm8"] }],
    "accessor.componentType=5123": { indices: ["u16"] },
    "accessor.componentType=5125": { indices: ["u32"] },
    "accessor.componentType=5126": [{ texcoord: ["float"] }, { color: ["vec3_float", "vec4_float"] }],
    "accessor.normalized": [{ texcoord: ["unorm8", "unorm16"] }, { color: ["vec3_unorm8", "vec3_unorm16", "vec4_unorm8", "vec4_unorm16"] }],
    "behaviour.normalized-integer-decoding": [{ texcoord: ["unorm8", "unorm16"] }, { color: ["vec3_unorm8", "vec3_unorm16", "vec4_unorm8", "vec4_unorm16"] }],
    "accessor.type=SCALAR": { indices: ["u8", "u16", "u32"] },
    "accessor.type=VEC2": { texcoord: ["float", "unorm8", "unorm16"] },
    "accessor.type=VEC3": { color: ["vec3_float", "vec3_unorm8", "vec3_unorm16"] },
    "accessor.type=VEC4": { color: ["vec4_float", "vec4_unorm8", "vec4_unorm16"] },
    "mesh.primitive.indices": { indices: ["u8", "u16", "u32"] },
    "behaviour.non-indexed-primitives": { indices: ["none"] },
    "mesh.primitive.attributes=COLOR_0": { color: ["vec3_float", "vec3_unorm8", "vec3_unorm16", "vec4_float", "vec4_unorm8", "vec4_unorm16"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const colored = p.color !== "none";
    const quad = corners();
    const win = colored ? FULL : CHECK_GRID5;
    const uvQ = cornerUvs(win);
    const tri = [0, 1, 2, 0, 2, 3];
    const indexed = p.indices !== "none";
    const order = indexed ? [0, 1, 2, 3] : tri;
    const attributes: Record<string, number> = {};
    const nv = order.length;

    const pts = order.map((i) => quad[i]);
    attributes.POSITION = doc.addPositions(pts.flat(), ...Object.values(bounds(pts)) as [number[], number[]]);
    attributes.NORMAL = normalsZ(doc, nv);

    // TEXCOORD_0
    const uvs = order.map((i) => uvQ[i]);
    const unorm = (v: number, max: number) => Math.round(v * max);
    if (p.texcoord === "float" || colored) {
      attributes.TEXCOORD_0 = doc.addTexCoords(uvs.flat());
    } else {
      const max = p.texcoord === "unorm8" ? 255 : 65535;
      const k = pack(uvs.map((r) => r.map((v) => unorm(v, max))), p.texcoord === "unorm8" ? "u8" : "u16");
      const bv = doc.addView(k.bytes, { target: 34962, byteStride: k.stride });
      attributes.TEXCOORD_0 = doc.addAccessor({
        bufferView: bv, componentType: p.texcoord === "unorm8" ? CT.u8 : CT.u16, normalized: true, count: nv, type: "VEC2"
      });
    }

    // COLOR_0
    let color: number | undefined;
    if (colored) {
      const [vec, comp] = colorKind(p.color as string);
      const n = vec === "vec3" ? 3 : 4;
      const max = comp === "unorm8" ? 255 : 65535;
      const row = [0, 1, 1, 1].slice(0, n);
      const rows = order.map(() => (comp === "float" ? row : row.map((v) => unorm(v, max))));
      const k = pack(rows, comp === "float" ? "f32" : comp === "unorm8" ? "u8" : "u16");
      // tightly packed floats need no stride; padded integer elements do
      const needsStride = comp !== "float" || false;
      const bv = doc.addView(k.bytes, { target: 34962, ...(needsStride ? { byteStride: k.stride } : {}) });
      color = doc.addAccessor({
        bufferView: bv,
        componentType: comp === "float" ? CT.f32 : comp === "unorm8" ? CT.u8 : CT.u16,
        ...(comp === "float" ? {} : { normalized: true }),
        count: nv,
        type: vec === "vec3" ? "VEC3" : "VEC4"
      });
      attributes.COLOR_0 = color;
    }

    const prim: Record<string, unknown> = { attributes, mode: 4 };
    if (indexed) {
      const idx = tri;
      const bytes = p.indices === "u8" ? u8(idx) : p.indices === "u16" ? u16(idx) : u32(idx);
      const bv = doc.addView(bytes, { target: 34963 });
      prim.indices = doc.addAccessor({
        bufferView: bv, componentType: p.indices === "u8" ? CT.u8 : p.indices === "u16" ? CT.u16 : CT.u32, count: idx.length, type: "SCALAR"
      });
    }
    prim.material = atlasMaterial(cell, colored ? TINTED : GRID5);
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [prim] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell, { samples: colored ? SAMPLES_128 : SAMPLES_GRID5, oracle: colored ? "subtractive" : "occlude" });
  },
  mutants: [
    mutant({
      id: "ignores-normalized",
      description: "Viewer ignores accessor.normalized and reads UNSIGNED_BYTE/UNSIGNED_SHORT attributes as raw integers",
      effective: (p) => p.texcoord !== "float" || (p.color as string).endsWith("unorm8") || (p.color as string).endsWith("unorm16"),
      rewrite: (j) => j.accessors.forEach((a: any) => delete a.normalized) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-COLOR_0",
      description: "Viewer ignores the COLOR_0 vertex colour attribute",
      effective: (p) => p.color !== "none",
      rewrite: (j) => forCheckPrims(j, (pr) => delete pr.attributes.COLOR_0)
    }),
    mutant({
      id: "ignores-indices",
      description: "Viewer ignores `indices` and draws the vertex array in order",
      effective: (p) => p.indices !== "none",
      rewrite: (j) => forCheckPrims(j, (pr) => delete pr.indices)
    }),
    mutant({
      id: "indices-read-as-u16",
      description: "Viewer reads UNSIGNED_BYTE and UNSIGNED_INT indices as UNSIGNED_SHORT",
      effective: (p) => p.indices === "u8" || p.indices === "u32",
      rewrite: (j, p) => {
        void (p as Params);
        forCheckPrims(j, (pr) => pr.indices !== undefined && (j.accessors[pr.indices].componentType = 5123));
      }
    })
  ]
});
