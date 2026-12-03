import { describe, expect, it } from "vitest";
import { assetStats, judgeMutant, judgeReal, type Pixels } from "../harness/classify";
import { fitCamera } from "../harness/camera";
import { buildCellAsset, getFeature, listFeatures, manifestFor, planTests, validPermutations } from "../src";
import { ENV_HEIGHT, ENV_WIDTH, envFloats, envHdr, envRadiance } from "../src/oracle/env";
import type { MarkerMeta } from "../src/oracle/types";

const KHR = listFeatures().filter((f) => f.id.startsWith("khr.") && !f.id.startsWith("khr.lightsPunctual") && !f.id.startsWith("khr.animationPointer"));
const dec = new TextDecoder();

describe("KHR_materials_* modules", () => {
  it("registers the ten PBR material extensions", () => {
    expect(KHR.map((f) => f.id).sort()).toEqual(["khr.anisotropy", "khr.clearcoat", "khr.diffuseTransmission", "khr.dispersion", "khr.ior", "khr.iridescence", "khr.sheen", "khr.specular", "khr.transmission", "khr.volume"]);
  });
  for (const f of KHR) {
    it(`${f.id}: every asset declares its extensions, uses them, and every mutant rewrite changes the asset`, () => {
      const used = f.extensionsUsed!;
      expect(used.length).toBeGreaterThan(0);
      const seenMutants = new Set<string>();
      for (const p of validPermutations(f).valid) {
        const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
        const { doc, markers } = buildCellAsset(plan);
        const json = JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!));
        expect(json.extensionsUsed, f.id).toEqual(expect.arrayContaining(used));
        // every pair marker resolves its reference, in the right oracle kind
        const test = markers.find((m) => m.id === "test")!;
        expect(["comparePair", "mustDiffer"]).toContain(test.oracle);
        expect(markers.some((m) => m.id === test.pairWith && m.oracle === test.oracle), JSON.stringify(p)).toBe(true);
        // at least one swatch material uses a declared extension
        expect(json.materials.some((m: any) => Object.keys(m.extensions ?? {}).some((e) => used.includes(e))), JSON.stringify(p)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
        for (const m of f.mutants!) {
          if (m.appliesTo && !m.appliesTo(p)) continue;
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          expect(JSON.stringify(clone), `${m.id} on ${JSON.stringify(p)}`).not.toBe(JSON.stringify(json));
          seenMutants.add(m.id);
        }
      }
      for (const m of f.mutants!) expect(seenMutants.has(m.id), `${m.id} applies somewhere`).toBe(true);
    });
  }
  it("shading groups declare their staging", () => {
    const light = (id: string) => new Set(manifestFor({ features: [id], layouts: ["cells"] }).map((e) => e.lighting));
    for (const id of ["khr.clearcoat", "khr.sheen", "khr.specular", "khr.ior", "khr.iridescence", "khr.anisotropy"]) expect(light(id), id).toEqual(new Set(["env"]));
    for (const id of ["khr.transmission", "khr.volume", "khr.dispersion", "khr.diffuseTransmission"]) expect(light(id), id).toEqual(new Set(["furnace"]));
  });
});

describe("procedural environment", () => {
  it("is constant in azimuth: the float map and the .hdr agree with envRadiance row by row", () => {
    const f = envFloats();
    expect(f.length).toBe(ENV_WIDTH * ENV_HEIGHT * 4);
    const hdr = envHdr();
    const body = hdr.length - ENV_WIDTH * ENV_HEIGHT * 4;
    for (const row of [0, 40, 100, 128, 200, 255]) {
      const north = ENV_HEIGHT - 1 - row; // hdr row 0 is the north pole
      const [r, , , e] = hdr.slice(body + row * ENV_WIDTH * 4, body + row * ENV_WIDTH * 4 + 4);
      const lin = ((r + 0.5) / 256) * 2 ** (e - 128);
      expect(lin).toBeCloseTo(f[(north * ENV_WIDTH) * 4], 1);
      expect(f[(north * ENV_WIDTH + 17) * 4]).toBe(f[north * ENV_WIDTH * 4]);
    }
    expect(envRadiance(50)[0]).toBeGreaterThan(5 * envRadiance(0)[0]); // the softbox
    expect(envFloats("furnace").every((v) => v === 1)).toBe(true);
  });
});

describe("mustDiffer classification", () => {
  const cam = fitCamera({ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] });
  const size = { width: 100, height: 100 };
  const img = (a: number[], b: number[]): Pixels => {
    const px: Pixels = { ...size, data: new Uint8Array(100 * 100 * 4) };
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) px.data.set([...(x < 50 ? a : b), 255], (y * 100 + x) * 4);
    return px;
  };
  const box = (x: number) => ({ min: [x - 0.2, -0.2, 0] as [number, number, number], max: [x + 0.2, 0.2, 0] as [number, number, number] });
  const markers: MarkerMeta[] = [
    { id: "reference", oracle: "mustDiffer", box: box(-0.25), expected: "green" },
    { id: "test", oracle: "mustDiffer", pairWith: "reference", box: box(0.25), expected: "green" }
  ].map((m) => ({ ...m, cell: "c" })) as MarkerMeta[];
  it("passes when the swatches differ and a mutant is caught when they match", () => {
    const differ = assetStats(img([120, 120, 120], [220, 220, 220]), size, cam, markers);
    expect(judgeReal(differ)).toBe("pass");
    expect(judgeMutant(differ)).toBe("missed");
    const same = assetStats(img([120, 120, 120], [124, 120, 118]), size, cam, markers);
    expect(judgeReal(same)).toBe("fail");
    expect(judgeMutant(same)).toBe("caught");
  });
  it("is in the registry as an oracle kind but not a self-verifying one", async () => {
    const { SELF_VERIFYING } = await import("../src/coverage");
    expect(SELF_VERIFYING).not.toContain("mustDiffer");
    expect(getFeature("khr.clearcoat")!.oracle).toBe("comparePair");
  });
});
