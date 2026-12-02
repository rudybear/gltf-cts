import { describe, expect, it } from "vitest";
import { b64, dataUri, Doc, glb2, padTo, sha256hex, T_BIN, T_JSON } from "../src/builder";

const dec = new TextDecoder();

function sampleDoc(): Doc {
  const d = new Doc();
  const pos = d.addPositions([-1, -2, 0, 3, -2, 0, 0, 4, 0.5], [-1, -2, 0], [3, 4, 0.5]);
  d.addIndices16([0, 1, 2]);
  d.addImage("img", Uint8Array.of(1, 2, 3, 4, 5));
  d.push("meshes", { primitives: [{ attributes: { POSITION: pos }, indices: 1 }] });
  return d;
}

describe("builder", () => {
  it("padTo pads with the fill byte and leaves aligned input alone", () => {
    expect([...padTo(Uint8Array.of(1, 2, 3), 4, 0x20)]).toEqual([1, 2, 3, 0x20]);
    const a = Uint8Array.of(1, 2, 3, 4);
    expect(padTo(a, 4)).toBe(a);
  });

  it("base64 and sha256 are correct", () => {
    for (const s of ["", "f", "fo", "foo", "foob", "fooba", "foobar"])
      expect(b64(new TextEncoder().encode(s))).toBe(Buffer.from(s).toString("base64"));
    expect(dataUri(Uint8Array.of(1), "image/png")).toBe("data:image/png;base64,AQ==");
    expect(sha256hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256hex(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("every bufferView starts 4-byte aligned and the buffer length is a multiple of 4", () => {
    const d = new Doc();
    d.addView(Uint8Array.of(1));
    d.addView(Uint8Array.of(1, 2, 3, 4, 5));
    d.addView(Uint8Array.of(9, 9));
    for (const bv of d.json.bufferViews) expect(bv.byteOffset % 4).toBe(0);
    expect(d.bin().length % 4).toBe(0);
  });

  it("POSITION accessor min/max match the data", () => {
    const d = sampleDoc();
    const acc = d.json.accessors[0];
    const bv = d.json.bufferViews[acc.bufferView];
    const f = new Float32Array(d.bin().buffer.slice(bv.byteOffset, bv.byteOffset + bv.byteLength));
    const mn = [0, 1, 2].map((i) => Math.min(...[0, 1, 2].map((v) => f[v * 3 + i])));
    const mx = [0, 1, 2].map((i) => Math.max(...[0, 1, 2].map((v) => f[v * 3 + i])));
    expect(acc.min).toEqual(mn);
    expect(acc.max).toEqual(mx);
    expect(acc.count).toBe(3);
  });

  it("GLB container: header, chunk alignment, JSON padded with spaces", () => {
    const glb = sampleDoc().finish("glTF-Binary", "x").get("x.glb")!;
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.length);
    let off = 12;
    const types: number[] = [];
    while (off < glb.length) {
      const len = dv.getUint32(off, true);
      types.push(dv.getUint32(off + 4, true));
      expect(len % 4).toBe(0);
      expect(off % 4).toBe(0);
      off += 8 + len;
    }
    expect(off).toBe(glb.length);
    expect(types).toEqual([T_JSON, T_BIN]);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(dec.decode(glb.subarray(20, 20 + jsonLen)));
    expect(json.buffers[0].byteLength % 4).toBe(0);
    expect(json.buffers[0].uri).toBeUndefined();
    // image lives in a bufferView with a mimeType
    expect(json.images[0]).toMatchObject({ mimeType: "image/png" });
    expect(json.bufferViews[json.images[0].bufferView].byteOffset % 4).toBe(0);
  });

  it("glb2 pads JSON with 0x20", () => {
    const g = glb2([{ type: T_JSON, bytes: new TextEncoder().encode("{}") }]);
    expect(g.length).toBe(12 + 8 + 4);
    expect(g[g.length - 1]).toBe(0x20);
  });

  it("writes the three output formats consistently", () => {
    const d = sampleDoc();
    const gl = d.finish("glTF", "m");
    expect([...gl.keys()].sort()).toEqual(["img.png", "m.bin", "m.gltf"]);
    const j = JSON.parse(dec.decode(gl.get("m.gltf")!));
    expect(j.buffers[0]).toEqual({ byteLength: gl.get("m.bin")!.length, uri: "m.bin" });
    expect(j.images[0].uri).toBe("img.png");
    const em = d.finish("glTF-Embedded", "m");
    expect([...em.keys()]).toEqual(["m.gltf"]);
    const je = JSON.parse(dec.decode(em.get("m.gltf")!));
    expect(je.buffers[0].uri.startsWith("data:application/octet-stream;base64,")).toBe(true);
    expect(je.images[0].uri.startsWith("data:image/png;base64,")).toBe(true);
    // the source doc is not mutated by finish()
    expect(d.json.images).toBeUndefined();
  });

  it("rejects duplicate image names", () => {
    const d = new Doc();
    d.addImage("a", Uint8Array.of(1));
    expect(() => d.addImage("a", Uint8Array.of(2))).toThrow();
  });

  it("asset.generator is the fixed string and there are no timestamps", () => {
    const d = sampleDoc();
    expect(d.json.asset).toEqual({ version: "2.0", generator: "gltf-cts 0.1.0" });
  });
});
