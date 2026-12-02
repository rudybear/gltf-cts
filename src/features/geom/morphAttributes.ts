/**
 * Mesh_MorphTypes (mesh.morphAttributes): morph target deltas on TEXCOORD_0 and COLOR_0, stored as float32, snorm8 (BYTE,
 * normalized) or snorm16 (SHORT, normalized). Specification.adoc l.1926-1935: TEXCOORD_n and COLOR_n deltas may be float32,
 * snorm8, snorm16, unorm8 or unorm16; POSITION / NORMAL / TANGENT deltas are float32 only. So this is where the signed
 * integer component types 5120 (BYTE) and 5122 (SHORT) are legal in glTF 2.0 core (vertex attributes themselves never use
 * them, l.1649-1663; non-normalized signed deltas are not in the table). Default weights are all 1, no animation.
 *
 * attribute=TEXCOORD_0  Strip atlas [X | check | X | X]. The base UVs sit on the X tiles to the right and the delta moves them left onto
 *                       the check tile along u only (du = -0.3); the base is target - quantised delta, so base + delta lands exactly
 *                       on the check window for every storage type. A viewer that reads the integer deltas raw (not normalized)
 *                       overshoots the atlas, clamps to its left edge column, which is an X tile (red); one that reads the signed
 *                       bytes as unsigned moves the UVs the wrong way (du = +0.83 instead of -0.3), also onto an X tile.
 * attribute=COLOR_0     The plate shows the orange check (255,150,60) on black and COLOR_0 multiplies it. Base COLOR_0 is (1,1,1[,1])
 *                       (float32), the delta (-1,0,0[,0]) turns it into (0,1,1) = the green check. -1 is exactly -127/127 and
 *                       -32767/32767. Ignoring the morph target leaves the orange-red check; reading the signed delta as unsigned
 *                       (+0.5) leaves R at 1 (clamped), again red. Reading the delta raw is NOT visible here (it saturates to the
 *                       same 0), so `normalized` is isolated by the TEXCOORD cells only.
 * Snorm element strides are padded to 4 bytes through byteStride (vertex attributes must be 4-byte aligned).
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import {
  addCheckMarker, addXPlate, atlasMaterial, bounds, CHECK_SIZE, corners, mutant, normalsZ, SAMPLES_128, STRIP3, TINTED, FULL, cornerUvs
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const ATTRS = ["TEXCOORD_0", "COLOR_0_VEC3", "COLOR_0_VEC4"] as const;
const DELTAS = ["float", "snorm8", "snorm16"] as const;
const DU = -0.3;
const WIN_U: [number, number] = [0.25 + 0.015, 0.5 - 0.015];
const WIN_V: [number, number] = [0.02, 0.98];

/** Pack rows into a vertex view whose element stride is padded to 4 bytes. */
function pack(rows: number[][], kind: (typeof DELTAS)[number]): { bytes: Uint8Array; stride: number } {
  const cs = kind === "float" ? 4 : kind === "snorm16" ? 2 : 1;
  const stride = Math.ceil((rows[0].length * cs) / 4) * 4;
  const out = new Uint8Array(stride * rows.length);
  const dv = new DataView(out.buffer);
  rows.forEach((row, i) =>
    row.forEach((v, c) => {
      const at = i * stride + c * cs;
      if (kind === "float") dv.setFloat32(at, v, true);
      else if (kind === "snorm8") dv.setInt8(at, v);
      else dv.setInt16(at, v, true);
    })
  );
  return { bytes: out, stride };
}
const CT_OF = { float: CT.f32, snorm8: CT.i8, snorm16: CT.i16 } as const;
const MAXQ = { snorm8: 127, snorm16: 32767 } as const;
/** The delta as the stored integer (or float) and the exact value it decodes to. */
const quant = (d: number, kind: (typeof DELTAS)[number]): { raw: number; value: number } =>
  kind === "float" ? { raw: d, value: Math.fround(d) } : (() => { const q = Math.max(-MAXQ[kind], Math.round(d * MAXQ[kind])); return { raw: q, value: q / MAXQ[kind] }; })();

