import { describe, expect, it } from "vitest";
import { babylonCamera, gltfToBabylon, fitCamera, imageSize, projectBox, projectPoint, shrinkRect } from "../harness/camera";
import { assetStats, judgeMutant, judgeReal, markerCatches, markerPasses, regionStats, type Pixels } from "../harness/classify";
import { applyMutant, injectCamera } from "../harness/mutate";
import { findExpected, loadExpected } from "../harness/expected";
import type { MarkerMeta } from "../src/oracle/types";
import type { Mutant } from "../src/features/types";
import type { ManifestEntry } from "../src/emit";
import { generateOne } from "../src/core";
import { getFeature } from "../src/features/registry";

const solid = (w: number, h: number, rgb: number[], into?: Pixels): Pixels => {
  const img = into ?? { width: w, height: h, data: new Uint8Array(w * h * 4) };
  for (let i = 0; i < w * h; i++) img.data.set([...rgb, 255], i * 4);
  return img;
};
const paint = (img: Pixels, x0: number, y0: number, x1: number, y1: number, rgb: number[]) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data.set([...rgb, 255], (y * img.width + x) * 4);
};
const GREEN = [0, 150, 60], RED = [205, 30, 30], WHITE = [255, 255, 255], GREY = [115, 115, 115];

describe("camera and projection", () => {
  const bounds = { min: [-0.5, -0.84, 0] as [number, number, number], max: [0.5, 0.5, 0] as [number, number, number] };
  const cam = fitCamera(bounds, 0.1);
  it("centres on the AABB with a relative margin", () => {
    expect(cam.cx).toBeCloseTo(0);
    expect(cam.cy).toBeCloseTo(-0.17);
    expect(cam.halfW).toBeCloseTo(0.55);
    expect(cam.halfH).toBeCloseTo(0.737);
  });
  it("image aspect equals the camera aspect (square pixels)", () => {
    const s = imageSize(cam, 400);
    expect(s.width / s.height).toBeCloseTo(cam.halfW / cam.halfH, 2);
  });
  it("projects world points to pixels, y down", () => {
    const s = { width: 400, height: 500 };
    expect(projectPoint(cam, s, cam.cx, cam.cy)).toEqual([200, 250]);
    const [x, y] = projectPoint(cam, s, cam.cx + cam.halfW, cam.cy + cam.halfH);
    expect(x).toBeCloseTo(400);
    expect(y).toBeCloseTo(0);
  });
  it("maps the camera into Babylon's left-handed, __root__-converted space without mirroring", () => {
    const off = fitCamera({ min: [1, -2, 0], max: [3, 2, 0] });
    const b = babylonCamera(off, 0.5);
    expect(b.position).toEqual([-off.cx, off.cy, 10.5]);
    expect(b.target).toEqual([-off.cx, off.cy, 0.5]);
    expect([b.orthoRight, b.orthoTop]).toEqual([off.halfW, off.halfH]);
    // Left-handed view basis: forward = target - position, right = up x forward. A glTF point right of the centre
    // (+X) must land on the right of the image, i.e. have positive dot with that right vector after the conversion.
    const fwd = [b.target[0] - b.position[0], b.target[1] - b.position[1], b.target[2] - b.position[2]];
    const right = [fwd[2] * 1 - 0, 0, -fwd[0] * 1]; // (0,1,0) x fwd
    const [px] = gltfToBabylon([off.cx + 0.5, off.cy, 0]);
    expect(right[0] * (px - b.position[0]) + right[2] * 0).toBeGreaterThan(0);
    // The marker projection for the harness camera is the same one: +X is right of centre.
    expect(projectPoint(off, { width: 400, height: 400 }, off.cx + 0.5, off.cy)[0]).toBeGreaterThan(200);
  });
  it("projects a box to a rectangle and shrinks it", () => {
    const s = { width: 400, height: 500 };
    const r = projectBox(cam, s, { min: [-0.5, -0.5, 0.01], max: [0.5, 0.5, 0.01] });
    expect(r.x1 - r.x0).toBeCloseTo((1 / 1.1) * 400, 3);
    expect(r.y0).toBeLessThan(r.y1);
    const k = shrinkRect(r, 0.15);
    expect(k.x1 - k.x0).toBeCloseTo((r.x1 - r.x0) * 0.7, 6);
    expect(k.y1 - k.y0).toBeCloseTo((r.y1 - r.y0) * 0.7, 6);
  });
});

