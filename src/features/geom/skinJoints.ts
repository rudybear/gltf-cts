/**
 * Skin_Joints (skin.joints): how the `joints` list and the node hierarchy around it are read (gap-audit rows G38, G39). Specification.adoc line
 * numbers are those of the local copy used by the audit.
 *
 *   child-first   l.2107, l.2154-2162  `joints` is an arbitrary list: the order is the JOINTS_n numbering, NOT the hierarchy order, and a joint may have non-joint
 *                                      nodes between it and its parent joint. Hierarchy: skeleton root R -> joint A -> non-joint node X (translated, rotated, scaled)
 *                                      -> joint B; `joints` = [B, A] (child first), node A has the lower node index. The plate's vertices are weighted to both joints.
 *   shared-skin   l.2176               ONE skin serves two meshes (two nodes, two different meshes): both plates deform with the same joint matrices, each with
 *                                      its own JOINTS_0 / WEIGHTS_0. (The converse, one mesh with two skins, is mesh.instancing `two-skins`.)
 *
 * The plates are authored as the inverse image of the world-space ✓ squares under each vertex's blended skin matrix (see skin.static); the skinned mesh
 * nodes are scene roots with identity transforms.
 */
import { f32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { clean, invert, mul, transformPoint, type Mat4 } from "../../oracle/mat4";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs, geomImage, NEAREST_CLAMP, SAMPLES_128, X_LAYER, X_TL, CHECK_LAYER, CHECK_Z } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { blend, gmutant, localMat, originMat, trsOf, type Local, type V4 } from "./skinCommon";

const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const CASES = ["child-first", "shared-skin"];
const caseOf = (p: Params) => String(p.case);

interface Vtx { j: number[]; w: number[] }
/** Add a skinned plate mesh whose vertices are the inverse image of `target` (4 corners, cell-local + origin) under the blended skin matrices. */
function skinnedPlate(cell: CellBuilder, name: string, N: Mat4[], target: number[][], infl: Vtx[]): number {
  const doc = cell.scene.doc;
  const local = target.map((c, i) => transformPoint(invert(blend(N, infl[i].j, infl[i].w)), c).map((x) => Math.fround(clean(x))));
  const b = bounds(local);
  const pad4 = (a: number[]) => [...a, 0, 0, 0, 0].slice(0, 4);
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(local.flat(), b.min, b.max),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()),
    JOINTS_0: doc.addAccessor({ bufferView: doc.addView(u8(infl.flatMap((v) => pad4(v.j))), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" }),
    WEIGHTS_0: doc.addFloats(infl.flatMap((v) => pad4(v.w)), "VEC4")
  };
  return doc.push("meshes", { name, primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4 }] });
}

const SKEL: Local = { t: [0.1, -0.05, 0] };
// child-first hierarchy: A under R, X (non-joint) under A, B under X; bind pose vs pose differ in A's rotation and B's translation
const A_BIND: Local = { t: [0.2, 0.1, 0] };
const A_POSE: Local = { t: [0.2, 0.1, 0], r: qz(25) };
const X_LOCAL: Local = { t: [-0.15, 0.12, 0], r: qz(30), s: [1.3, 0.8, 1] };
const B_BIND: Local = { t: [0.1, -0.2, 0] };
const B_POSE: Local = { t: [0.16, -0.2, 0], r: qz(-20) };

function buildChildFirst(cell: CellBuilder): void {
  const doc = cell.scene.doc;
  addXPlate(cell);
  const R = doc.push("nodes", { name: "skin.skeleton", ...trsOf(SKEL), children: [] as number[] });
  const A = doc.push("nodes", { name: "skin.jointA", ...trsOf(A_POSE), children: [] as number[] });
  const X = doc.push("nodes", { name: "skin.between", ...trsOf(X_LOCAL), children: [] as number[] });
  const B = doc.push("nodes", { name: "skin.jointB", ...trsOf(B_POSE) });
  doc.json.nodes[R].children = [A];
  doc.json.nodes[A].children = [X];
  doc.json.nodes[X].children = [B];
  cell.addChild(R);
  const org = mul(originMat(cell), localMat(SKEL));
  const chain = (a: Local, b: Local): Mat4 => mul(org, mul(localMat(a), mul(localMat(X_LOCAL), localMat(b))));
  const worldA = (l: Local): Mat4 => mul(org, localMat(l));
  // `joints` = [B, A]: JOINTS index 0 is B, index 1 is A
  const ibm = [invert(chain(A_BIND, B_BIND)), invert(worldA(A_BIND))];
  const N = [mul(chain(A_POSE, B_POSE), ibm[0]), mul(worldA(A_POSE), ibm[1])];
  const skin = doc.push("skins", {
    name: "skin", joints: [B, A], skeleton: R,
    inverseBindMatrices: doc.addAccessor({ bufferView: doc.addView(f32(ibm.flatMap((m) => m.map(clean)))), componentType: CT.f32, count: 2, type: "MAT4" })
  });
  const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
  const mesh = skinnedPlate(cell, "check.plate", N, target, [{ j: [1], w: [1] }, { j: [1, 0], w: [0.5, 0.5] }, { j: [0], w: [1] }, { j: [0, 1], w: [0.5, 0.5] }]);
  cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));
  addCheckMarker(cell);
}