export const morphAttributes: FeatureModule = registerFeature({
  id: "mesh.morphAttributes",
  group: "Mesh_MorphTypes",
  summary: "Morph target deltas on TEXCOORD_0 and COLOR_0 (VEC3 / VEC4) stored as float32, snorm8 (BYTE) or snorm16 (SHORT).",
  axes: [
    { name: "attribute", values: [...ATTRS] },
    { name: "delta", values: [...DELTAS] }
  ],
  oracle: "occlude",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=TEXCOORD_0",
    "mesh.primitive.targets=COLOR_0",
    "accessor.componentType",
    "accessor.componentType=5120",
    "accessor.componentType=5122",
    "accessor.normalized",
    "behaviour.morph-weighted-sum",
    "mesh.weights",
    "accessor.type=VEC4",
    "accessor.type=VEC3",
    "accessor.type=VEC2"
  ],
  coverWhere: {
    "mesh.primitive.targets=TEXCOORD_0": { attribute: ["TEXCOORD_0"] },
    "mesh.primitive.targets=COLOR_0": { attribute: ["COLOR_0_VEC3", "COLOR_0_VEC4"] },
    "accessor.componentType=5120": { delta: ["snorm8"] },
    "accessor.componentType=5122": { delta: ["snorm16"] },
    "accessor.normalized": { attribute: ["TEXCOORD_0"], delta: ["snorm8", "snorm16"] },
    "accessor.type=VEC4": { attribute: ["COLOR_0_VEC4"] },
    "accessor.type=VEC3": { attribute: ["COLOR_0_VEC3"] },
    "accessor.type=VEC2": { attribute: ["TEXCOORD_0"] }
  },
  coverNotes: {
    "accessor.normalized": "isolated by TEXCOORD_0 cells only: a raw (un-normalized) colour delta saturates to the same colour as the correct one"
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const kind = p.delta as (typeof DELTAS)[number];
    const tex = p.attribute === "TEXCOORD_0";
    const attributes: Record<string, number> = {};
    const target: Record<string, number> = {};
    const delta = (rows: number[][], type: "VEC2" | "VEC3" | "VEC4") => {
      const k = pack(rows.map((r) => r.map((v) => quant(v, kind).raw)), kind);
      const bv = doc.addView(k.bytes, { target: 34962, ...(kind === "float" ? {} : { byteStride: k.stride }) });
      return doc.addAccessor({ bufferView: bv, componentType: CT_OF[kind], ...(kind === "float" ? {} : { normalized: true }), count: 4, type });
    };
    const q = corners();
    const b = bounds(q);
    attributes.POSITION = doc.addPositions(q.flat(), b.min, b.max);
    attributes.NORMAL = normalsZ(doc, 4);
    let image: string;
    if (tex) {
      image = STRIP3;
      addXPlate(cell, { u: [0.5, 1], v: [0, 1] }, STRIP3);
      const dq = quant(DU, kind).value;
      const tgt = [[WIN_U[0], WIN_V[1]], [WIN_U[1], WIN_V[1]], [WIN_U[1], WIN_V[0]], [WIN_U[0], WIN_V[0]]]; // BL, BR, TR, TL
      attributes.TEXCOORD_0 = doc.addTexCoords(tgt.map(([u, v]) => [Math.fround(u - dq), v]).flat());
      target.TEXCOORD_0 = delta(tgt.map(() => [DU, 0]), "VEC2");
    } else {
      image = TINTED;
      addXPlate(cell);
      attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(FULL).flat());
      const vec4 = p.attribute === "COLOR_0_VEC4";
      const n = vec4 ? 4 : 3;
      attributes.COLOR_0 = doc.addFloats(Array.from({ length: 4 }, () => new Array(n).fill(1)).flat(), vec4 ? "VEC4" : "VEC3");
      target.COLOR_0 = delta(Array.from({ length: 4 }, () => [-1, 0, 0, 0].slice(0, n)), vec4 ? "VEC4" : "VEC3");
    }
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices, material: atlasMaterial(cell, image), mode: 4, targets: [target] }],
      weights: [1]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    void CHECK_SIZE; void f32;
    addCheckMarker(cell, { samples: SAMPLES_128, oracle: tex ? "occlude" : "subtractive" });
  },
  mutants: [
    mutant({
      id: "ignores-morph-targets",
      description: "Viewer ignores morph targets (draws the base mesh)",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "signed-deltas-read-as-unsigned",
      description: "Viewer reads BYTE / SHORT morph deltas as UNSIGNED_BYTE / UNSIGNED_SHORT (the sign is lost: -0.3 becomes about +0.83)",
      effective: (p) => p.delta !== "float",
      rewrite: (j) => j.accessors.forEach((a: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        if (a.componentType === 5120) a.componentType = 5121;
        else if (a.componentType === 5122) a.componentType = 5123;
      })
    }),
    mutant({
      id: "ignores-normalized-deltas",
      description: "Viewer ignores accessor.normalized and adds the raw integer morph deltas (UVs fly off the atlas)",
      effective: (p) => p.delta !== "float" && p.attribute === "TEXCOORD_0",
      rewrite: (j) => j.accessors.forEach((a: any) => (a.componentType === 5120 || a.componentType === 5122) && delete a.normalized) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