describe("colour classifier", () => {
  it("counts green / red / other pixels in a rectangle", () => {
    const img = solid(10, 10, WHITE);
    paint(img, 0, 0, 5, 10, GREEN);
    paint(img, 5, 0, 6, 10, RED);
    const s = regionStats(img, { x0: 0, y0: 0, x1: 10, y1: 10 });
    expect([s.n, s.green, s.red, s.other]).toEqual([100, 50, 10, 40]);
    expect(s.mean[0]).toBeCloseTo((50 * 0 + 10 * 205 + 40 * 255) / 100);
  });
  it("rectangles are clipped to the image", () => {
    expect(regionStats(solid(4, 4, GREEN), { x0: -10, y0: -10, x1: 50, y1: 50 }).n).toBe(16);
    expect(regionStats(solid(4, 4, GREEN), { x0: 20, y0: 20, x1: 30, y1: 30 }).n).toBe(0);
  });
  const cam = { cx: 0, cy: 0, halfW: 1, halfH: 1 };
  const size = { width: 100, height: 100 };
  const marker = (o: Partial<MarkerMeta>): MarkerMeta => ({ id: "m", oracle: "occlude", box: { min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] }, expected: "green", ...o });
  const stats = (img: Pixels, m: MarkerMeta[]) => assetStats(img, size, cam, m);
  it("judges area markers: majority green passes, any real red fails, a mostly red region catches a mutant", () => {
    const ok = solid(100, 100, GREY);
    paint(ok, 25, 25, 75, 75, GREEN);
    expect(judgeReal(stats(ok, [marker({})]))).toBe("pass");
    const bad = solid(100, 100, GREY);
    paint(bad, 25, 25, 75, 75, GREEN);
    paint(bad, 45, 45, 55, 55, RED); // 8% of the shrunk region is red: fails the real check, is not a catch
    const st = stats(bad, [marker({})]);
    expect(markerPasses(st[0])).toBe(false);
    expect(markerCatches(st[0])).toBe(false);
    const red = solid(100, 100, GREY);
    paint(red, 25, 25, 75, 75, RED);
    expect(judgeMutant(stats(red, [marker({})]))).toBe("caught");
    const white = solid(100, 100, GREY);
    paint(white, 25, 25, 75, 75, WHITE); // not green, not red: weak catch (clearly not green)
    const w = stats(white, [marker({})]);
    expect(judgeMutant(w)).toBe("caught");
    expect(w[0].fRed).toBe(0);
    expect(judgeMutant(stats(ok, [marker({})]))).toBe("missed");
  });
  it("ignores edges: a red edge outside the shrunk region does not matter", () => {
    const img = solid(100, 100, GREY);
    paint(img, 25, 25, 75, 75, GREEN);
    paint(img, 25, 25, 28, 75, RED); // 3px of 50 at the marker edge, trimmed by the 15% shrink (7.5px)
    expect(judgeReal(stats(img, [marker({})]))).toBe("pass");
  });
  it("uses sample-point patches when the marker has them (white art with green features)", () => {
    const img = solid(100, 100, GREY);
    paint(img, 25, 25, 75, 75, WHITE);
    paint(img, 25, 45, 31, 55, GREEN); // frame midpoint at s=0.06
    const m = marker({ samplePoints: [{ s: 0.06, t: 0.5 }] });
    const s = stats(img, [m])[0];
    expect(s.mode).toBe("points");
    expect(s.fGreen).toBe(1);
    expect(judgeReal([s])).toBe("pass");
  });
  it("sample-point markers: a mutant that flips some points is caught, all-green passes", () => {
    const img = solid(100, 100, GREY);
    paint(img, 25, 25, 75, 75, WHITE);
    paint(img, 25, 45, 31, 55, GREEN);
    paint(img, 69, 45, 75, 55, WHITE); // second point not green
    const m = marker({ samplePoints: [{ s: 0.06, t: 0.5 }, { s: 0.94, t: 0.5 }] });
    const st = stats(img, [m]);
    expect(st[0].fGreen).toBe(0.5);
    expect(judgeReal(st)).toBe("fail");
    expect(judgeMutant(st)).toBe("caught");
  });
  it("comparePair: equal swatches pass, different swatches catch; goldenOnly is info", () => {
    const img = solid(100, 100, GREY);
    paint(img, 10, 40, 30, 60, [200, 100, 50]);
    paint(img, 70, 40, 90, 60, [204, 98, 52]);
    const box = (x: number) => ({ min: [x - 0.2, -0.2, 0] as [number, number, number], max: [x + 0.2, 0.2, 0] as [number, number, number] });
    const pair = [
      marker({ id: "a", oracle: "comparePair", pairWith: "b", box: box(-0.6) }),
      marker({ id: "b", oracle: "comparePair", box: box(0.6) })
    ];
    expect(judgeReal(stats(img, pair))).toBe("pass");
    paint(img, 70, 40, 90, 60, [20, 100, 50]);
    expect(judgeReal(stats(img, pair))).toBe("fail");
    expect(judgeMutant(stats(img, pair))).toBe("caught");
    expect(judgeReal(stats(img, [marker({ oracle: "goldenOnly" })]))).toBe("info");
  });
});

