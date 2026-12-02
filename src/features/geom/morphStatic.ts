/**
 * Mesh_Morph static (mesh.morphStatic): default morph weights, no animation.
 *
 * attribute=POSITION    the plate's base positions are a tiny (BASE_E) square in its bottom-left corner, so without
 *                       morphing nearly all of the X stays visible; the targets' POSITION deltas (one target: all
 *                       four corners; two targets: the x extents then the y extents) grow it into the ✓ plate
 *                       when the default weights (all 1) are applied. The base is deliberately NOT degenerate:
 *                       an all-zero base is legal but zero-area triangles break tangent generation in some
 *                       renderers (the Khronos Sample Renderer traps in its wasm MikkTSpace), which would test
 *                       that edge case instead of morph weights.
 * attribute=TEXCOORD_0  positions are the full plate; base UVs sit on an X tile, the targets' TEXCOORD_0 deltas
 *                       (one: both axes; two: u then v) move them onto the check tile.
 * weightsOn             mesh: mesh.weights = all 1. node: node.weights = all 1 (mesh has none, so a viewer that
 *                       reads only mesh.weights applies zero). both: mesh.weights = all 0 (conflict, would leave
 *                       the X visible) and node.weights = all 1; the node's weights override the mesh's.
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import {
  addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, CHECK_SIZE, CHECK_Z, corners, cornerUvs, mutant, normalsZ, X_TR
} from "./common";
import { registerFeature } from "../registry";

/** Side of the non-degenerate base plate for POSITION morphs (local units, bottom-left corner of the ✓ plate). */
const BASE_E = 0.04;
import type { FeatureModule } from "../types";

export const morphStatic: FeatureModule = registerFeature({
  id: "mesh.morphStatic",
  group: "Mesh_Morph",
  summary: "Static morph targets: default weights on mesh vs node (node overrides mesh), one or two targets, on POSITION or TEXCOORD_0.",
  axes: [
    { name: "weightsOn", values: ["mesh", "node", "both"] },
    { name: "targets", values: [1, 2] },
    { name: "attribute", values: ["POSITION", "TEXCOORD_0"] }
  ],
  oracle: "occlude",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=POSITION",
    "mesh.primitive.targets=TEXCOORD_0",
    "mesh.weights",
    "node.weights",
    "behaviour.node-weights-override-mesh-weights",
    "behaviour.morph-weighted-sum"
  ],
  coverWhere: {
    "mesh.primitive.targets=POSITION": { attribute: ["POSITION"] },
    "mesh.primitive.targets=TEXCOORD_0": { attribute: ["TEXCOORD_0"] },
    "mesh.weights": { weightsOn: ["mesh", "both"] },
    "node.weights": { weightsOn: ["node", "both"] },
    "behaviour.node-weights-override-mesh-weights": { weightsOn: ["both"] },
    "behaviour.morph-weighted-sum": { targets: ["2"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const nt = p.targets as number;
    const pos = p.attribute === "POSITION";
    const W = CHECK_SIZE;
    const attributes: Record<string, number> = {};
    const targets: Record<string, number>[] = [];
    const delta = (rows: number[][], type: "VEC2" | "VEC3") =>
      doc.addAccessor({
        bufferView: doc.addView(f32(rows.flat()), { target: 34962 }),
        componentType: CT.f32,
        count: 4,
        type,
        ...(type === "VEC3" ? bounds(rows) : {}) // POSITION targets need min/max too
      });
    let nodeT: [number, number, number] | undefined;
    if (pos) {
      // local corners [0,W]^2, node centres it
      const E = BASE_E;
      const base = [[0, 0, 0], [E, 0, 0], [E, E, 0], [0, E, 0]];
      const local = [[0, 0, 0], [W, 0, 0], [W, W, 0], [0, W, 0]];
      const zero = [0, 0, 0];
      const g = W - E;
      const bb = bounds(base);
      attributes.POSITION = doc.addPositions(base.flat(), bb.min, bb.max);
      if (nt === 1) targets.push({ POSITION: delta(local.map((c, i) => c.map((v, k) => v - base[i][k])), "VEC3") });
      else {
        targets.push({ POSITION: delta([zero, [g, 0, 0], [g, 0, 0], zero], "VEC3") });
        targets.push({ POSITION: delta([zero, zero, [0, g, 0], [0, g, 0]], "VEC3") });
      }
      attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_BL).flat());
      nodeT = [-W / 2, -W / 2, CHECK_Z];
    } else {
      const q = corners();
      const b = bounds(q);
      attributes.POSITION = doc.addPositions(q.flat(), b.min, b.max);
      attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(X_TR).flat());
      // per-vertex delta from the X tile corner to the check tile corner (windows are inset, so not a constant shift)
      const from = cornerUvs(X_TR);
      const to = cornerUvs(CHECK_BL);
      const dd = to.map((t, i) => [t[0] - from[i][0], t[1] - from[i][1]]);
      if (nt === 1) targets.push({ TEXCOORD_0: delta(dd, "VEC2") });
      else targets.push({ TEXCOORD_0: delta(dd.map(([du]) => [du, 0]), "VEC2") }, { TEXCOORD_0: delta(dd.map(([, dv]) => [0, dv]), "VEC2") });
    }
    attributes.NORMAL = normalsZ(doc, 4);
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const ones = new Array(nt).fill(1);
    const zeros = new Array(nt).fill(0);
    const mesh: Record<string, unknown> = {
      name: "check.plate",
      primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4, targets }]
    };
    if (p.weightsOn === "mesh") mesh.weights = ones;
    if (p.weightsOn === "both") mesh.weights = zeros;
    const meshIdx = doc.push("meshes", mesh);
    const node = cell.scene.node({ name: "check.plate", mesh: meshIdx, translation: nodeT });
    if (p.weightsOn !== "mesh") doc.json.nodes[node].weights = ones;
    cell.addChild(node);
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "ignores-morph-targets",
      description: "Viewer ignores morph targets (draws the base mesh)",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-node-weights",
      description: "Viewer ignores node.weights (uses mesh.weights, or zeros)",
      effective: (p) => p.weightsOn !== "mesh",
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-mesh-weights",
      description: "Viewer ignores mesh.weights (uses node.weights, or zeros)",
      effective: (p) => p.weightsOn === "mesh",
      rewrite: (j) => j.meshes.forEach((m: any) => delete m.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "mesh-weights-override-node",
      description: "Viewer lets mesh.weights win over node.weights (the opposite of the spec)",
      effective: (p) => p.weightsOn === "both",
      rewrite: (j) => j.nodes.forEach((n: any) => n.mesh !== undefined && j.meshes[n.mesh].weights && delete n.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "first-target-only",
      description: "Viewer applies only the first morph target",
      effective: (p) => p.targets === 2,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets && (pr.targets = pr.targets.slice(0, 1)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
