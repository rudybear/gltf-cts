/**
 * KHR_mesh_quantization: the divisor of normalized integers (ext.meshQuantizationDivisor). Spec: KHR_mesh_quantization README l.100-103 (int-to-float: BYTE max(c / 127, -1),
 * SHORT max(c / 32767, -1); core Specification.adoc "normalized integers" gives the same equations). The header of ext.meshQuantization declares the divisor "not testable
 * geometrically" (127 vs 128 moves a position by less than a pixel); this module AMPLIFIES it instead (audit row G79, design pattern AMP).
 *
 * Amplifier: a TEXCOORD_0 of snorm8 / snorm16 whose largest value (c = 127 / 32767) sits at the quad's far window edge, followed by a KHR_texture_transform with a LARGE scale S
 * (about 12 for 8 bit, about 3200 for 16 bit): the decoded coordinate only spans 5 integer steps (5 / 127, 5 / 32767), which the transform stretches over one atlas tile. A viewer that
 * divides by 128 (32768) decodes c = M as M / (M + 1); after the scale that is S / (M + 1) = 0.097 short of the window edge, i.e. 20% of the tile: the frame bands and the check
 * stroke move off their sample points and the neighbouring red X tile shows. The negative end (the clamp max(c / M, -1) of -128 / -32768) is covered by ext.meshQuantization.
 * Mutant: divisor-plus-one. A viewer decoding c / (M + 1) equals a correct viewer with the transform scale reduced by M / (M + 1), which is what the rewrite writes.
 */
import type { CellBuilder } from "../../cell/cell";
import { sampleNearest } from "../../oracle/uvselect";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { classifyColour } from "../../raster/markers";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { packInts, QTYPES, type QT } from "./meshQuantization";
import { addUvQuad, atQuad, atlasName, checkAtlas, NEAREST_CLAMP, r6, TILE_SAMPLES, tileWindow, type GltfJson, type V2 } from "./uvCommon";

export const EXT = "KHR_mesh_quantization";
export const EXT_TT = "KHR_texture_transform";
const TILE = 3;
const STEPS = 5;
const MAXC: Record<string, number> = { i8n: 127, i16n: 32767 };

interface Design { t: QT; M: number; S: number; offset: V2; rows: number[][] }
export function designOf(p: Params): Design {
  const t = String(p.type) as QT;
  const M = MAXC[t];
  const w = tileWindow(TILE);
  const S = ((w.u[1] - w.u[0]) * M) / STEPS;
  const lo = M - STEPS, hi = M;
  // integer corner values (u, v) in the order BL, BR, TR, TL: u from the window's left (c = lo) to its right (c = hi), v from the window's top (lo) to its bottom (hi)
  const rows = [[lo, hi], [hi, hi], [hi, lo], [lo, lo]];
  return { t, M, S, offset: [r6(w.u[0] - (S * lo) / M), r6(w.v[0] - (S * lo) / M)], rows };
}

/** Colours of the five sample points for a viewer whose divisor is M + `plus` and whose transform scale is the asset's. */
export function colours(p: Params, plus: 0 | 1): Colour[] {
  const d = designOf(p);
  const S = r6(d.S);
  const uv = d.rows.map(([cu, cv]) => [S * (cu / (d.M + plus)) + d.offset[0], S * (cv / (d.M + plus)) + d.offset[1]] as V2);
  const img = checkAtlas(TILE);
  return TILE_SAMPLES.map((s) => {
    const q = atQuad(uv, s.s, s.t);
    return classifyColour(sampleNearest(img, q[0], q[1], "CLAMP_TO_EDGE", "CLAMP_TO_EDGE")) as Colour;
  });
}

const mutants: Mutant[] = [
  {
    id: "divisor-plus-one",
    description: "Viewer normalizes with 128 / 32768 instead of 127 / 32767: the decoded TEXCOORD falls short of the window edge and the large texture transform scale amplifies it into the neighbouring tile",
    covers: ["KHR_mesh_quantization/behaviour.normalized-int-decoding"],
    mutate: (p) => ({ ...p, viewer: "divisor-plus-one" }),
    rewrite: (j: GltfJson, p: Params) => {
      const d = designOf(p);
      const tt = j.materials.find((m: GltfJson) => m.name === "qd").pbrMetallicRoughness.baseColorTexture.extensions[EXT_TT];
      tt.scale = tt.scale.map((s: number) => r6((s * d.M) / (d.M + 1)));
    }
  }
];

export const meshQuantizationDivisor: FeatureModule = registerFeature({
  id: "ext.meshQuantizationDivisor",
  group: "KHR_mesh_quantization_divisor",
  summary: "KHR_mesh_quantization: snorm8 / snorm16 TEXCOORD_0 normalized by 127 / 32767 (not 128 / 32768), amplified by a large KHR_texture_transform scale so that a wrong divisor lands on a red X tile.",
  axes: [{ name: "type", values: ["i8n", "i16n"] }],
  oracle: "uvSelect",
  extensionsUsed: [EXT, EXT_TT],
  extensionsRequired: [EXT],
  covers: ["KHR_mesh_quantization/behaviour.normalized-int-decoding", "KHR_mesh_quantization/behaviour.texcoord-integer-types"],
  coverWhere: { "KHR_mesh_quantization/behaviour.normalized-int-decoding": { type: ["i8n", "i16n"] }, "KHR_mesh_quantization/behaviour.texcoord-integer-types": { type: ["i8n", "i16n"] } },
  coverNotes: { "KHR_mesh_quantization/behaviour.normalized-int-decoding": "the positive end (c = 127 / 32767) through an amplified texture transform; the NORMAL / TANGENT divisor stays hidden by the shader's renormalization" },
  mutants,
  build(p: Params, cell: CellBuilder) {
    const d = designOf(p);
    const scene = cell.scene;
    const doc = scene.doc;
    const t = QTYPES[d.t];
    const img = scene.image(atlasName("qd", TILE), checkAtlas(TILE));
    const tex = scene.texture(img, scene.sampler(NEAREST_CLAMP));
    const material = doc.push("materials", {
      name: "qd",
      pbrMetallicRoughness: {
        baseColorTexture: { index: tex, extensions: { [EXT_TT]: { offset: d.offset, scale: [r6(d.S), r6(d.S)] } } },
        metallicFactor: 0, roughnessFactor: 1
      }
    });
    const node = addUvQuad(cell, { name: "marker.qd", center: [0, 0], size: [0.84, 0.84], layer: 2, material });
    const prim = doc.json.meshes[doc.json.nodes[node].mesh].primitives[0];
    const k = packInts(d.rows, t);
    prim.attributes.TEXCOORD_0 = doc.addAccessor({ bufferView: doc.addView(k.bytes, { target: 34962, byteStride: k.stride }), componentType: t.ct, normalized: true, count: 4, type: "VEC2" });
    cell.addMarker({ id: "qd", oracle: "uvSelect", box: cell.boxOf([0, 0], [0.84, 0.84], 2), expected: "green", samplePoints: TILE_SAMPLES });
  },
  simulate(markers: MarkerMeta[], v: Params): Colour[][] {
    const colour = colours(v, v.viewer === "divisor-plus-one" ? 1 : 0);
    return markers.map(() => colour);
  }
});