describe("mutant application", () => {
  const json = { scenes: [{ nodes: [0] }], scene: 0, nodes: [{ name: "a" }], materials: [{ k: 1 }] };
  it("applies a rewrite to a deep copy, passing the test's params", () => {
    const m: Mutant = { id: "x", description: "", mutate: (p) => ({ ...p, v: 2 }), rewrite: (j, p) => { j.materials[0].k = p.v; } };
    const out = applyMutant(json, m, { v: 7 })!;
    expect(out.materials[0].k).toBe(7);
    expect(json.materials[0].k).toBe(1);
  });
  it("returns undefined for a mutant without a rewrite (evaluator-only)", () => {
    expect(applyMutant(json, { id: "x", description: "", mutate: (p) => p }, {})).toBeUndefined();
  });
  it("injects an orthographic camera node into the default scene", () => {
    const j = structuredClone(json) as Record<string, any>;
    const n = injectCamera(j, { cx: 1, cy: 2, halfW: 3, halfH: 4 }, 0.01);
    expect(j.scenes[0].nodes).toContain(n);
    expect(j.nodes[n]).toMatchObject({ camera: 0, translation: [1, 2, 10.01] });
    expect(j.cameras[0].orthographic).toMatchObject({ xmag: 3, ymag: 4 });
  });
  it("Texture_Sampler mutants rewrite the marker sampler", () => {
    const { entry, files } = generateOne("sampler.wrap", { wrapS: "REPEAT", wrapT: "REPEAT", samplerPresent: true }, "glTF-Embedded");
    const json = JSON.parse(new TextDecoder().decode(files.get(entry.files["glTF-Embedded"]!)!));
    const def = getFeature("sampler.wrap")!.mutants!.find((m) => m.id === "repeat-as-clamp")!;
    expect(entry.mutants.map((m) => m.id)).toContain("repeat-as-clamp");
    const out = applyMutant(json, def, entry.params)!;
    const marker = out.materials.find((m: any) => m.name === "marker.wrap");
    const sampler = out.samplers[out.textures[marker.pbrMetallicRoughness.baseColorTexture.index].sampler];
    expect(sampler).toMatchObject({ wrapS: 33071, wrapT: 33071 }); // CLAMP_TO_EDGE
    expect(JSON.stringify(json)).not.toBe(JSON.stringify(out));
  });
});

describe("expected failures", () => {
  const entry = { name: "Mesh_Morph_02", featureId: "mesh.morphStatic", layout: "cell", params: { attribute: "TEXCOORD_0", weightsOn: "mesh" } } as unknown as ManifestEntry;
  const list = loadExpected({ "three.js r180 GLTFLoader": [{ featureId: "mesh.morphStatic", where: "attribute=TEXCOORD_0;weightsOn=mesh", reason: "gap" }] });
  it("matches by feature, where and renderer; mutant entries only cover that mutant", () => {
    expect(findExpected(list, "three", entry)?.reason).toBe("gap");
    expect(findExpected(list, "sample", entry)).toBeUndefined();
    expect(findExpected(list, "three", entry, "some-mutant")).toBeUndefined();
    expect(findExpected(list, "three", { ...entry, params: { attribute: "POSITION", weightsOn: "mesh" } } as unknown as ManifestEntry)).toBeUndefined();
  });
  it("rule entries glob the feature id and the param values, and the cell names of a multi-cell asset", () => {
    const m = { name: "Matrix_Node_02", featureId: "matrix.node", layout: "cell", params: { writer: "anim.step", sheet: "01" }, cells: ["/nodes/{}/translation", "/nodes/{}/weights/[]"] } as unknown as ManifestEntry;
    const l = (rule: object, extra: object = {}) => loadExpected({ "three.js r187 GLTFLoader": [{ rule, expect: "fail", reason: "no KHR_animation_pointer", ...extra }] });
    expect(findExpected(l({ feature: "matrix.*", params: { writer: "anim.*" } }), "three", m)?.reason).toBe("no KHR_animation_pointer");
    expect(findExpected(l({ feature: "matrix.*", params: { writer: "anim.*" } }), "babylon", m)).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.*", params: { writer: "anim.*" } }), "three", { ...m, params: { writer: "static", sheet: "01" } } as unknown as ManifestEntry)).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.material.*" }), "three", m)).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.node", params: { writer: "anim.step", sheet: "0*" } }), "three", m)).toBeDefined();
    expect(findExpected(l({ params: { missing: "*" } }), "three", m)).toBeUndefined();
    expect(findExpected(l({ cells: "/nodes/*/weights/[]" }), "three", m)).toBeDefined();
    expect(findExpected(l({ cells: "/cameras/*" }), "three", m)).toBeUndefined();
    // a rule combines with the other keys, and mutant renders are only covered by `mutant` entries
    expect(findExpected(l({ feature: "matrix.*" }, { where: "writer=static" }), "three", m)).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.*" }), "three", m, "anim-step-channel-dropped")).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.*" }, { mutant: "*" }), "three", m, "anim-step-channel-dropped")).toBeDefined();
    // a mutant glob covers the matching mutant renders and never the real render
    expect(findExpected(l({ feature: "matrix.*" }, { mutant: "*-*" }), "three", m, "anim-step-channel-dropped")).toBeDefined();
    expect(findExpected(l({ feature: "matrix.*" }, { mutant: "*-*" }), "three", m)).toBeUndefined();
    expect(findExpected(l({ feature: "matrix.*" }, { mutant: "static-*" }), "three", m, "anim-step-channel-dropped")).toBeUndefined();
  });
  it("accepts the plain array format and test globs", () => {
    const l = loadExpected([{ renderer: "sample", test: "Mesh_*", mutant: "m", reason: "r" }]);
    expect(findExpected(l, "sample", entry, "m")?.reason).toBe("r");
  });
});

