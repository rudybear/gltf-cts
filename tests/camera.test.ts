import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, manifestFor, planTests, validPermutations, type FeatureModule, type Params } from "../src";
import { cameraVerdict, colourThrough, hitAt, projectionOf, showsRed, throughCamera, viewPose } from "../src/oracle/cameraEval";
import { geomImage } from "../src/features/geom/common";
import { identity } from "../src/oracle/mat4";
import { assetStats, judgeMutant, judgeReal, type Pixels } from "../harness/classify";
import { fitCamera } from "../harness/camera";
import type { MarkerMeta } from "../src/oracle/types";

const CAMERA_IDS = ["camera.perspective", "camera.orthographic", "camera.clipping", "camera.pose", "camera.multiple", "ext.nodeVisibilityCamera"];
const dec = new TextDecoder();

function asset(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const json = JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!));
  const cam = f.camera!(p);
  return { json, markers, ...cam };
}

/** Mutants whose picture can never show red (a narrower or emptier view cannot reveal a red surface: it only loses green). */
const NOT_GREEN_ONLY = new Set(["yfov-as-degrees", "mag-as-full-extent", "znear-too-large", "zfar-too-small", "zfar-default-finite"]);

for (const id of CAMERA_IDS) {
  const f = getFeature(id)!;
  describe(`camera oracle: ${id}`, () => {
    const { valid } = validPermutations(f);
    it("is a camera test: manifest names the camera and the viewport, markers are screen boxes", () => {
      for (const e of manifestFor({ features: [id], layouts: ["cells"] })) {
        expect(e.assetCamera, e.name).toBeGreaterThanOrEqual(0);
        expect(e.viewport!.width).toBeGreaterThan(0);
        expect(e.markers.length, e.name).toBeGreaterThan(4);
        for (const m of e.markers) {
          expect(m.screenBox, `${e.name} ${m.id}`).toBeTruthy();
          expect(m.screenBox!.x1).toBeGreaterThan(m.screenBox!.x0);
          expect(m.screenBox!.y1).toBeGreaterThan(m.screenBox!.y0);
        }
      }
    });
    it("correct projection: every sample point is green (and no `forbidRed` marker shows red)", () => {
      for (const p of valid) {
        const a = asset(f, p);
        expect(cameraVerdict(a.json, a.markers, a.assetCamera, a.viewport, geomImage), JSON.stringify(p)).toEqual([]);
        expect(a.markers.some((m) => m.expected === "green")).toBe(true);
      }
    });
    it("each mutant is caught exactly where `mutate` says it is effective, and shows red unless it can only lose green", () => {
      const bitten = new Map<string, number>();
      const red = new Map<string, number>();
      for (const m of f.mutants!) {
        expect(m.rewrite || m.evalOptions, m.id).toBeTruthy();
        for (const p of valid) {
          const a = asset(f, p);
          const viewer = m.mutate(p);
          const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
          const clone = structuredClone(a.json);
          m.rewrite?.(clone, p);
          const fails = cameraVerdict(clone, a.markers, a.assetCamera, a.viewport, geomImage, m.evalOptions);
          if (effective) {
            expect(fails.length, `${m.id} must be caught on ${JSON.stringify(p)}`).toBeGreaterThan(0);
            bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
            const isRed = showsRed(clone, a.assetCamera, a.viewport, geomImage, m.evalOptions);
            if (isRed) red.set(m.id, (red.get(m.id) ?? 0) + 1);
            else expect(NOT_GREEN_ONLY.has(m.id) || m.id.startsWith("yfov") || m.id.startsWith("aspect") || id === "camera.pose" || id === "ext.nodeVisibilityCamera", `${m.id} shows no red on ${JSON.stringify(p)}`).toBe(true);
          } else expect(fails, `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toEqual([]);
        }
        expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
        if (!NOT_GREEN_ONLY.has(m.id)) expect(red.get(m.id) ?? 0, `${m.id} shows red somewhere`).toBeGreaterThan(0);
      }
    });
  });
}

describe("camera evaluator follows the spec", () => {
  const quad = (z: number, half: number, name = "check.q") => ({ z, half, name });
  /** A one-quad scene (positioned at view-space z) plus one camera node; buffers are data URIs. */
  function scene(camera: object, nodeCam: object = {}, quads = [quad(-10, 100)]): any {
    const meshes: any[] = [], nodes: any[] = [], accessors: any[] = [], bufferViews: any[] = [], mats = [{ name: "m", pbrMetallicRoughness: { baseColorFactor: [0, 0.6, 0.1, 1] } }];
    const pos = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const bytes = new Uint8Array(pos.byteLength + idx.byteLength);
    bytes.set(new Uint8Array(pos.buffer), 0);
    bytes.set(new Uint8Array(idx.buffer), pos.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength });
    accessors.push({ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" });
    meshes.push({ name: "check.q", primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] });
    const kids: number[] = [];
    for (const q of quads) kids.push(nodes.push({ name: q.name, mesh: 0, translation: [0, 0, q.z], scale: [q.half, q.half, 1] }) - 1);
    const cam = nodes.push({ name: "cam", camera: 0, ...nodeCam }) - 1;
    return {
      asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [...kids, cam] }], nodes, meshes, materials: mats, accessors, bufferViews,
      buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}` }],
      cameras: [camera]
    };
  }
  const vp = { width: 200, height: 100 };

  it("absent aspectRatio = the viewport's; a given one wins (stretch); yfov is vertical, in radians", () => {
    const abs = projectionOf({ cameras: [{ type: "perspective", perspective: { yfov: 1, znear: 1 } }] }, 0, vp);
    expect(abs).toMatchObject({ type: "perspective", aspect: 2, yfov: 1, zfar: undefined });
    const given = projectionOf({ cameras: [{ type: "perspective", perspective: { yfov: 1, znear: 1, aspectRatio: 0.5 } }] }, 0, vp);
    expect(given).toMatchObject({ aspect: 0.5 });
  });
  it("a quad of half height d * tan(yfov / 2) filled exactly the vertical view; just beyond the edge is background", () => {
    const yfov = 0.8;
    const d = 10;
    const h = d * Math.tan(yfov / 2);
    const j = scene({ type: "perspective", perspective: { yfov, znear: 0.1 } }, {}, [quad(-d, 1, "check.q")]);
    j.nodes[0].scale = [h * 2, h, 1]; // half width 2h = h * aspect (viewport 2:1)
    const c = throughCamera(j, 0, vp)!;
    expect(colourThrough(j, c, 0.5, 0.01, geomImage)).toBe("green"); // inside the top edge
    expect(colourThrough(j, c, 0.01, 0.5, geomImage)).toBe("green"); // inside the left edge: horizontal half = h * aspect
    j.nodes[0].scale = [h * 2 * 0.98, h * 0.98, 1];
    expect(colourThrough(j, throughCamera(j, 0, vp)!, 0.5, 0.005, geomImage)).toBe("other");
    expect(colourThrough(j, throughCamera(j, 0, vp)!, 0.003, 0.5, geomImage)).toBe("other");
  });
  it("orthographic xmag / ymag are half extents; depth does not change the size", () => {
    for (const d of [1, 50]) {
      const j = scene({ type: "orthographic", orthographic: { xmag: 3, ymag: 1.5, znear: 0, zfar: 100 } }, {}, [quad(-d, 1)]);
      j.nodes[0].scale = [3, 1.5, 1];
      const c = throughCamera(j, 0, vp)!;
      expect(colourThrough(j, c, 0.01, 0.01, geomImage)).toBe("green");
      expect(colourThrough(j, c, 0.99, 0.99, geomImage)).toBe("green");
      j.nodes[0].scale = [2.9, 1.45, 1];
      expect(colourThrough(j, throughCamera(j, 0, vp)!, 0.005, 0.5, geomImage)).toBe("other");
    }
  });
  it("zfar absent = infinite projection (a quad at 1e6 is visible); a finite zfar clips; znear clips close surfaces", () => {
    const far = scene({ type: "perspective", perspective: { yfov: 1, znear: 0.1 } }, {}, [quad(-1e6, 1e7)]);
    expect(hitAt(throughCamera(far, 0, vp)!, 0.5, 0.5)).toBeTruthy();
    far.cameras[0].perspective.zfar = 1000;
    expect(hitAt(throughCamera(far, 0, vp)!, 0.5, 0.5)).toBeUndefined();
    const near = scene({ type: "perspective", perspective: { yfov: 1, znear: 2 } }, {}, [quad(-1, 100)]);
    expect(hitAt(throughCamera(near, 0, vp)!, 0.5, 0.5)).toBeUndefined();
    near.cameras[0].perspective.znear = 0.5;
    expect(hitAt(throughCamera(near, 0, vp)!, 0.5, 0.5)).toBeTruthy();
  });
  it("the camera looks down its node's -Z and moves with the node; a quad behind it is not seen", () => {
    const j = scene({ type: "perspective", perspective: { yfov: 1, znear: 0.1 } }, { translation: [0, 0, 5] }, [quad(-10, 100)]);
    expect(hitAt(throughCamera(j, 0, vp)!, 0.5, 0.5)!.depth).toBeCloseTo(15);
    const back = scene({ type: "perspective", perspective: { yfov: 1, znear: 0.1 } }, { rotation: [0, 1, 0, 0] }, [quad(-10, 100)]);
    expect(hitAt(throughCamera(back, 0, vp)!, 0.5, 0.5)).toBeUndefined(); // looks down +Z, the quad is at -Z
  });
  it("the view uses rotation and translation of the global matrix only; undefined views are rejected", () => {
    const s = viewPose([2, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 3, 0, 1, 2, 3, 1])!;
    expect(s).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]);
    expect(viewPose([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])).toBeUndefined(); // a zero column
    expect(viewPose([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])).toBeUndefined(); // mirrored: det -1
    expect(viewPose(identity())).toEqual(identity());
  });
});

