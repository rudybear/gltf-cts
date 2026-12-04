/**
 * Node_Hierarchy (node.hierarchy): scene membership and the global transform of a node chain (gap-audit rows G15, G16, G19, G20, G21).
 * Specification.adoc line numbers are those of the local copy used by the audit.
 *
 *   orphan-leaf        l.786     a scene is its root nodes and their descendants: a node that NO scene references is not displayed. A decoy red X plate in
 *                                front of the check hangs in such a node.
 *   orphan-subtree     l.786     the same, one level down: the orphan root has a child that holds the decoy (descendants of an unreferenced node are not displayed)
 *   shear              l.878-982 the global transform is the PRODUCT of the local matrices; a non-uniformly scaled parent over a rotated child has shear and
 *                                is not a TRS. The plate is the inverse image of the world-space square under that matrix (as in node.transform).
 *   mirror-pair        l.2205    the winding follows the sign of the GLOBAL determinant: two mirrors in one chain (parent scale.x = -1, child scale.y = -1)
 *                                give det > 0, so a counter-clockwise plate stays front-facing
 *   mirror-triple      l.2205    three single-axis mirrors in three nodes: det < 0, the plate is wound clockwise on screen to be front-facing
 *   zero-scale         l.993     a node whose scale is zero on all three axes: implementations are FREE to skip drawing it and its descendants, and a drawn
 *                                one has no area. Either way the decoy red X plate in front of the check must not show, and the sibling check plate must be
 *                                unaffected (no NaN / singular-matrix fallout). Nothing here requires the zero-scaled node to be skipped.
 *   zero-scale-inherited  l.993  zero scale on a parent, a large non-zero scale on the child holding the decoy: the product is still all-zero
 *   precision-SHOULD  l.982     SHOULD (not MUST): matrices are computed in double precision. Parent translation +1e7, child -1e7 + 0.3: a float32 chain
 *                                loses the 0.3 (float32 has a spacing of 1 at 1e7) and the plate lands 0.3 away from its X. A failure is a QUALITY finding
 *                                against a SHOULD, not a conformance error.
 *
 * Mutants are baked JSON rewrites of what a broken viewer computes; the CPU evaluator (src/oracle/sceneEval.ts) proves correct = green and mutant = red.
 */
import { clean, det3, invert, mul, transformPoint, type Mat4 } from "../../oracle/mat4";
import { matrixToQuat } from "../../oracle/animation";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_SIZE, CHECK_TL, CHECK_Z, corners, cornerUvs, geomImage, NEAREST_CLAMP, X_TL } from "./common";
import { LAYER_DZ, type CellBuilder } from "../../cell/cell";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { gmutant, localMat, reverseCheckIndices, trsOf, type Local, type V3, type V4 } from "./skinCommon";

const X_RECT: [number, number] = [0.8, 0.5];
const CHECK_RECT: [number, number] = [0.86, 0.56];
const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const clean3 = (v: number[]) => v.map(clean) as V3;

export const CASES = ["orphan-leaf", "orphan-subtree", "shear", "mirror-pair", "mirror-triple", "zero-scale", "zero-scale-inherited", "precision-SHOULD"] as const;
type Case = (typeof CASES)[number];
const isChain = (c: Case) => c === "shear" || c === "mirror-pair" || c === "mirror-triple" || c === "precision-SHOULD";
const caseOf = (p: Params) => String(p.case) as Case;

const BIG = 1e7;
const OFF = 0.3;
/** Outermost-first local transforms of the plate chain (the last node carries the plate). */
export function chainOf(c: Case): Local[] {
  switch (c) {
    case "shear":
      return [{ s: [2, 0.5, 1] }, { t: [0.1, -0.05, 0.015], r: qz(35) }];
    case "mirror-pair":
      return [{ t: [0.1, 0.05, 0.005], s: [-1, 1, 1] }, { t: [0, 0, 0.01], r: qz(20), s: [1, -1, 1] }];
    case "mirror-triple":
      return [{ t: [0.1, 0.05, 0.005], s: [-1, 1, 1] }, { r: qz(30), s: [1, -1, 1] }, { t: [0, 0, 0.01], s: [1, 1, -1] }];
    case "precision-SHOULD":
      return [{ t: [BIG, 0, 0] }, { t: [-BIG + OFF, 0, 0] }];
    default:
      return [];
  }
}
const detSign = (l: Local): 1 | -1 => ((l.s ?? [1, 1, 1]).reduce((a, b) => a * b, 1) < 0 ? -1 : 1);
const product = (cs: Local[]): Mat4 => cs.map(localMat).reduce((a, b) => mul(a, b));
/** Sign of the global determinant of the chain (the rule's input). */
export const ruleSign = (p: Params): 1 | -1 => (det3(product(chainOf(caseOf(p)))) < 0 ? -1 : 1);

