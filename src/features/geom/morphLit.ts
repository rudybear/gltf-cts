/**
 * Mesh_MorphLit (mesh.morphLit, lit): morph target deltas on NORMAL and TANGENT, which only show under lighting
 * (Specification.adoc l.1926-1935: float32 VEC3 deltas; clients SHOULD support POSITION, NORMAL and TANGENT morphing).
 * Lit comparePair, left reference / right test, same flat quad:
 *   attribute=NORMAL   reference: static NORMAL n_t tilted 50 degrees toward -X (away from the sun). test: NORMAL (0,0,1) and one morph
 *                      target whose NORMAL delta is n_t - (0,0,1), default weight 1. A viewer that ignores the target (or its NORMAL
 *                      delta) shades the test swatch with the flat normal.
 *   attribute=TANGENT  reference: normalTexture (tilted along +bitangent) and explicit TANGENT (0,1,0,1) on a quad whose UVs run u along +Y,
 *                      test: the same with TANGENT (1,0,0,1) and a target whose TANGENT delta is (-1,1,0) (VEC3: handedness is not morphed).
 *                      Ignoring the delta leaves the tangent on +X, a clearly different shading (see lit.shading, tangent-assumed-x-axis).
 * The base meshes are the full non-degenerate plate. float32 deltas only: the spec table allows nothing else for these semantics.
 */
import type { CellBuilder } from "../../cell/cell";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { cross3, litIntensity, LIT_TOL, norm3, scale3, add3, type V3 } from "../../oracle/lit";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { NEAREST_CLAMP } from "../materialCommon";
import { mutant } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const HW = 0.215;
const QUAD: V3[] = [[-HW, -HW, 0], [HW, -HW, 0], [HW, HW, 0], [-HW, HW, 0]];
const N_T: V3 = norm3([-Math.sin((50 * Math.PI) / 180), 0, Math.cos((50 * Math.PI) / 180)]);
const TS: V3 = norm3([0, Math.sin((50 * Math.PI) / 180), Math.cos((50 * Math.PI) / 180)]); // tangent-space normal of the texture
const q8 = (x: number) => Math.round(x * 255);
const BASE: [number, number, number, number] = [0.9, 0.9, 0.9, 1];
// UVs of BL, BR, TR, TL: u runs along +Y, v along +X
const UVS: [number, number][] = [[0, 0], [0, 1], [1, 1], [1, 0]];
const SW_Y = 0.05;

interface MorphLitSim { attribute: "NORMAL" | "TANGENT" }

function swatch(cell: CellBuilder, name: string, x: number, o: { normal: V3; tangent?: number[]; morph?: { NORMAL?: number[][]; TANGENT?: number[][] }; textured: boolean }): void {
  const doc = cell.scene.doc;
  const mat: MatSpec = { name, baseColorFactor: BASE, metallicFactor: 0, roughnessFactor: 1 };
  if (o.textured)
    mat.normalTex = { img: { name: "normal_tex", image: new RGBAImage(8, 8, [q8((TS[0] + 1) / 2), q8((TS[1] + 1) / 2), q8((TS[2] + 1) / 2), 255]) }, sampler: NEAREST_CLAMP };
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(QUAD.flat(), [-HW, -HW, 0], [HW, HW, 0]),
    NORMAL: doc.addFloats(QUAD.flatMap(() => o.normal), "VEC3")
  };
  if (o.textured) attributes.TEXCOORD_0 = doc.addTexCoords(UVS.flat());
  if (o.tangent) attributes.TANGENT = doc.addFloats(QUAD.flatMap(() => o.tangent!), "VEC4");
  const prim: Record<string, unknown> = { attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: materialIndex(cell.scene, mat), mode: 4 };
  const mesh: Record<string, unknown> = { name, primitives: [prim] };
  if (o.morph) {
    const t: Record<string, number> = {};
    for (const [k, rows] of Object.entries(o.morph)) t[k] = doc.addFloats(rows.flat(), "VEC3");
    prim.targets = [t];
    mesh.weights = [1];
  }
  cell.addChild(cell.scene.node({ name, mesh: doc.push("meshes", mesh), translation: [x, SW_Y, 0.01] }));
}

