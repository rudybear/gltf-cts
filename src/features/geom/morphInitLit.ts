/**
 * Mesh_MorphInitLit (mesh.morphInitLit, lit): "initialize from a single target" for the semantics that need lighting, NORMAL and TANGENT
 * (glTF-Sample-Assets issue #301, javagl's initializeFromMorphNormals* / initializeFromMorphTangents* / initializeFromDouble*).
 * Zero is not a legal NORMAL or TANGENT, so the original holds a unit-length NONSENSE value (lexaknyazev: "(1, 0, 0), or a negated
 * one") and one target holds the delta to the real value; weight 1 gives the real one (A' = A + W * delta, Specification.adoc l.1965).
 * SELF-VERIFYING: the plate is green only when its shading normal faces the harness's sun (see morphKit.ts: lit plate, occlusion 0,
 * ghost X emissive), so a wrong normal / tangent reads RED on the ghost strokes, not just "different".
 *
 * attribute=NORMAL   base NORMAL = -L (the sun direction negated, tilted 1.7 degrees so the half-way vector never vanishes): n.l = -1, black.
 *                    The target's NORMAL delta is L - base, so base + delta = L: n.l = 1, green.
 * attribute=TANGENT  NORMAL = N_PERP (perpendicular to L, tilted 64 degrees), a normal map with n_ts = (cos 35, sin 35, 0) so the world normal
 *                    is T cos + B sin (B = cross(N, T) * w, the bitangent rule of Specification.adoc l.1813). The base TANGENT is -T_C (rotated 1.7 degrees)
 *                    = L mirrored, n.l = -1; the target's TANGENT delta (VEC3: w is not morphed, l.1978-1983) brings it to T_C where the world
 *                    normal is exactly L.
 * weightsOn, weights as mesh.morphInit (mesh / node / both; w = 1, 0.5 with delta x2, 2 with delta x0.5, -1 with delta x-1).
 */
import { addCheckMarker } from "./common";
import {
  acc, addMorphMesh, B_C, litPlateMaterial, L_HAT, NTS, N_PERP, positions, STROKE_POINTS, T_C, vadd, vscale, vsub, vunit, WEIGHT_AXIS, WEIGHT_CASES,
  weightMutants, WEIGHTS_ON, type WeightCase, type WeightsOn
} from "./morphKit";
import { corners, cornerUvs, CHECK_SIZE, CHECK_Z, FULL } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const EPS = 0.03;
/** Base NORMAL: -L with a small turn, so that the half-way value (weight 0.5 of a unit delta) never has zero length. */
export const BASE_NORMAL = vunit(vadd(vscale(L_HAT, -1), vscale(B_C, EPS)));
/** Base TANGENT xyz: -T_C with a small turn. */
export const BASE_TANGENT = vunit(vadd(vscale(T_C, -1), vscale(B_C, EPS)));

export const morphInitLit: FeatureModule = registerFeature({
  id: "mesh.morphInitLit",
  group: "Mesh_MorphInitLit",
  summary:
    "Initialize from a single morph target for NORMAL and TANGENT: a unit-length nonsense original, one target with the delta to the real value; lit, green only when the shading normal faces the sun. Weights on mesh / node / both and 1, 0.5, 2, -1.",
  axes: [{ name: "attribute", values: ["NORMAL", "TANGENT"] }, { name: "weightsOn", values: [...WEIGHTS_ON] }, WEIGHT_AXIS],
  oracle: "reveal",
  lighting: "lit",
  sheet: false,
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=NORMAL",
    "mesh.primitive.targets=TANGENT",
    "mesh.primitive.attributes=NORMAL",
    "mesh.primitive.attributes=TANGENT",
    "mesh.weights",
    "node.weights",
    "behaviour.node-weights-override-mesh-weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-weights-unclamped",
    "behaviour.morph-initialize-from-target",
    "behaviour.morph-normals-applied"
  ],
  coverWhere: {
    "mesh.primitive.targets=NORMAL": { attribute: ["NORMAL"] },
    "mesh.primitive.targets=TANGENT": { attribute: ["TANGENT"] },
    "mesh.primitive.attributes=NORMAL": { attribute: ["NORMAL"] },
    "mesh.primitive.attributes=TANGENT": { attribute: ["TANGENT"] },
    "mesh.weights": { weightsOn: ["mesh", "both"] },
    "node.weights": { weightsOn: ["node", "both"] },
    "behaviour.node-weights-override-mesh-weights": { weightsOn: ["both"] },
    "behaviour.morph-weights-unclamped": { weights: ["half", "over", "neg"] },
    "behaviour.morph-normals-applied": { attribute: ["NORMAL"] }
  },
  coverNotes: { "mesh.primitive.targets=TANGENT": "spec: SHOULD support morphing POSITION, NORMAL and TANGENT; MAY ignore the rest (l.1939)" },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const { k, w } = WEIGHT_CASES[p.weights as WeightCase];
    const tangent = p.attribute === "TANGENT";
    const q = corners(CHECK_SIZE, CHECK_Z);
    const attributes: Record<string, number> = {
      POSITION: positions(doc, q),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(FULL).flat())
    };
    const target: Record<string, number> = {};
    const four = (v: number[]) => [0, 1, 2, 3].map(() => v);
    if (!tangent) {
      attributes.NORMAL = acc(doc, four(BASE_NORMAL));
      target.NORMAL = acc(doc, four(vscale(vsub(L_HAT, BASE_NORMAL), k)));
    } else {
      attributes.NORMAL = acc(doc, four(N_PERP));
      attributes.TANGENT = acc(doc, four([...BASE_TANGENT, 1]));
      target.TANGENT = acc(doc, four(vscale(vsub(T_C, BASE_TANGENT), k)));
    }
    const material = litPlateMaterial(cell, "lit", tangent ? NTS : undefined);
    addMorphMesh(cell, "check.plate", { attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4, targets: [target] }, [w], p.weightsOn as WeightsOn);
    addCheckMarker(cell, { samples: STROKE_POINTS, oracle: "reveal" });
  },
  mutants: weightMutants({
    clamp: (p) => p.weights === "over" || p.weights === "neg",
    down: (p) => p.weights === "half"
    // snapping 0.5 up applies the delta twice: base + 2 * (L - base) = 2L - base, which normalises to L again: not visible
  })
});
