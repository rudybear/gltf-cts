/**
 * Mesh_MorphInit (mesh.morphInit): "initialize from a single target" (KhronosGroup/glTF-Sample-Assets issue #301, javagl's
 * initializeFromMorph{Positions,TexCoords,Colors}{MeshWeights,NodeWeights,NodeWeightsOverrideMeshWeights} and
 * initializeFromDouble* assets). The original attribute values are ZEROS and ONE morph target holds the values that must appear:
 * the result has to be as if they were stored in the primitive itself (A' = A + W * delta, Specification.adoc l.1961-1966).
 * NORMAL and TANGENT cannot start from zero (a zero vector is invalid) and need lighting: see morphInitLit.ts.
 *
 * attribute=POSITION    all four base positions are (0, 0, 0): an all-zero, fully degenerate primitive (lexaknyazev, issue #301: viewers that
 *                       glitch on it have a bug; our camera is fixed, so fitting the view is no excuse). The target holds the ✓ plate's
 *                       corners. Ignoring the target draws nothing, so the red X plate shows. morphStatic.ts keeps its non-degenerate base.
 *                       (An over-applied delta grows the plate to twice its size: it still covers the X, but the ✓ art no longer sits at the sample points.)
 * attribute=POSITION_OFFSET  as POSITION, but the plate's local frame is offset by 0.9 (the node sits at x = -0.9, left of the cell and outside the camera
 *                       view): the base primitive's bounds (a point) are not in view, only the morphed positions are. A viewer that culls or
 *                       fits by the BASE bounds (Babylon.js frustum-culls by the unmorphed bounding box) draws nothing. One cell only (unit
 *                       weights on the mesh). The reading with the target applied covers the X exactly as POSITION does.
 * attribute=TEXCOORD_0  full static plate; the base UVs are all (0, 0) (the top-left texel of the atlas: an X tile frame, red), the target
 *                       holds the UV window of the ✓ tile. A weight clamped / snapped / ignored lands on an X tile (or clamps to the atlas edge).
 * attribute=COLOR_0     COLOR_0 (VEC3) is all zero, the target holds (0, 1, 1). The material is baseColorFactor (1, 1, 0.1) with emissive
 *                       (0.25, 0, 0): vertex colour (0, 1, 1) gives green (137, 255, 89), vertex colour 0 gives a dark red (137, 0, 0): RED, so
 *                       a viewer that fails to apply the target shows red, not just black (the Khronos Sample Renderer adds a 0.04 specular floor
 *                       from its white environment: (148, 56, 56) is still red).
 * weightsOn             mesh / node (mesh has none) / both (mesh.weights = 0 conflicts, node.weights wins, l.2204): checked for POSITION and,
 *                       separately, for the other semantics because positions may be evaluated elsewhere (bounds) than the other attributes.
 * weights               unit (delta, w=1), half (delta x2, w=0.5), over (delta x0.5, w=2), neg (delta x-1, w=-1): all four reach the same
 *                       final values, so a viewer that clamps to [0, 1], snaps to {0, 1} or ignores the sign shows the wrong state.
 */
import { materialIndex } from "../../cell/materialQuad";
import {
  addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, CHECK_BL, CHECK_Z, CHECK_SIZE, corners, cornerUvs, mutant, normalsZ, SAMPLES_128
} from "./common";
import { acc, addMorphMesh, positions, WEIGHT_AXIS, WEIGHT_CASES, weightMutants, WEIGHTS_ON, zeros, type WeightCase, type WeightsOn } from "./morphKit";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const ATTRS = ["POSITION", "POSITION_OFFSET", "TEXCOORD_0", "COLOR_0"] as const;
/** POSITION_OFFSET: the degenerate base sits at the node origin, 0.9 left of the cell, OUTSIDE the camera view (the target brings the plate into view). */
const CX = 0.9;
const IDX = [0, 1, 2, 0, 2, 3];
const COLOR_FRACS = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];
export const COLOR_TARGET = [0, 1, 1];