describe("render check of camera markers (screenBox / forbidRed)", () => {
  const W = 100, H = 50;
  const img = (rgb: number[]): Pixels => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([...rgb, 255], i * 4);
    return { width: W, height: H, data };
  };
  const box = { min: [0, 0, 0], max: [0, 0, 0] } as MarkerMeta["box"];
  const cam = fitCamera({ min: [-1, -1, 0], max: [1, 1, 0] });
  const green: MarkerMeta = { id: "g", oracle: "occlude", box, expected: "green", screenBox: { x0: 0, y0: 0, x1: 0.5, y1: 1 } };
  const clipped: MarkerMeta = { id: "c", oracle: "reveal", box, expected: "green", screenBox: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, forbidRed: true };
  const paint = (p: Pixels, x0: number, x1: number, rgb: number[]) => { for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) p.data.set([...rgb, 255], (y * W + x) * 4); };
  it("classifies the screen rectangle, not the projected world box; forbidRed needs no green", () => {
    const p = img([128, 128, 128]);
    paint(p, 0, 50, [0, 150, 60]);
    expect(judgeReal(assetStats(p, { width: W, height: H }, cam, [green, clipped]))).toBe("pass");
    paint(p, 50, 100, [205, 30, 30]); // a red X that should have been clipped
    expect(judgeReal(assetStats(p, { width: W, height: H }, cam, [green, clipped]))).toBe("fail");
    expect(judgeMutant(assetStats(p, { width: W, height: H }, cam, [green, clipped]))).toBe("caught");
    const lost = img([128, 128, 128]); // the green tile is missing
    expect(judgeMutant(assetStats(lost, { width: W, height: H }, cam, [green]))).toBe("caught");
  });
});