describe("sharding and merging", () => {
  it("parses --shard i/n", async () => {
    const { parseShard } = await import("../harness/run");
    expect(parseShard(undefined)).toBeUndefined();
    expect(parseShard("2/3")).toEqual({ i: 2, n: 3 });
    for (const bad of ["0/3", "4/3", "x", "1/"]) expect(parseShard(bad)).toBeNull();
  });
  it("merges partial reports and recomputes summaries per renderer", async () => {
    const { mergeReports } = await import("../harness/merge");
    const r = (renderer: string, test: string, status: string, mutant?: string) => ({ renderer, test, feature: "f", layout: "cell", status, mutant }) as any;
    const sum = (info: string) => ({ info, real: {}, mutants: {}, weak: 0 });
    const m = mergeReports([
      { results: [r("sample", "A", "pass"), r("sample", "A", "caught", "m")], summary: { sample: sum("S") } },
      { results: [r("three", "B", "fail")], summary: { three: sum("T") } }
    ]);
    expect(Object.keys(m.summaries)).toEqual(["three", "sample"]);
    expect(m.summaries.sample.real).toEqual({ pass: 1 });
    expect(m.summaries.sample.mutants).toEqual({ caught: 1 });
    expect(m.summaries.three).toMatchObject({ info: "T", real: { fail: 1 } });
  });
});

describe("red guard and golden choice", () => {
  it("redFraction counts red pixels over the whole frame", async () => {
    const { redFraction } = await import("../harness/classify");
    const img = solid(100, 100, WHITE);
    expect(redFraction(img)).toBe(0);
    paint(img, 0, 0, 10, 10, RED); // 1%
    paint(img, 20, 20, 40, 40, GREEN);
    expect(redFraction(img)).toBeCloseTo(0.01);
    const { THRESHOLDS } = await import("../harness/thresholds");
    expect(redFraction(img)).toBeGreaterThan(THRESHOLDS.frameRedMax);
    expect(redFraction(solid(100, 100, GREEN))).toBe(0);
  });
  it("chooses sample > babylon > three among passing real renders only; mutants follow the choice", async () => {
    const { chooseGoldens } = await import("../harness/goldens");
    const res = (renderer: string, test: string, status: string, mutant?: string) =>
      ({ renderer, test, feature: "f", layout: "cell", status, mutant, golden: `G/${test}/screenshot/${mutant ? `fail-${mutant}` : "screenshot"}.png` }) as any;
    const b = (s: string) => new TextEncoder().encode(s);
    const cand = new Map<string, Uint8Array>();
    const results: any[] = [];
    for (const [r, t, st] of [["sample", "A", "pass"], ["babylon", "A", "pass"], ["three", "A", "pass"], ["sample", "B", "xfail"], ["babylon", "B", "pass"], ["three", "B", "pass"], ["three", "C", "xfail"], ["babylon", "C", "fail"], ["three", "D", "info"]] as const) {
      results.push(res(r, t, st), res(r, t, "caught", "m"));
      for (const f of ["screenshot", "fail-m"]) cand.set(`${r}/G/${t}/screenshot/${f}.png`, b(`${r}-${t}-${f}`));
    }
    const c = chooseGoldens(results, cand);
    expect(Object.fromEntries(c.sources)).toEqual({ A: "sample", B: "babylon", D: "three" });
    expect(c.missing.map((m) => m.test)).toEqual(["C"]);
    expect(new TextDecoder().decode(c.files.get("G/B/screenshot/fail-m.png"))).toBe("babylon-B-fail-m");
    expect(c.files.has("G/C/screenshot/screenshot.png")).toBe(false);
    expect(c.results.filter((r: any) => r.golden && r.test === "A").every((r: any) => r.renderer === "sample" && r.goldenSource === "sample")).toBe(true);
  });
});
