/** ext.meshQuantizationDivisor: snorm TEXCOORD_0 + a large KHR_texture_transform scale amplify a 127 / 128 divisor error into a different atlas tile. */
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { fromDataUri } from "../src/builder/bytes";
import { sampleNearest } from "../src/oracle/uvselect";
import { classifyColour } from "../src/raster/markers";
import { colours } from "../src/features/khr/meshQuantizationDivisor";
import { atQuad, checkAtlas, TILE_SAMPLES, type V2 } from "../src/features/khr/uvCommon";

const f = getFeature("ext.meshQuantizationDivisor")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const build = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  return JSON.parse(dec.decode(buildCellAsset(plan).doc.finish("glTF-Embedded", "t").get("t.gltf")!));
};
/** An independent reader: decode the integers per spec (c / 127 or c / 32767), apply the texture transform, sample the atlas. */
function read(json: any): string[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const prim = json.meshes.find((m: any) => m.name === "marker.qd").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const acc = json.accessors[prim.attributes.TEXCOORD_0];
  const bv = json.bufferViews[acc.bufferView];
  const bytes = fromDataUri(json.buffers[0].uri);
  const dv = new DataView(bytes.buffer, bytes.byteOffset + (bv.byteOffset ?? 0), bv.byteLength);
  const size = acc.componentType === 5120 ? 1 : 2;
  const M = size === 1 ? 127 : 32767;
  const uv: V2[] = Array.from({ length: 4 }, (_, i) => [0, 1].map((k) => {
    const o = i * bv.byteStride + k * size;
    return Math.max((size === 1 ? dv.getInt8(o) : dv.getInt16(o, true)) / M, -1);
  }) as V2);
  const mat = json.materials.find((m: any) => m.name === "qd"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const tt = mat.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform;
  const out = uv.map(([u, v]) => [tt.scale[0] * u + tt.offset[0], tt.scale[1] * v + tt.offset[1]] as V2);
  const img = checkAtlas(3);
  return TILE_SAMPLES.map((s) => { const q = atQuad(out, s.s, s.t); return classifyColour(sampleNearest(img, q[0], q[1], "CLAMP_TO_EDGE", "CLAMP_TO_EDGE")); });
}

describe("ext.meshQuantizationDivisor", () => {
  it("two types; the extension is required, the asset is read green; the simulator agrees", () => {
    expect(valid).toHaveLength(2);
    for (const p of valid) {
      const j = build(p);
      expect(j.extensionsRequired).toContain("KHR_mesh_quantization");
      expect(read(j), JSON.stringify(p)).toEqual(["green", "green", "green", "green", "green"]);
      expect(colours(p, 0)).toEqual(["green", "green", "green", "green", "green"]);
    }
  });
  it("the divisor-plus-one mutant (rewritten asset read per spec == simulator) is red", () => {
    const m = f.mutants![0];
    for (const p of valid) {
      const j = build(p);
      m.rewrite!(j, p);
      const got = read(j);
      expect(got, JSON.stringify(p)).toEqual(colours(p, 1));
      expect(got.filter((c) => c === "red").length, JSON.stringify(p)).toBeGreaterThan(0);
      expect(got.filter((c) => c === "green").length / 5, JSON.stringify(p)).toBeLessThan(0.5);
    }
  });
});