const XA: [number, number] = [-0.22, 0.1];
const XB: [number, number] = [0.22, -0.1];
const XS = 0.4;
const W = 0.43;
function buildShared(cell: CellBuilder): void {
  const doc = cell.scene.doc;
  for (const [name, c] of [["x.plate.a", XA], ["x.plate.b", XB]] as const)
    cell.addQuad({ name, center: c, size: [XS, XS], layer: X_LAYER, material: { name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: X_TL });
  const poseJ: Local[] = [{ t: [0.2, 0.15, 0], r: qz(20) }, { t: [-0.2, 0.1, 0], r: qz(-25) }];
  const bindJ: Local[] = [{ t: [0.2, 0.15, 0] }, { t: [-0.2, 0.1, 0] }];
  const R = doc.push("nodes", { name: "skin.skeleton", ...trsOf(SKEL), children: [] as number[] });
  const J = poseJ.map((l, i) => doc.push("nodes", { name: `skin.joint${i}`, ...trsOf(l) }));
  doc.json.nodes[R].children = J;
  cell.addChild(R);
  const org = mul(originMat(cell), localMat(SKEL));
  const ibm = bindJ.map((l) => invert(mul(org, localMat(l))));
  const N = poseJ.map((l, i) => mul(mul(org, localMat(l)), ibm[i]));
  const skin = doc.push("skins", {
    name: "skin", joints: J, skeleton: R,
    inverseBindMatrices: doc.addAccessor({ bufferView: doc.addView(f32(ibm.flatMap((m) => m.map(clean)))), componentType: CT.f32, count: 2, type: "MAT4" })
  });
  const plate = (c: [number, number]) => corners(W, CHECK_Z, W).map((q) => [q[0] + c[0] + cell.origin[0], q[1] + c[1] + cell.origin[1], q[2]]);
  // two different meshes, different joint patterns, ONE skin
  const m1 = skinnedPlate(cell, "check.plate.a", N, plate(XA), [{ j: [0], w: [1] }, { j: [1], w: [1] }, { j: [1, 0], w: [0.5, 0.5] }, { j: [0, 1], w: [0.7, 0.3] }]);
  const m2 = skinnedPlate(cell, "check.plate.b", N, plate(XB), [{ j: [1], w: [1] }, { j: [0], w: [1] }, { j: [0, 1], w: [0.5, 0.5] }, { j: [1, 0], w: [0.7, 0.3] }]);
  cell.addRoot(doc.push("nodes", { name: "check.a", mesh: m1, skin }));
  cell.addRoot(doc.push("nodes", { name: "check.b", mesh: m2, skin }));
  const marker = (id: string, c: [number, number]) => cell.addMarker({ id, oracle: "occlude", box: cell.boxOf(c, [W, W], CHECK_LAYER), expected: "green", samplePoints: SAMPLES_128 });
  marker("check.a", XA);
  marker("check.b", XB);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const nodeNamed = (j: any, n: string): any => j.nodes.find((x: any) => x.name === n);
const is = (...cs: string[]) => (p: Params) => cs.includes(caseOf(p));

export const skinJoints: FeatureModule = registerFeature({
  id: "skin.joints",
  group: "Skin_Joints",
  summary: "Skin joint lists: joints listed child-first with a transformed non-joint node between two joints, and one skin shared by two meshes.",
  axes: [{ name: "case", values: CASES }],
  oracle: "occlude",
  covers: [
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "node.children", "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "behaviour.skinning-joint-matrices", "behaviour.skin-joints-arbitrary-order", "behaviour.skin-shared-meshes"
  ],
  coverWhere: {
    "node.children": { case: ["child-first"] },
    "behaviour.skin-joints-arbitrary-order": { case: ["child-first"] },
    "behaviour.skin-shared-meshes": { case: ["shared-skin"] }
  },
  build: (p, cell) => (caseOf(p) === "child-first" ? buildChildFirst(cell) : buildShared(cell)),
  mutants: [
    gmutant({
      id: "non-joint-node-transform-ignored", description: "Viewer builds a joint's world matrix from its joint ancestors only: the transform of the non-joint node between two joints is dropped",
      effective: is("child-first"),
      rewrite: (j, p) => is("child-first")(p) && ["translation", "rotation", "scale", "matrix"].forEach((k) => delete nodeNamed(j, "skin.between")[k])
    }),
    gmutant({
      id: "joints-sorted-by-node-index", description: "Viewer numbers the joints by node index (the hierarchy order) instead of the order of `skin.joints`: JOINTS_0 indices and the inverse bind matrices are matched to the wrong nodes",
      effective: is("child-first"),
      rewrite: (j, p) => is("child-first")(p) && j.skins.forEach((s: any) => s.joints.sort((a: number, b: number) => a - b))
    }),
    gmutant({
      id: "second-mesh-unskinned", description: "Viewer applies a skin shared by two meshes only to the first one: the second mesh is drawn rigidly",
      effective: is("shared-skin"), rewrite: (j, p) => is("shared-skin")(p) && delete nodeNamed(j, "check.b").skin
    }),
    gmutant({
      id: "shared-skin-uses-first-mesh-attributes", description: "Viewer keeps the skinning attributes (JOINTS_0 / WEIGHTS_0) of the first mesh that uses a skin for every mesh sharing it",
      effective: is("shared-skin"),
      rewrite: (j, p) => {
        if (!is("shared-skin")(p)) return;
        const pa = j.meshes[nodeNamed(j, "check.a").mesh].primitives[0].attributes;
        const pb = j.meshes[nodeNamed(j, "check.b").mesh].primitives[0].attributes;
        pb.JOINTS_0 = pa.JOINTS_0;
        pb.WEIGHTS_0 = pa.WEIGHTS_0;
      }
    }),
    gmutant({
      id: "ignores-skin", description: "Viewer ignores skins: the rigid meshes are drawn as authored (off their X plates)",
      effective: () => true,
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.skin)
    })
  ]
});
