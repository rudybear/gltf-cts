/**
 * Self-verifying ("gate") cells of KHR_mesh_quantization NORMAL / TANGENT in normalized byte / short storage (ext.meshQuantGates, group Mesh_Quantization_Gates, staging `asset`).
 * ext.meshQuantization compares a quantized swatch with a float one under the harness light (comparePair, weak); here ONE plate reads GREEN only when the viewer decodes the quantized
 * vector to the expected shading normal, and RED otherwise. Spec: gltf/extensions/2.0/Khronos/KHR_mesh_quantization/README.md
 *   l.45-46   NORMAL / TANGENT: normalized byte / short (BYTE max(c / 127, -1), SHORT max(c / 32767, -1): l.100-103), elements padded to 4 bytes (l.49)
 * The plate is a white METAL of roughness 0.25 over a dim RED emissive bed under ONE green directional light placed on the mirror direction of the expected shading normal
 * (the gateKit PRESENT pattern, the lit.normalGate trick): the GGX peak sits on the decoded normal and falls to ~0 a few degrees away, so a wrong normal leaves the red bed.
 *   normal    NORMAL = quantized (-0.45, 0.30, 0.84) (a negative component: the sign matters), flat +Z geometry
 *   tangent   NORMAL +Z, TEXCOORD_0 standard, TANGENT quantized (-0.5, -0.866, 0, w = -1 stored as -128 / -32768: the clamp), a flat tangent-space normal map (TS_N): the shading
 *             normal is the frame (T, B = w N x T, N) applied to TS_N
 * Mutants (JSON rewrites of what a defective viewer reads): ignores-attribute (the quantized attribute is dropped: flat +Z normal / tangent generated from the UVs),
 * signed-read-as-unsigned (BYTE read as UNSIGNED_BYTE, SHORT as UNSIGNED_SHORT: negative components become large positives). A wrong DIVISOR (127 vs 128) or a missing
 * `normalized` flag is hidden by the shader's renormalization (a uniform scale): those stay out of reach, see ext.meshQuantization.
 */
import type { CellBuilder } from "../../cell/cell";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { add3, cross3, norm3, scale3, type V3 } from "../../oracle/lit";
import { RGBAImage } from "../../raster/image";
import { rotationTo } from "../lit/normalGate";
import { NEAREST_CLAMP } from "../materialCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { decodeComp, EXT, packInts, QTYPES, quantUnit, tangentW, TS_N, type QT } from "./meshQuantization";
import { addGateMarker, addLights, GREEN_LIGHT, RED_BED, unlitDecor } from "./gateKit";
import { PLATE, Y0 } from "./common";

const LIGHTS = "KHR_lights_punctual";
const TYPES: QT[] = ["i8n", "i16n"];
const N_GATE: V3 = norm3([-0.45, 0.3, 0.84]);
const T_GATE: V3 = norm3([-0.5, -0.866, 0]);
const LUX = 0.03;
const rad8 = (n: V3): number[] => n.map((x) => Math.round(((x + 1) / 2) * 255));

/** The shading normal a correct viewer derives from the quantized row. */
function expectedNormal(attr: string, name: QT): V3 {
  const t = QTYPES[name];
  if (attr === "normal") return norm3(quantUnit(N_GATE, t).map((c) => decodeComp(t, c)) as V3);
  const row = [...quantUnit(T_GATE, t), tangentW(t)].map((c) => decodeComp(t, c));
  const T = norm3([row[0], row[1], row[2]]);
  const N: V3 = [0, 0, 1];
  const B = scale3(cross3(N, T), row[3]);
  return norm3(add3(add3(scale3(T, TS_N[0]), scale3(B, TS_N[1])), scale3(N, TS_N[2])));
}
const mirror = (n: V3): V3 => norm3([2 * n[2] * n[0], 2 * n[2] * n[1], 2 * n[2] * n[2] - 1]);

function build(p: Params, cell: CellBuilder): void {
  const attr = String(p.attr);
  const name = p.type as QT;
  const t = QTYPES[name];
  const scene = cell.scene;
  const doc = scene.doc;
  const h = PLATE / 2;
  const quantized = (row: number[], type: "VEC3" | "VEC4"): number => {
    const k = packInts([row, row, row, row], t);
    return doc.addAccessor({ bufferView: doc.addView(k.bytes, { target: 34962, byteStride: k.stride }), componentType: t.ct, normalized: true, count: 4, type });
  };
  const attributes: Record<string, number> = { POSITION: doc.addPositions([-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0], [-h, -h, 0], [h, h, 0]) };
  if (attr === "normal") attributes.NORMAL = quantized(quantUnit(N_GATE, t), "VEC3");
  else {
    attributes.NORMAL = doc.addFloats(Array(4).fill([0, 0, 1]).flat(), "VEC3");
    attributes.TEXCOORD_0 = doc.addTexCoords([0, 1, 1, 1, 1, 0, 0, 0]);
    attributes.TANGENT = quantized([...quantUnit(T_GATE, t), tangentW(t)], "VEC4");
  }
  const mat: MatSpec = {
    name: "test", baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: 0.25, emissiveFactor: RED_BED,
    ...(attr === "tangent" ? { normalTex: { img: { name: "mq_gate_nmap", image: new RGBAImage(8, 8, [...rad8(TS_N), 255] as [number, number, number, number]) }, sampler: NEAREST_CLAMP } } : {})
  };
  const mesh = doc.push("meshes", { name: "test", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: materialIndex(scene, mat), mode: 4 }] });
  cell.addChild(scene.node({ name: "test", mesh, translation: [0, Y0, 0.02] }));
  addLights(cell, [{ color: GREEN_LIGHT, lux: LUX, dir: mirror(expectedNormal(attr, name)) }]);
  addGateMarker(cell);
}

const prim = (j: GltfJson): GltfJson => j.meshes.find((m: any) => m.name === "test").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
const key = (p: Params): string => (p.attr === "normal" ? "NORMAL" : "TANGENT");
const V = "KHR_mesh_quantization/behaviour.normal-tangent-normalized-types";
const mutants: Mutant[] = ([
  { id: "ignores-attribute", description: "the quantized NORMAL / TANGENT attribute is ignored (flat +Z normal / tangents generated from the UVs)", covers: [V], rewrite: (j: GltfJson, p: Params) => { delete prim(j).attributes[key(p)]; } },
  { id: "signed-read-as-unsigned", description: "a normalized BYTE / SHORT NORMAL / TANGENT is read as UNSIGNED_BYTE / UNSIGNED_SHORT: negative components turn into large positives", covers: [V], rewrite: (j: GltfJson, p: Params) => { const a = j.accessors[prim(j).attributes[key(p)]]; a.componentType += 1; } }
] as Omit<Mutant, "mutate">[]).map((m) => ({ ...m, mutate: (p: Params) => ({ ...p, broken: m.id }) }));

export const meshQuantGates: FeatureModule = registerFeature({
  id: "ext.meshQuantGates",
  group: "Mesh_Quantization_Gates",
  summary: "KHR_mesh_quantization NORMAL / TANGENT in normalized byte / short storage, self-verifying: a white metal plate over a red bed under a green light on the mirror direction of the decoded shading normal is green only when the quantized vector is decoded as specified.",
  axes: [{ name: "attr", values: ["normal", "tangent"] }, { name: "type", values: TYPES }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  minVersion: "2.0",
  extensionsUsed: [EXT, LIGHTS],
  extensionsRequired: [EXT],
  covers: [V],
  mutants,
  finalize: (_p, doc) => unlitDecor(doc),
  build
});