/** Shading normal of the swatches under the viewer: base + weight * delta when the morph target is applied. */
export function morphLitNormals(attribute: "NORMAL" | "TANGENT", viewer: Params): { ref: V3; test: V3 } {
  const applied = !viewer.viewer; // the geom `mutant()` helper marks every broken viewer; both mutants here ignore the delta
  if (attribute === "NORMAL") return { ref: N_T, test: applied ? norm3(add3([0, 0, 1], scale3(add3(N_T, [0, 0, -1]), 1))) : [0, 0, 1] };
  const N: V3 = [0, 0, 1];
  const frame = (T: V3): V3 => add3(scale3(T, TS[0]), scale3(cross3(N, T), TS[1]), scale3(N, TS[2]));
  return { ref: norm3(frame([0, 1, 0])), test: norm3(frame(applied ? [0, 1, 0] : [1, 0, 0])) };
}

export const morphLit: FeatureModule = registerFeature({
  id: "mesh.morphLit",
  group: "Mesh_MorphLit",
  summary: "Lit comparePair: morph target NORMAL and TANGENT deltas (float32) must give the same shading as the equivalent static NORMAL / TANGENT.",
  axes: [{ name: "attribute", values: ["NORMAL", "TANGENT"] }],
  oracle: "comparePair",
  covers: ["mesh.primitive.targets", "mesh.primitive.targets=NORMAL", "mesh.primitive.targets=TANGENT", "behaviour.morph-weighted-sum", "mesh.weights", "mesh.primitive.attributes=NORMAL", "mesh.primitive.attributes=TANGENT"],
  coverWhere: {
    "mesh.primitive.targets=NORMAL": { attribute: ["NORMAL"] },
    "mesh.primitive.targets=TANGENT": { attribute: ["TANGENT"] },
    "mesh.primitive.attributes=TANGENT": { attribute: ["TANGENT"] }
  },
  coverNotes: { "mesh.primitive.targets=TANGENT": "spec: SHOULD support morphing POSITION, NORMAL and TANGENT; MAY ignore the rest (l.1939); lit pair only" },
  golden: true,
  lighting: "lit",
  mutants: [
    mutant({
      id: "ignores-morph-targets", description: "Viewer ignores morph targets (shades the base NORMAL / TANGENT)",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.name === "test" && m.primitives.forEach((pr: any) => delete pr.targets)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-normal-and-tangent-deltas", description: "Viewer applies POSITION / TEXCOORD / COLOR morph deltas only, not NORMAL / TANGENT",
      effective: () => true,
      rewrite: (j) => j.meshes.forEach((m: any) => m.name === "test" && m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { delete t.NORMAL; delete t.TANGENT; }))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ],
  build(p: Params, cell) {
    const attribute = p.attribute as MorphLitSim["attribute"];
    if (attribute === "NORMAL") {
      const delta = QUAD.map(() => [N_T[0], N_T[1], N_T[2] - 1]);
      swatch(cell, "reference", -0.235, { normal: N_T, textured: false });
      swatch(cell, "test", 0.235, { normal: [0, 0, 1], morph: { NORMAL: delta }, textured: false });
    } else {
      swatch(cell, "reference", -0.235, { normal: [0, 0, 1], tangent: [0, 1, 0, 1], textured: true });
      swatch(cell, "test", 0.235, { normal: [0, 0, 1], tangent: [1, 0, 0, 1], morph: { TANGENT: QUAD.map(() => [-1, 1, 0]) }, textured: true });
    }
    const box = (x: number) => cell.boxOf([x, SW_Y], [0.43, 0.43], 1);
    cell.addMarker({ id: "reference", oracle: "comparePair", box: box(-0.235), expected: "green" });
    cell.addMarker({ id: "test", oracle: "comparePair", pairWith: "reference", box: box(0.235), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { attribute } satisfies MorphLitSim });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => {
      if (!m.sim) return ["green"] as Colour[];
      const n = morphLitNormals((m.sim as MorphLitSim).attribute, viewer);
      return [Math.abs(litIntensity(n.ref) - litIntensity(n.test)) <= LIT_TOL ? "green" : "red"] as Colour[];
    });
  }
});
