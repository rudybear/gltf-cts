import { describe, expect, it } from "vitest";
import { b64, f32, generateOne, generateSuite, QueryError, u16, u8 } from "../src";
import { b64decode, evaluate, readAccessor, visibleAt } from "../src/oracle/sceneEval";
import { det3, invert, mul, rotation, scaling, transformPoint, translation } from "../src/oracle/mat4";

const uri = (bytes: Uint8Array) => `data:application/octet-stream;base64,${b64(bytes)}`;

describe("sceneEval: accessor decoding", () => {
  it("base64 round trip", () => {
    const bytes = Uint8Array.from({ length: 37 }, (_, i) => (i * 29 + 3) & 255);
    expect([...b64decode(b64(bytes))]).toEqual([...bytes]);
  });

  it("honours bufferView offset, accessor offset, byteStride and normalisation", () => {
    // two interleaved elements, stride 4 bytes: u8 VEC2 normalised + 2 padding bytes
    const data = Uint8Array.from([9, 9, 0, 255, 0, 0, 51, 102, 0, 0]);
    const json = {
      buffers: [{ byteLength: data.length, uri: uri(data) }],
      bufferViews: [{ buffer: 0, byteOffset: 2, byteLength: 8, byteStride: 4 }],
      accessors: [{ bufferView: 0, componentType: 5121, normalized: true, count: 2, type: "VEC2" }, { bufferView: 0, byteOffset: 0, componentType: 5121, count: 2, type: "VEC2" }]
    };
    const got = readAccessor(json, [data], 0);
    expect(got[0]).toEqual([0, 1]);
    expect(got[1][0]).toBeCloseTo(0.2);
    expect(got[1][1]).toBeCloseTo(0.4);
    expect(readAccessor(json, [data], 1)[1]).toEqual([51, 102]);
  });

  it("applies sparse substitution on a base and on an absent base (zeros)", () => {
    const base = f32([1, 1, 2, 2, 3, 3]);
    const idx = u8([2]);
    const val = f32([7, 8]);
    const all = new Uint8Array(base.length + 4 + val.length);
    all.set(base, 0);
    all.set(idx, 24);
    all.set(val, 28);
    const json = {
      buffers: [{ byteLength: all.length, uri: uri(all) }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 24 }, { buffer: 0, byteOffset: 24, byteLength: 1 }, { buffer: 0, byteOffset: 28, byteLength: 8 }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC2", sparse: { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } } },
        { componentType: 5126, count: 3, type: "VEC2", sparse: { count: 1, indices: { bufferView: 1, componentType: 5121 }, values: { bufferView: 2 } } }
      ]
    };
    expect(readAccessor(json, [all], 0)).toEqual([[1, 1], [2, 2], [7, 8]]);
    expect(readAccessor(json, [all], 1)).toEqual([[0, 0], [0, 0], [7, 8]]);
  });
});

describe("sceneEval: topology, winding and visibility", () => {
  const quadJson = (mode: number, positions: number[], indices?: number[]) => {
    const pos = f32(positions);
    const idx = indices ? u16(indices) : new Uint8Array(0);
    const bytes = new Uint8Array(pos.length + idx.length);
    bytes.set(pos, 0);
    bytes.set(idx, pos.length);
    return {
      buffers: [{ byteLength: bytes.length, uri: uri(bytes) }],
      bufferViews: [{ buffer: 0, byteLength: pos.length }, { buffer: 0, byteOffset: pos.length, byteLength: idx.length || 1 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: "VEC3" }, ...(indices ? [{ bufferView: 1, componentType: 5123, count: indices.length, type: "SCALAR" }] : [])],
      meshes: [{ name: "m", primitives: [{ attributes: { POSITION: 0 }, mode, ...(indices ? { indices: 1 } : {}) }] }],
      nodes: [{ name: "n", mesh: 0 }],
      scenes: [{ nodes: [0] }]
    };
  };

  it("expands strip and fan into counter-clockwise triangles", () => {
    // strip: columns (top, bottom) x 3 -> 4 triangles, all CCW, covering [-1,1] x [-1,1]
    const strip = quadJson(5, [-1, 1, 0, -1, -1, 0, 0, 1, 0, 0, -1, 0, 1, 1, 0, 1, -1, 0]);
    const t = evaluate(strip).tris;
    expect(t).toHaveLength(4);
    expect(t.every((x) => x.front)).toBe(true);
    for (const [x, y] of [[-0.9, 0.9], [0.9, -0.9], [0.1, 0.1]]) expect(visibleAt(t, x, y)).toBeDefined();
    const fan = quadJson(6, [0, 0, 0, -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, -1, -1, 0]);
    expect(evaluate(fan).tris).toHaveLength(4);
    expect(evaluate(fan).tris.every((x) => x.front)).toBe(true);
    expect(visibleAt(evaluate(fan).tris, 0.9, 0.3)).toBeDefined();
    // the same data read as a list leaves a hole
    const asList = quadJson(4, [0, 0, 0, -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, -1, -1, 0]);
    expect(visibleAt(evaluate(asList).tris, 0.9, 0.3)).toBeUndefined();
  });

  it("negative determinant reverses the front-face rule", () => {
    const j: any = quadJson(4, [-1, -1, 0, 1, -1, 0, 1, 1, 0], [0, 1, 2]);
    expect(evaluate(j).tris[0].front).toBe(true);
    j.nodes[0].scale = [-1, 1, 1];
    expect(evaluate(j).tris[0].front).toBe(true); // mirrored: screen-CW but det<0, so still front
    expect(evaluate(j, { ignoreDeterminant: true }).tris[0].front).toBe(false);
    j.nodes[0].scale = [1, 1, -1];
    expect(evaluate(j).tris[0].front).toBe(false); // faces away
  });

  it("mat4 helpers", () => {
    const m = mul(translation([1, 2, 3]), mul(rotation([0, 0, Math.SQRT1_2, Math.SQRT1_2]), scaling([2, 3, 4])));
    const p = transformPoint(m, [1, 0, 0]);
    expect(p[0]).toBeCloseTo(1);
    expect(p[1]).toBeCloseTo(4);
    expect(p[2]).toBeCloseTo(3);
    expect(transformPoint(invert(m), p)[0]).toBeCloseTo(1);
    expect(det3(scaling([-1, 1, 1]))).toBe(-1);
  });
});

describe("module flags: sheet:false and unsupportedFormats", () => {
  it("scene.default emits cells only", () => {
    const { files, tests } = generateSuite({ features: ["scene.default"], formats: ["glTF-Embedded"] });
    expect(tests.every((t) => t.layout === "cell")).toBe(true);
    expect([...files.keys()].some((k) => k.includes("Scene_Sheet"))).toBe(false);
    expect(tests).toHaveLength(4);
  });

  it("buffer.layout skips GLB where a second buffer is needed", () => {
    const { files, tests } = generateSuite({ features: ["buffer.layout"] });
    const two = tests.filter((t) => t.layout === "cell" && t.params.buffers === 2);
    expect(two.length).toBeGreaterThan(0);
    for (const t of two) {
      expect(t.files["glTF-Binary"]).toBeUndefined();
      expect(files.has(t.files["glTF-Embedded"]!)).toBe(true);
    }
    const one = tests.find((t) => t.layout === "cell" && t.params.buffers === 1)!;
    expect(files.has(one.files["glTF-Binary"]!)).toBe(true);
    expect(() => generateOne("buffer.layout", { layout: "tight", accessorOffset: "zero", viewOffset: "zero", buffers: 2 })).toThrow(QueryError);
  });
});
