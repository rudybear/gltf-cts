import { describe, expect, it } from "vitest";
import { generateMatrix, generateOne, matrixPicker, matrixSheets, matrixValid } from "../src";

const parse = (bytes: Uint8Array) => {
  // glTF-Binary: 12-byte header, then the JSON chunk
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
};

describe("matrix picker (on-demand generation of matrix cells)", () => {
  const picker = matrixPicker();
  const fam = (id: string) => picker.find((f) => f.id === id)!;

  it("lists every matrix family with its probes and writers", () => {
    expect(picker.length).toBe(15);
    for (const f of picker) {
      expect(f.probes.length, f.id).toBeGreaterThan(0);
      expect(f.writers.length, f.id).toBeGreaterThan(0);
    }
    expect(fam("matrix.cameras").writers.map((w) => w.id)).not.toContain("ia.variable"); // solo probes: only the writers that can drive them
  });

  it("validity is the writers' own rule: the picker offers exactly the combinations a sheet can be built for", () => {
    for (const f of picker)
      for (const w of f.writers)
        for (const trigger of w.triggers) for (const value of w.values) {
          const ok = f.probes.filter((p) => matrixValid(f.id, p.id, w.id, { trigger: trigger as never, value: value as never }) === true).map((p) => p.id);
          if (!ok.length) continue;
          expect(matrixSheets(f.id, { probes: ok, writer: w.id, trigger, value }), `${f.id} ${w.id} ${trigger} ${value}`).toBeGreaterThanOrEqual(1);
        }
    // a rejected combination carries the writer's reason
    expect(matrixValid("matrix.material.clearcoat", fam("matrix.material.clearcoat").probes[0].id, "anim.step", { trigger: "onStart", value: "typical" })).toMatch(/trigger/);
    expect(() => generateMatrix("matrix.material.clearcoat", { probes: ["nope"], writer: "anim.step", trigger: "none", value: "typical" })).toThrow(/unknown probe/);
  });

  it("generates one probe x writer x trigger x value cell as a loadable GLB", () => {
    const f = fam("matrix.material.clearcoat");
    const sel = { probes: [f.probes[0].id], writer: "anim.cubic", trigger: "none", value: "typical" };
    const r = generateMatrix(f.id, sel);
    const json = parse(r.bytes);
    expect(json.extras.gltfCts.writer).toBe("anim.cubic");
    expect(json.extras.gltfCts.cells.map((c: { probe: string }) => c.probe)).toEqual([f.probes[0].id]);
    expect(r.entry.markers.length).toBeGreaterThan(0);
    expect(r.entry.times).toEqual([1]);
  });

  it("a trigger / value class of an interactivity writer builds a graph", () => {
    const f = fam("matrix.node");
    const r = generateMatrix(f.id, { probes: [f.probes[0].id], writer: "ia.set", trigger: "onTick", value: "typical" });
    expect(parse(r.bytes).extensions?.KHR_interactivity).toBeDefined();
    expect(r.entry.interactivity?.duration).toBeGreaterThan(0);
  });

  it("the whole-sheet shortcut equals the prebuilt sheet (same cells, same markers)", () => {
    const f = fam("matrix.material.sheen");
    const all = f.probes.map((p) => p.id);
    const mine = generateMatrix(f.id, { probes: all, writer: "anim.step", trigger: "none", value: "typical" });
    const prebuilt = generateOne(f.id, { writer: "anim.step", trigger: "none", value: "typical", sheet: "01" });
    expect(mine.entry.cells).toEqual(prebuilt.entry.cells);
    expect(mine.entry.markers.map((m) => m.id)).toEqual(prebuilt.entry.markers.map((m) => m.id));
    expect(parse(mine.bytes).extras.gltfCts.cells).toEqual(parse(prebuilt.bytes).extras.gltfCts.cells);
  });
});
