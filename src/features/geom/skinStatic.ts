/**
 * Skin_Static (skin.static): the bind pose of a skinned mesh.
 *
 * Skin matrix of a joint is N_j = world(joint_j) * inverseBindMatrix_j. The plate's vertices are authored as the
 * inverse image of the world-space ✓ square under each vertex's weighted skin matrix, so the plate lands over the
 * red X only if joint transforms, inverse bind matrices, weights and joint indices are all applied. A viewer that
 * ignores skinning draws the rigid mesh, which sits off to the side.
 *
 * The skinned mesh node is a scene root with an identity transform (the spec says its own transform is ignored,
 * but gltf-validator warns on any local transform or non-root placement, and the suite must validate warning-free).
 * Joints hang under a skeleton root with its own non-identity transform; `skeleton` points at it (set) or is omitted.
 * Two joints: BL is weighted fully to joint 0, BR and TR to joint 1, TL half and half.
 */
import { f32, u16, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { clean, invert, mul, rotation, scaling, transformPoint, translation, type Mat4 } from "../../oracle/mat4";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs, mutant } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";

const R90: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const SKEL_T: [number, number, number] = [0.1, -0.05, 0];
const J_LOCAL: { t: [number, number, number]; r?: [number, number, number, number] }[] = [{ t: [0.25, 0.15, 0] }, { t: [-0.2, 0.1, 0], r: R90 }];
const IBM: Mat4[] = [translation([-0.1, 0.05, 0]), scaling([1.25, 0.8, 1])];

export const skinStatic: FeatureModule = registerFeature({
  id: "skin.static",
  group: "Skin_Static",
  summary: "Skinning in bind pose: 1 or 2 joints, inverseBindMatrices present/absent, skeleton set/unset, JOINTS_0 ubyte/ushort.",
  axes: [
    { name: "joints", values: [1, 2] },
    { name: "ibm", values: ["present", "absent"] },
    { name: "skeleton", values: ["set", "unset"] },
    { name: "jointsType", values: ["u8", "u16"] }
  ],
  oracle: "occlude",
  covers: [
    "node.skin",
    "skin.joints",
    "skin.inverseBindMatrices",
    "skin.skeleton",
    "mesh.primitive.attributes=JOINTS_0",
    "mesh.primitive.attributes=WEIGHTS_0",
    "accessor.componentType=5121",
    "accessor.componentType=5123",
    "accessor.type=MAT4",
    "behaviour.skinning-joint-matrices"
  ],
  coverWhere: {
    "skin.inverseBindMatrices": { ibm: ["present"] },
    "skin.skeleton": { skeleton: ["set"] },
    "accessor.componentType=5121": { jointsType: ["u8"] },
    "accessor.componentType=5123": { jointsType: ["u16"] },
    "accessor.type=MAT4": { ibm: ["present"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const nj = p.joints as number;
    const hasIbm = p.ibm === "present";

    // nodes: skeleton root -> joints; the root sits under the cell node (so it carries the cell origin in a sheet)
    const skel = doc.push("nodes", { name: "skin.skeleton", translation: SKEL_T, children: [] as number[] });
    const jointNodes: number[] = [];
    for (let j = 0; j < nj; j++) {
      const n: Record<string, unknown> = { name: `skin.joint${j}`, translation: J_LOCAL[j].t };
      if (J_LOCAL[j].r) n.rotation = J_LOCAL[j].r;
      jointNodes.push(doc.push("nodes", n));
    }
    doc.json.nodes[skel].children = jointNodes;
    cell.addChild(skel);

    // N_j = world(joint) * ibm, world = cell origin * skeleton * joint local
    const world = (j: number): Mat4 => {
      const l = mul(translation(J_LOCAL[j].t), rotation(J_LOCAL[j].r ?? [0, 0, 0, 1]));
      return mul(translation([cell.origin[0], cell.origin[1], 0]), mul(translation(SKEL_T), l));
    };
    const N = Array.from({ length: nj }, (_, j) => mul(world(j), hasIbm ? IBM[j] : translation([0, 0, 0])));

    // per vertex (BL, BR, TR, TL): joint ids / weights
    const vj: number[][] = nj === 1 ? [[0], [0], [0], [0]] : [[0], [1], [1], [0, 1]];
    const vw: number[][] = nj === 1 ? [[1], [1], [1], [1]] : [[1], [1], [1], [0.5, 0.5]];
    const target = corners().map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
    const local = target.map((c, i) => {
      const S = new Array<number>(16).fill(0);
      vj[i].forEach((j, k) => N[j].forEach((x, m) => (S[m] += vw[i][k] * x)));
      return transformPoint(invert(S), c).map((x) => Math.fround(clean(x)));
    });
    const b = bounds(local);
    const attributes: Record<string, number> = { POSITION: doc.addPositions(local.flat(), b.min, b.max) };
    attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_TL).flat());
    const pad4 = (a: number[]) => [...a, 0, 0, 0, 0].slice(0, 4);
    const jb = vj.flatMap(pad4);
    const jview = doc.addView(p.jointsType === "u8" ? u8(jb) : u16(jb), { target: 34962 });
    attributes.JOINTS_0 = doc.addAccessor({ bufferView: jview, componentType: p.jointsType === "u8" ? CT.u8 : CT.u16, count: 4, type: "VEC4" });
    attributes.WEIGHTS_0 = doc.addFloats(vw.flatMap(pad4), "VEC4");
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);

    const skinDef: Record<string, unknown> = { name: "skin", joints: jointNodes };
    if (hasIbm) {
      const ibmView = doc.addView(f32(IBM.slice(0, nj).flatMap((m) => m.map(clean))));
      skinDef.inverseBindMatrices = doc.addAccessor({ bufferView: ibmView, componentType: CT.f32, count: nj, type: "MAT4" });
    }
    if (p.skeleton === "set") skinDef.skeleton = skel;
    const skin = doc.push("skins", skinDef);
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_TL), mode: 4 }]
    });
    // skinned mesh node: a scene root with an identity transform (validators warn about both a non-root
    // skinned mesh node and local transforms on it, so the "wrong transform trap" cannot be generated warning-free)
    const meshNode = doc.push("nodes", { name: "check.skinned", mesh, skin });
    cell.addRoot(meshNode);
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-skin",
      description: "Viewer ignores the skin and draws the rigid mesh as-is (its vertices are authored off to the side)",
      effective: () => true,
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (delete pr.attributes.JOINTS_0, delete pr.attributes.WEIGHTS_0))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    mutant({
      id: "ignores-inverseBindMatrices",
      description: "Viewer ignores skin.inverseBindMatrices (identity)",
      effective: (p) => p.ibm === "present",
      rewrite: (j) => j.skins.forEach((s: any) => delete s.inverseBindMatrices) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "joint-order-reversed",
      description: "Viewer maps JOINTS_0 indices onto skin.joints in reverse order",
      effective: (p) => p.joints === 2,
      rewrite: (j) => j.skins.forEach((s: any) => s.joints.reverse()) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "skeleton-root-as-origin",
      description: "Viewer expresses joint matrices relative to skin.skeleton, dropping the skeleton root's own transform",
      effective: (p) => p.skeleton === "set",
      evalOptions: { skeletonRelative: true }
    }),
    mutant({
      id: "joints-u16-read-as-u8",
      description: "Viewer reads UNSIGNED_SHORT JOINTS_0 as UNSIGNED_BYTE",
      effective: (p) => p.jointsType === "u16" && p.joints === 2,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.attributes.JOINTS_0 !== undefined && (j.accessors[pr.attributes.JOINTS_0].componentType = 5121))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
