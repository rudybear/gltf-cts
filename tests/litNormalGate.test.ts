import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { acceptedIssue } from "../src/validate";
import { CASES, TOPOLOGIES, designOf, ghostImage, mirrorLight, rotationTo, shadeAsset, smoothNormals, trianglesOf } from "../src/features/lit/normalGate";

const f = getFeature("lit.normalGate")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const plan = (p: Params) => planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
const asset = (p: Params) => JSON.parse(dec.decode(buildCellAsset(plan(p)).doc.finish("glTF-Embedded", "t").get("t.gltf")!));
const read = (p: Params, json = asset(p)) => shadeAsset(json, { lighting: designOf(p).lighting, box: designOf(p).box });

describe("lit.normalGate", () => {
  it("has 12 topology cells (flat, tangents ignored, tangent from set 1) and one cell for every other case", () => {
    expect(valid).toHaveLength(3 * TOPOLOGIES.length + (CASES.length - 3));
    expect(f.oracle).toBe("reveal");
  });

  it("staging: occlusion cells under indirect light need the furnace, everything else the asset lights only", () => {
    for (const p of valid) {
      const l = typeof f.lighting === "function" ? f.lighting(p) : f.lighting;
      expect(l, String(p.case)).toBe(String(p.case).startsWith("occ-") && p.case !== "occ-direct" ? "furnace" : "asset");
    }
  });

  it("the light sits on the mirror direction of the expected normal (GGX peak at N for the view +Z)", () => {
    const n: [number, number, number] = [-0.5, 0, Math.sqrt(0.75)];
    const l = mirrorLight(n);
    const h = [l[0], l[1], l[2] + 1];
    const len = Math.hypot(...h);
    for (let i = 0; i < 3; i++) expect(h[i] / len).toBeCloseTo(n[i], 9);
    // rotationTo takes +Z to l: the node's -Z (the light direction) is -l
    const [x, y, z, w] = rotationTo(l);
    const rot = (v: number[]) => { const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]; return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])]; };
    const d = rot([0, 0, -1]);
    for (let i = 0; i < 3; i++) expect(d[i]).toBeCloseTo(-l[i], 5);
  });

  it("an independent read of the generated glTF: correct = all five sample points green", () => {
    for (const p of valid) expect(read(p), `${p.case}/${p.topology}`).toEqual(["green", "green", "green", "green", "green"]);
  });

  it("every mutant rewrite, read by the independent viewer, shows red somewhere (and no mutant is a no-op)", () => {
    let n = 0;
    for (const p of valid) {
      const json = asset(p);
      for (const m of f.mutants!) {
        if (m.appliesTo && !m.appliesTo(p)) continue;
        const j = structuredClone(json);
        m.rewrite!(j, p);
        n++;
        expect(read(p, j), `${p.case}/${p.topology} / ${m.id}`).toContain("red");
      }
    }
    expect(n).toBeGreaterThan(30);
  });

  it("simulate agrees with the independent reader", () => {
    for (const p of valid) {
      const t = plan(p);
      const markers = buildCellAsset(t).markers;
      expect(f.simulate!(markers, t.params).flat().every((c) => c === "green"), String(p.case)).toBe(true);
      for (const m of f.mutants!) {
        if (m.appliesTo && !m.appliesTo(p)) continue;
        expect(f.simulate!(markers, m.mutate(t.params)).flat(), `${p.case} / ${m.id}`).toContain("red");
      }
    }
  });

  it("every plausible wrong normal covered by the module has a mutant: each flat topology and tangent case is attacked", () => {
    for (const p of valid) {
      const ms = f.mutants!.filter((m) => !m.appliesTo || m.appliesTo(p));
      expect(ms.length, `${p.case}/${p.topology}`).toBeGreaterThan(0);
    }
  });

  const plate = (j: any) => j.meshes.find((m: any) => m.name === "plate").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any

  it("flat roofs: no NORMAL, shared vertices, and the smooth normal at the shared columns is 30 degrees off the tested face's flat normal", () => {
    const bytesOf = (j: any) => Uint8Array.from(Buffer.from(j.buffers[0].uri.split(",")[1], "base64")); // eslint-disable-line @typescript-eslint/no-explicit-any
    const decodeVec = (j: any, idx: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const a = j.accessors[idx];
      const dv = new DataView(bytesOf(j).buffer, j.bufferViews[a.bufferView].byteOffset ?? 0);
      return Array.from({ length: a.count }, (_, i) => [0, 1, 2].map((k) => dv.getFloat32((i * 3 + k) * 4, true)) as [number, number, number]);
    };
    const decodeIdx = (j: any, idx: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const a = j.accessors[idx];
      const dv = new DataView(bytesOf(j).buffer, j.bufferViews[a.bufferView].byteOffset ?? 0);
      return Array.from({ length: a.count }, (_, i) => dv.getUint16(i * 2, true));
    };
    for (const top of ["triangles", "strip"]) {
      const j = asset({ case: "flat", topology: top });
      const prim = plate(j);
      expect(prim.attributes.NORMAL).toBeUndefined();
      expect(prim.mode).toBe(top === "strip" ? 5 : 4);
      const pos = decodeVec(j, prim.attributes.POSITION);
      const tris = trianglesOf({ mode: prim.mode, positions: pos, indices: prim.indices !== undefined ? decodeIdx(j, prim.indices) : undefined });
      expect(tris).toHaveLength(6);
      const sm = smoothNormals(pos, tris);
      const face = tris[2];
      const [a, b, c] = face.map((i) => pos[i]);
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      const nl = Math.hypot(...n);
      expect(n[2] / nl).toBeCloseTo(Math.cos(Math.PI / 6), 5); // the tested face is tilted by 30 degrees
      // columns 1 and 2 (vertices 2..5) are shared with neighbours tilted the other way: the smooth normal there is >= 15 degrees away from the flat normal (unweighted vertex average: the neighbour has more triangles at the shared vertices)
      for (const v of [2, 3, 4, 5]) {
        const d = (sm[v][0] * n[0] + sm[v][1] * n[1] + sm[v][2] * n[2]) / nl;
        expect(d, `${top} vertex ${v}`).toBeLessThan(Math.cos((15 * Math.PI) / 180));
      }
    }
    expect(trianglesOf({ mode: 5, positions: new Array(6) })).toEqual([[0, 1, 2], [2, 1, 3], [2, 3, 4], [4, 3, 5]]);
    expect(trianglesOf({ mode: 6, positions: new Array(5) })).toEqual([[0, 1, 2], [0, 2, 3], [0, 3, 4]]);
  });

  it("the tangent cases carry exactly the attributes under test", () => {
    const g = plate(asset({ case: "flat-tangents-ignored", topology: "triangles" })).attributes;
    expect(g.NORMAL).toBeUndefined();
    expect(g.TANGENT).toBeDefined();
    const u = asset({ case: "tangent-uv1", topology: "strip" });
    const a = plate(u).attributes;
    expect(a.TANGENT).toBeUndefined();
    expect(a.NORMAL).toBeDefined();
    expect(a.TEXCOORD_1).toBeDefined();
    expect(u.materials.find((m: any) => m.name === "tangent-uv1").normalTexture.texCoord).toBe(1); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(plate(asset({ case: "bitangent-w-1", topology: "triangles" })).attributes.TANGENT).toBeDefined();
    const back = asset({ case: "backface", topology: "triangles" });
    expect(back.materials.find((m: any) => m.name === "backface").doubleSided).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(asset({ case: "occ-strength0", topology: "triangles" }).materials.find((m: any) => m.name === "occ-strength0").occlusionTexture.strength).toBe(0); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(asset({ case: "occ-full", topology: "triangles" }).materials.find((m: any) => m.name === "occ-full").occlusionTexture.strength).toBeUndefined(); // eslint-disable-line @typescript-eslint/no-explicit-any
  });

  it("the ghost X has a black margin (the neighbour faces of a roof sample it and must stay black)", () => {
    const g = ghostImage();
    for (let k = 0; k < 64; k++) for (const [x, y] of [[0, k], [63, k], [k, 0], [k, 63], [3, k], [k, 3]]) expect(g.get(x, y)[0], `${x},${y}`).toBe(0);
    expect(g.get(32, 32)[0]).toBeGreaterThan(0);
  });

  it("accepted validator warnings are exactly the behaviours under test", () => {
    const w = (code: string) => ({ severity: 1, code, pointer: "/meshes/0", message: "" }) as never;
    expect(acceptedIssue("Positive/Lit_NormalGate/x.gltf", w("MESH_PRIMITIVE_TANGENT_WITHOUT_NORMAL"))).toBeTruthy();
    expect(acceptedIssue("Positive/Lit_NormalGate/x.gltf", w("MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"))).toBeTruthy();
    expect(acceptedIssue("Positive/Material_Base/x.gltf", w("MESH_PRIMITIVE_TANGENT_WITHOUT_NORMAL"))).toBeUndefined();
  });
});