export const morphInit: FeatureModule = registerFeature({
  id: "mesh.morphInit",
  group: "Mesh_MorphInit",
  summary:
    "Initialize from a single morph target: all-zero POSITION / TEXCOORD_0 / COLOR_0 originals, one target with the real values; weights on mesh / node / both, and weights 1, 0.5 (delta x2), 2 (delta x0.5), -1 (delta x-1).",
  axes: [
    { name: "attribute", values: [...ATTRS] },
    { name: "weightsOn", values: [...WEIGHTS_ON] },
    WEIGHT_AXIS
  ],
  valid: (p) => (p.attribute === "POSITION_OFFSET" && (p.weights !== "unit" || p.weightsOn !== "mesh") ? "the offset-base cell exists once (unit weights on the mesh)" : true),
  oracle: "occlude",
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=POSITION",
    "mesh.primitive.targets=TEXCOORD_0",
    "mesh.primitive.targets=COLOR_0",
    "mesh.weights",
    "node.weights",
    "behaviour.node-weights-override-mesh-weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-weights-unclamped",
    "behaviour.morph-initialize-from-target"
  ],
  coverWhere: {
    "mesh.primitive.targets=POSITION": { attribute: ["POSITION", "POSITION_OFFSET"] },
    "mesh.primitive.targets=TEXCOORD_0": { attribute: ["TEXCOORD_0"] },
    "mesh.primitive.targets=COLOR_0": { attribute: ["COLOR_0"] },
    "mesh.weights": { weightsOn: ["mesh", "both"] },
    "node.weights": { weightsOn: ["node", "both"] },
    "behaviour.node-weights-override-mesh-weights": { weightsOn: ["both"] },
    "behaviour.morph-weights-unclamped": { weights: ["half", "over", "neg"] }
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const { k, w } = WEIGHT_CASES[p.weights as WeightCase];
    const attribute = p.attribute as (typeof ATTRS)[number];
    const q = corners(CHECK_SIZE, CHECK_Z);
    const attributes: Record<string, number> = {};
    const target: Record<string, number> = {};
    let material: number;
    let translation: [number, number, number] | undefined;
    if (attribute === "POSITION" || attribute === "POSITION_OFFSET") {
      addXPlate(cell);
      const dx = attribute === "POSITION_OFFSET" ? CX : 0;
      attributes.POSITION = positions(doc, zeros(4, 3));
      target.POSITION = positions(doc, q.map((r) => [(r[0] + dx) * k, r[1] * k, r[2] * k]));
      attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(CHECK_BL).flat());
      if (dx) translation = [-dx, 0, 0];
      material = atlasMaterial(cell, ATLAS_BL);
    } else if (attribute === "TEXCOORD_0") {
      addXPlate(cell);
      attributes.POSITION = positions(doc, q);
      attributes.TEXCOORD_0 = doc.addTexCoords(new Array(8).fill(0));
      target.TEXCOORD_0 = acc(doc, cornerUvs(CHECK_BL).map((r) => r.map((x) => x * k)));
      material = atlasMaterial(cell, ATLAS_BL);
    } else {
      attributes.POSITION = positions(doc, q);
      attributes.COLOR_0 = doc.addFloats(new Array(12).fill(0), "VEC3");
      target.COLOR_0 = acc(doc, Array.from({ length: 4 }, () => COLOR_TARGET.map((x) => x * k)));
      material = materialIndex(cell.scene, { name: "color", baseColorFactor: [1, 1, 0.1, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0.25, 0, 0] });
    }
    attributes.NORMAL = normalsZ(doc, 4);
    addMorphMesh(cell, "check.plate", { attributes, indices: doc.addIndices16(IDX), material, mode: 4, targets: [target] }, [w], p.weightsOn as WeightsOn, translation);
    addCheckMarker(cell, attribute === "COLOR_0" ? { samples: COLOR_FRACS, oracle: "subtractive" } : { samples: SAMPLES_128 });
  },
  mutants: [
    ...weightMutants({
      clamp: (p) => p.weights === "over" || p.weights === "neg",
      down: (p) => p.weights === "half",
      // an over-applied colour (0, 2, 2) clamps to (0, 1, 1): the same green; an over-sized plate (or UV window) puts the ✓ art's sample points elsewhere
      up: (p) => p.weights === "half" && p.attribute !== "COLOR_0"
    }),
    mutant({
      id: "culls-by-base-bounds", description: "Viewer frustum-culls the morphed mesh by the bounds of its BASE positions (a point outside the view): nothing is drawn",
      effective: (p) => p.attribute === "POSITION_OFFSET",
      rewrite: (j, p) => p.attribute === "POSITION_OFFSET" && j.nodes.forEach((n: any) => n.name === "check.plate" && delete n.mesh) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-negative-weights", description: "Viewer drops negative morph weights (treats them as 0)",
      effective: (p) => p.weights === "neg",
      rewrite: (j) => { for (const m of j.meshes) if (m.weights) m.weights = m.weights.map((x: number) => Math.max(0, x)); for (const n of j.nodes) if (n.weights) n.weights = n.weights.map((x: number) => Math.max(0, x)); } // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
