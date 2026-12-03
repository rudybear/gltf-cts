import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { fromDataUri } from "../src/builder/bytes";
import { classifyColour } from "../src/raster/markers";
import { colours, EXT, SAMPLES, type ViewerId } from "../src/features/khr/gaussianSplatting";

const f = getFeature("ext.gaussianSplatting")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc } = buildCellAsset(plan);
  return JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as Record<string, any>;
};

const prim = (j: Record<string, any>) => j.meshes.find((m: any) => m.name === "splats").primitives[0];

/** An independent reader of the generated buffers: per-splat rows of one attribute, decoded per the accessor's component type. */
function rows(j: Record<string, any>, semantic: string): number[][] {
  const acc = j.accessors[prim(j).attributes[semantic]];
  const v = j.bufferViews[acc.bufferView];
  const n = ({ SCALAR: 1, VEC3: 3, VEC4: 4 } as Record<string, number>)[acc.type];
  const size = ({ 5126: 4, 5122: 2, 5121: 1 } as Record<number, number>)[acc.componentType];
  const bytes = fromDataUri(j.buffers[0].uri);
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  return Array.from({ length: acc.count }, (_, i) =>
    Array.from({ length: n }, (_, k) => {
      const at = (v.byteOffset ?? 0) + (acc.byteOffset ?? 0) + i * (v.byteStride ?? n * size) + k * size;
      return acc.componentType === 5126 ? dv.getFloat32(at, true) : acc.componentType === 5122 ? dv.getInt16(at, true) / 32767 : dv.getUint8(at) / 255;
    })
  );
}

/** Spec l.186-203 / l.238-250 straight from the file (front-to-back, sorted by camera distance) at the marker's sample points. */
function readColours(j: Record<string, any>) {
  const P = rows(j, "POSITION"), Q = rows(j, "KHR_gaussian_splatting:ROTATION"), S = rows(j, "KHR_gaussian_splatting:SCALE"), O = rows(j, "KHR_gaussian_splatting:OPACITY"), C = rows(j, "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0");
  const idx = P.map((_, i) => i).sort((a, b) => P[b][2] - P[a][2]);
  return SAMPLES.map((sp) => {
    const x = sp.s * 0.6 - 0.3, y = 0.3 - sp.t * 0.6;
    let T = 1;
    const c = [0, 0, 0];
    for (const i of idx) {
      const [qx, qy, qz, qw] = Q[i];
      const R = [[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz)], [2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz)], [2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx)]];
      const m = [0, 1, 2].map((k) => S[i][k] ** 2);
      const a = (r: number, s: number) => [0, 1, 2].reduce((t, k) => t + (r === 0 ? [R[0][0], R[0][1], 2 * (qx * qz + qw * qy)][k] : [R[1][0], R[1][1], 2 * (qy * qz - qw * qx)][k]) * (s === 0 ? [R[0][0], R[0][1], 2 * (qx * qz + qw * qy)][k] : [R[1][0], R[1][1], 2 * (qy * qz - qw * qx)][k]) * m[k], 0);
      const [sxx, sxy, syy] = [a(0, 0), a(0, 1), a(1, 1)];
      const det = sxx * syy - sxy * sxy;
      const dx = x - P[i][0], dy = y - P[i][1];
      const alpha = O[i][0] * Math.exp(-0.5 * ((syy * dx * dx - 2 * sxy * dx * dy + sxx * dy * dy) / det));
      for (let k = 0; k < 3; k++) c[k] += Math.max(0, C[i][k] * 0.2820947917738781 + 0.5) * alpha * T;
      T *= 1 - alpha;
    }
    const rgb = [205 / 255, 30 / 255, 30 / 255];
    // the colour space of the splat data: the blended result is converted to the display afterwards (README l.60-62)
    const lin = prim(j).extensions[EXT].colorSpace === "lin_rec709_display";
    const enc = (v: number) => { const x = Math.max(0, Math.min(1, v)); return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055; };
    return classifyColour(c.map((v, k) => Math.round(((lin ? enc(v) : v) + T * rgb[k]) * 255)));
  });
}

describe("KHR_gaussian_splatting (ext.gaussianSplatting)", () => {
  it("20 cells (16 grid / bars + layered, negative and two colourspace), extension listed, primitive is POINTS with the ellipse kernel", () => {
    expect(valid).toHaveLength(20);
    for (const p of valid) {
      const j = asset(p);
      expect(j.extensionsUsed).toContain(EXT);
      const pr = prim(j);
      expect(pr.mode).toBe(0);
      expect(pr.extensions[EXT].kernel).toBe("ellipse");
      expect(pr.extensions[EXT].projection !== undefined).toBe(p.properties === "explicit");
      expect(j.cameras[0].type).toBe("perspective");
    }
  });
  it("the real asset read per spec from its buffers is green at every sample point; the core POINTS fallback is red", () => {
    for (const p of valid) {
      expect(readColours(asset(p)), JSON.stringify(p)).toEqual(SAMPLES.map(() => "green"));
      expect(colours(p, "correct")).toEqual(SAMPLES.map(() => "green"));
      expect(colours(p, "ignores-extension").every((c) => c === "red")).toBe(true);
    }
  });
  it("every mutant: rewritten buffers read per spec == simulator; effective ones are not green (and red or dark)", () => {
    for (const m of f.mutants!) {
      let bites = 0;
      for (const p of valid) {
        const c = asset(p);
        m.rewrite!(c, p);
        if (m.id === "ignores-extension") { expect(prim(c).extensions).toBeUndefined(); bites++; continue; }
        const read = readColours(c);
        if (m.appliesTo && !m.appliesTo(p)) { expect(read, `${m.id} no-op ${JSON.stringify(p)}`).toEqual(SAMPLES.map(() => "green")); continue; }
        expect(read, `${m.id} ${JSON.stringify(p)}`).toEqual(colours(p, m.id as ViewerId));
        expect(read.some((x) => x !== "green")).toBe(true);
        bites++;
      }
      expect(bites, m.id).toBeGreaterThan(0);
    }
  });
});