/** Rotation + scale + translation of a (possibly sheared) matrix as a viewer that stores a world TRS would keep them: scale = column lengths, rotation = Gram-Schmidt of the columns. */
function decomposeTrs(m: Mat4): Local {
  const c = [0, 1, 2].map((k) => [m[4 * k], m[4 * k + 1], m[4 * k + 2]]);
  const len = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a: number[], b: number[], k: number) => a.map((x, i) => x - k * b[i]);
  const e0 = c[0].map((x) => x / len(c[0]));
  const u1 = sub(c[1], e0, dot(c[1], e0));
  const e1 = u1.map((x) => x / len(u1));
  const e2 = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]];
  const rot: Mat4 = [e0[0], e0[1], e0[2], 0, e1[0], e1[1], e1[2], 0, e2[0], e2[1], e2[2], 0, 0, 0, 0, 1];
  return { t: [m[12], m[13], m[14]], r: matrixToQuat(rot) as V4, s: [len(c[0]), len(c[1]), len(c[2])] };
}

/** The chain of nodes (cell child -> leaf) with a plate that is the inverse image of the world-space target; returns nothing, the cell owns the nodes. */
function buildChain(cell: CellBuilder, comps: Local[], names: string[]): void {
  const doc = cell.scene.doc;
  const M = product(comps);
  const world = corners(CHECK_RECT[0], CHECK_Z, CHECK_RECT[1]);
  const local = world.map((c) => clean3(transformPoint(invert(M), c)).map(Math.fround) as V3);
  const b = bounds(local);
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(local.flat(), b.min, b.max),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat())
  };
  // world order BL BR TR TL is counter-clockwise; det < 0 reverses the rule, so the plate is wound clockwise on screen to be front-facing
  const indices = doc.addIndices16(det3(M) < 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_TL), mode: 4 }] });
  const ids = comps.map((c, i) => doc.push("nodes", { name: names[i], ...(i === comps.length - 1 ? { mesh } : {}), ...trsOf(c) }));
  ids.forEach((id, i) => i + 1 < ids.length && (doc.json.nodes[id].children = [ids[i + 1]]));
  cell.addChild(ids[0]);
}

/** A decoy red X plate in front of the check (layer 3), as a node that is NOT attached to the cell. Returns its mesh. */
const decoyMesh = (cell: CellBuilder): number => cell.scene.quadMesh("x.decoy", CHECK_SIZE, CHECK_SIZE, atlasMaterial(cell, ATLAS_TL), X_TL);

