/**
 * Node-only: the committed compressed blobs (src/features/khr/blobs/*) are what the encoders produce today (byte-for-byte, twice),
 * and they decode to the expected geometry with the real decoders (draco3d, meshoptimizer).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeDraco, decodeMeshopt, encodeDraco, encodeMeshopt, generateFiles } from "../scripts/compressedCodec";
import { DRACO_BLOBS } from "../src/features/khr/blobs/draco";
import { MESHOPT_BLOBS } from "../src/features/khr/blobs/meshopt";
import { DRACO_QUANT, DRACO_SETS, INDICES, allMeshoptKeys, dracoCombos, dracoData, dracoKey, uvRounded, type DracoSemantic } from "../src/features/khr/compressedSources";
import { fromB64 } from "../src/builder/bytes";

const root = path.resolve(__dirname, "..");

describe("compressed blobs", () => {
  it("committed blob files are up to date (re-encoding yields identical text)", async () => {
    const files = await generateFiles();
    for (const [rel, text] of Object.entries(files)) expect(fs.readFileSync(path.join(root, rel), "utf8"), rel).toBe(text);
  }, 60_000);

  it("encoders are deterministic: encoding twice in one process gives identical bytes", async () => {
    for (const c of dracoCombos()) {
      const a = await encodeDraco(c.set, c.quant, c.ids), b = await encodeDraco(c.set, c.quant, c.ids);
      expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes)), `draco ${JSON.stringify(c)}`).toBe(true);
    }
    for (const { key, stream, version } of allMeshoptKeys()) {
      const a = await encodeMeshopt(stream, version), b = await encodeMeshopt(stream, version);
      expect(Buffer.from(a).equals(Buffer.from(b)), `meshopt ${key}`).toBe(true);
    }
  });

  it("every Draco blob decodes to the plate (4 points, 2 faces, attributes within the quantization step, same triangles)", async () => {
    for (const c of dracoCombos()) {
      const blob = DRACO_BLOBS[dracoKey(c.set, c.quant, c.ids)];
      const look = DRACO_SETS[c.set].includes("COLOR_0") ? "tinted" : "plain";
      const out = await decodeDraco(fromB64(blob.b64), blob.ids);
      expect(out.numPoints).toBe(4);
      expect(out.numFaces).toBe(2);
      // vertex order may change: compare as a set of (position -> attribute) pairs
      const pos = out.attributes.POSITION;
      const bySrc: number[] = []; // decoded vertex index of source vertex i
      const src = dracoData("POSITION", look).values;
      for (let i = 0; i < 4; i++) {
        const j = Array.from({ length: 4 }, (_, k) => k).find((k) => [0, 1, 2].every((a) => Math.abs(pos[3 * k + a] - src[3 * i + a]) < 2e-3));
        expect(j, `${JSON.stringify(c)} vertex ${i}`).toBeDefined();
        bySrc.push(j!);
      }
      for (const sem of DRACO_SETS[c.set] as DracoSemantic[]) {
        const d = dracoData(sem, look);
        const tol = DRACO_QUANT[c.quant][sem] >= 12 ? 2e-3 : sem === "NORMAL" ? 0.02 : 0.01;
        for (let i = 0; i < 4; i++) for (let a = 0; a < d.comps; a++) expect(Math.abs(out.attributes[sem][d.comps * bySrc[i] + a] - d.values[d.comps * i + a]), `${JSON.stringify(c)} ${sem}[${i}][${a}]`).toBeLessThan(tol);
      }
      // faces: the same two triangles (as vertex sets, counter-clockwise like the source)
      const tri = (f: number[]) => f.map((v) => bySrc.indexOf(v));
      const got = [0, 1].map((t) => tri(out.faces.slice(3 * t, 3 * t + 3)));
      const rot = (a: number[]) => { const m = a.indexOf(Math.min(...a)); return [a[m], a[(m + 1) % 3], a[(m + 2) % 3]]; };
      expect(got.map(rot).sort()).toEqual([INDICES.slice(0, 3), INDICES.slice(3)].map(rot).sort());
    }
  });

  it("every meshopt blob decodes to the source stream (exact without a filter, within the filter's precision otherwise)", async () => {
    for (const { key, stream } of allMeshoptKeys()) {
      const out = await decodeMeshopt(stream, fromB64(MESHOPT_BLOBS[key]));
      expect(out.length, key).toBe(stream.count * stream.stride);
      if (stream.raw) { expect(Array.from(out), key).toEqual(Array.from(stream.raw)); continue; }
      const dv = new DataView(out.buffer);
      const want = stream.filterInput!.floats;
      const n = stream.count;
      for (let i = 0; i < n; i++) {
        if (stream.filter === "EXPONENTIAL") for (let c = 0; c < stream.stride / 4; c++) expect(Math.abs(dv.getFloat32(i * stream.stride + 4 * c, true) - want[i * (stream.stride / 4) + c]), `${key} ${i}.${c}`).toBeLessThan(1e-4);
        else if (stream.filter === "QUATERNION") {
          // a rotation: q and -q are the same (the encoder may store either sign); components are snorm16
          const got = [0, 1, 2, 3].map((c) => dv.getInt16(i * 8 + 2 * c, true) / 32767);
          const dot = got.reduce((a, g, c) => a + g * want[4 * i + c], 0);
          expect(Math.abs(Math.abs(dot) - 1), `${key} ${i}`).toBeLessThan(1e-3);
        } else if (stream.filter === "OCTAHEDRAL") {
          const w = stream.stride === 4 ? 127 : 32767;
          const get = (c: number) => (stream.stride === 4 ? dv.getInt8(i * 4 + c) : dv.getInt16(i * 8 + 2 * c, true)) / w;
          for (let c = 0; c < 3; c++) expect(Math.abs(get(c) - want[4 * i + c]), `${key} ${i}.${c}`).toBeLessThan(0.02);
        } else if (stream.filter === "COLOR") {
          const w = stream.stride === 4 ? 255 : 65535;
          const get = (c: number) => (stream.stride === 4 ? dv.getUint8(i * 4 + c) : dv.getUint16(i * 8 + 2 * c, true)) / w;
          for (let c = 0; c < 4; c++) expect(Math.abs(get(c) - want[4 * i + c]), `${key} ${i}.${c}`).toBeLessThan(0.02);
        }
      }
    }
  });

  it("the UV windows used by the sources are what the check atlases need", () => {
    expect(uvRounded("plain")).toHaveLength(8);
  });
});