export const nodeHierarchy: FeatureModule = registerFeature({
  id: "node.hierarchy",
  group: "Node_Hierarchy",
  summary:
    "Scene membership and chained transforms: nodes no scene references are not shown; a scaled parent over a rotated child shears; two mirrors in one chain keep the winding (three flip it); zero-scaled nodes draw nothing and break nothing; SHOULD: a 1e7 translation pair composes in double precision.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "occlude",
  covers: [
    "scene.nodes", "node.children", "node.translation", "node.rotation", "node.scale", "node.mesh",
    "behaviour.scene-only-listed-node-trees", "behaviour.global-transform-shear", "behaviour.negative-determinant-winding", "behaviour.negative-determinant-chain-product",
    "behaviour.zero-scale-node-draws-nothing", "behaviour.transform-double-precision"
  ],
  coverWhere: {
    "scene.nodes": { case: ["orphan-leaf", "orphan-subtree"] },
    "node.children": { case: ["orphan-subtree", "shear", "mirror-pair", "mirror-triple", "zero-scale-inherited", "precision-SHOULD"] },
    "node.translation": { case: ["shear", "mirror-pair", "mirror-triple", "precision-SHOULD"] },
    "node.rotation": { case: ["shear", "mirror-pair", "mirror-triple"] },
    "node.scale": { case: ["shear", "mirror-pair", "mirror-triple", "zero-scale", "zero-scale-inherited"] },
    "node.mesh": "implicit",
    "behaviour.scene-only-listed-node-trees": { case: ["orphan-leaf", "orphan-subtree"] },
    "behaviour.global-transform-shear": { case: ["shear"] },
    "behaviour.negative-determinant-winding": { case: ["mirror-pair", "mirror-triple"] },
    "behaviour.negative-determinant-chain-product": { case: ["mirror-pair", "mirror-triple"] },
    "behaviour.zero-scale-node-draws-nothing": { case: ["zero-scale", "zero-scale-inherited"] },
    "behaviour.transform-double-precision": { case: ["precision-SHOULD"] }
  },
  coverNotes: {
    "behaviour.zero-scale-node-draws-nothing": "the spec lets a viewer skip zero-scaled nodes (MAY): the cell only requires that the decoy does not show and the sibling check is unaffected",
    "behaviour.transform-double-precision": "SHOULD, not MUST: a float32 composition shows a red X; report it as a quality finding"
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    const c = caseOf(p);
    if (isChain(c)) {
      addXPlate(cell, undefined, undefined, X_RECT);
      buildChain(cell, chainOf(c), chainOf(c).map((_, i, a) => (i === a.length - 1 ? "check.plate" : `xf${i + 1}`)));
      addCheckMarker(cell, { size: CHECK_RECT });
      return;
    }
    addXPlate(cell);
    cell.addQuad({ name: "check.plate", center: [0, 0], size: [CHECK_SIZE, CHECK_SIZE], layer: 2, material: { name: ATLAS_TL, image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: CHECK_TL });
    const front = 3 * LAYER_DZ;
    if (c === "orphan-leaf") {
      doc.push("nodes", { name: "x.orphan", mesh: decoyMesh(cell), translation: [cell.origin[0], cell.origin[1], front] });
    } else if (c === "orphan-subtree") {
      const kid = doc.push("nodes", { name: "x.orphan", mesh: decoyMesh(cell), translation: [0, 0, front] });
      doc.push("nodes", { name: "orphan.group", translation: [cell.origin[0], cell.origin[1], 0], children: [kid] });
    } else if (c === "zero-scale") {
      const kid = doc.push("nodes", { name: "x.zero", mesh: decoyMesh(cell), translation: [0, 0, front] });
      cell.addChild(doc.push("nodes", { name: "zero.scale", scale: [0, 0, 0], children: [kid] }));
    } else {
      // zero-scale-inherited: the child's own large scale does not bring the plate back
      const kid = doc.push("nodes", { name: "x.zero", mesh: decoyMesh(cell), translation: [0, 0, front], scale: [5, 5, 5] });
      cell.addChild(doc.push("nodes", { name: "zero.scale", scale: [0, 0, 0], children: [kid] }));
    }
    addCheckMarker(cell);
  },
  mutants: [
    gmutant({
      id: "renders-unreferenced-nodes",
      description: "Viewer instantiates every node of the file, also ones that no scene references",
      effective: (p) => caseOf(p).startsWith("orphan"),
      rewrite: (j) => {
        const child = new Set<number>(j.nodes.flatMap((n: any) => n.children ?? [])); // eslint-disable-line @typescript-eslint/no-explicit-any
        const inScene = new Set<number>(j.scenes.flatMap((s: any) => s.nodes)); // eslint-disable-line @typescript-eslint/no-explicit-any
        j.nodes.forEach((_: unknown, i: number) => !child.has(i) && !inScene.has(i) && j.scenes[0].nodes.push(i));
      }
    }),
    gmutant({
      id: "world-matrix-decomposed-to-trs",
      description: "Viewer keeps a world transform as translation / rotation / scale: the shear of a scaled parent over a rotated child is lost",
      effective: (p) => caseOf(p) === "shear",
      rewrite: (j) => {
        const M = product(chainOf("shear"));
        const [a, b] = ["xf1", "check.plate"].map((n) => j.nodes.find((x: any) => x.name === n)); // eslint-disable-line @typescript-eslint/no-explicit-any
        for (const k of ["translation", "rotation", "scale"]) (delete a[k], delete b[k]);
        Object.assign(a, trsOf(decomposeTrs(M)));
      }
    }),
    ...winding("winding-from-leaf-determinant", "Viewer reads the winding from the leaf node's own determinant only (the spec: the global one)", (cs) => detSign(cs[cs.length - 1])),
    ...winding("winding-from-root-determinant", "Viewer reads the winding from the outermost chain node's determinant only", (cs) => detSign(cs[0])),
    ...winding("winding-from-last-two-determinants", "Viewer multiplies the determinant signs of only the last two chain nodes", (cs) => (detSign(cs[cs.length - 1]) * (cs.length > 1 ? detSign(cs[cs.length - 2]) : 1)) as 1 | -1),
    ...winding("winding-flips-on-any-mirror", "Viewer reverses the winding once if ANY node of the chain has a negative scale (does not cancel mirror pairs)", (cs) => (cs.some((l) => detSign(l) < 0) ? -1 : 1)),
    ...winding("winding-never-flipped", "Viewer never reverses the winding (ignores the determinant rule)", () => 1),
    gmutant({
      id: "zero-scale-ignored",
      description: "Viewer ignores a zero scale (draws the node as if its scale were 1): the decoy red X plate under it shows",
      effective: (p) => caseOf(p).startsWith("zero-scale"),
      rewrite: (j) => j.nodes.filter((n: any) => n.name === "zero.scale").forEach((n: any) => (n.scale = [1, 1, 1])) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    gmutant({
      id: "float32-composition",
      description: "Viewer stores the local transforms in single precision before composing them (SHOULD be double): the 0.3 below the float32 spacing of 1e7 is lost",
      effective: (p) => caseOf(p) === "precision-SHOULD",
      rewrite: (j) => j.nodes.filter((n: any) => n.translation).forEach((n: any) => (n.translation = n.translation.map(Math.fround))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});

/** A winding mutant is baked: the plate renders with its index order reversed whenever the broken rule's sign differs from the spec's. */
function winding(id: string, description: string, broken: (cs: Local[]) => 1 | -1) {
  const differs = (p: Params) => (c => (c === "mirror-pair" || c === "mirror-triple") && broken(chainOf(c)) !== ruleSign(p))(caseOf(p));
  return [gmutant({ id, description, effective: differs, rewrite: (j, p) => differs(p) && reverseCheckIndices(j) })];
}
