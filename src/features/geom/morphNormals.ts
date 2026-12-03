/**
 * Mesh_MorphNormals (mesh.morphNormals, lit): the normals rules of "Applying Morph Data" (glTF-Sample-Assets issue #301: javagl's
 * normalsTestWithPositionsAndNormalsMorphed / ...PositionsMorphed / ...NormalsMorphed / ...PositionsOnly, and lexaknyazev's "tangents without
 * asset-provided normals must always be ignored"). SELF-VERIFYING, not comparePair: every plate is the lit plate of morphKit.ts, green only when
 * its shading normal faces the harness's sun L (occlusion 0 removes the ambient, so a normal facing away leaves the ghost X strokes RED), and
 * every case is built so that the spec reading gives n.l about 0.9 and the wrong reading n.l about 0 (or at least below 0.3). Plate 0.5 x 0.5
 * with its red X plate under the place where the plate belongs in the morphed state, default weights [1] on the mesh.
 *   a posNormal       base POSITION + NORMAL (a nonsense -L), ONE target with POSITION (the plate moves by +0.2) and NORMAL deltas: both are applied.
 *                     Ignoring either leaves the X showing or the plate dark. (Specification.adoc l.1961-1966)
 *   b posOnly         base NORMAL = L (intact), the target has POSITION deltas ONLY that move the plate by +0.2 and TILT it by 64 degrees about its
 *                     centre (z deltas, invisible in the front view; its geometric normal N_PERP is perpendicular to L): "if the primitive does specify
 *                     normals but a morph target does not provide deltas for them, the normal vectors remain intact" (l.1992). A viewer that
 *                     recomputes normals from the morphed geometry shades with N_PERP: n.l = 0, RED.
 *   c normalOnly      base NORMAL nonsense -L, the target has NORMAL deltas ONLY: normals are updated, the positions must stay (a viewer that
 *                     reads the delta as a position, or fills missing POSITION with garbage, moves the plate away).
 *   d noNormals       NO normals anywhere: implicit flat normals at every state "adjusted for the vertex position deltas" (l.1990). The plate is tilted
 *                     by 64 degrees at rest (flat normal N_PERP, perpendicular to L) and the target tilts it to face the sun (flat normal L): the morphed
 *                     state is bright; a viewer that keeps the flat normals of the REST pose reads RED.
 *   e tangentsIgnored NO NORMAL, but TANGENT (a garbage tangent, -T_C) and a garbage TANGENT delta, a normalTexture whose tangent-space normal
 *                     (cos 35, sin 35, 0) maps to L only with the GENERATED tangent T_C: "the provided tangents are ignored in this case" (l.1801) and
 *                     "the provided tangent deltas are ignored" (l.1994). The plate is the 64 degree tilted plane (flat normal N_PERP). A viewer that
 *                     uses the provided tangent (with or without its delta) turns the world normal to -L: RED. The ghost texture is on TEXCOORD_1
 *                     (TEXCOORD_0 is the plate's UV chosen so that dP/du is exactly T_C).
 *   f keyOrder        two plates in one asset that differ only in the key order of their morph target: see buildKeyOrder.
 * The tilted planes keep the plate's silhouette (z deltas only); the plate floats at z = 0.75 +- 0.73 above the cell.
 */
import { LAYER_DZ, type CellBuilder } from "../../cell/cell";
import type { Box } from "../../oracle/types";
import { ATLAS_TL, CHECK_Z, cornerUvs, FULL, geomImage, mutant, NEAREST_CLAMP, X_LAYER, X_TL } from "./common";
import {
  acc, B_C, L_HAT, litPlateMaterial, NTS, N_PERP, planeZ, positions, STROKE_POINTS, T_C, vadd, vscale, vsub, vunit
} from "./morphKit";
import { Bin } from "../anim/mutants";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

const H = 0.25;
const Z0 = 0.75;
const REST_X = -0.1;
const SHIFT = 0.2;
const DARK = vunit(vadd(vscale(L_HAT, -1), vscale(B_C, 0.03)));
const CASES = ["posNormal", "posOnly", "normalOnly", "noNormals", "tangentsIgnored", "keyOrder"] as const;
type Case = (typeof CASES)[number];
const flatZ = (): number => CHECK_Z;
const highZ = (): number => Z0;
const zPerp = planeZ(N_PERP, Z0);
const zLit = planeZ(L_HAT, Z0);
const quad = (cx: number, z: (dx: number, dy: number) => number): number[][] =>
  [[-H, -H], [H, -H], [H, H], [-H, H]].map(([dx, dy]) => [cx + dx, dy, z(dx, dy)]);
const four = (v: number[]): number[][] => [0, 1, 2, 3].map(() => v);
const rowsSub = (a: number[][], b: number[][]): number[][] => a.map((r, i) => vsub(r, b[i]));

/** UV (u, v) as an affine function of the plate's xy such that dP/du = T_C and -dP/dv = B_C = cross(N, T_C) on the N_PERP plane (the generated tangent frame is then exactly T_C, B_C, N_PERP). */
function tangentUvs(rows: number[][]): number[][] {
  const t = [T_C[0], T_C[1]];
  const b = [-B_C[0], -B_C[1]];
  // columns of the inverse mapping: d(xy)/du = t, d(xy)/dv = b
  const det = t[0] * b[1] - b[0] * t[1];
  const m = [[b[1] / det, -b[0] / det], [-t[1] / det, t[0] / det]]; // [[du/dx, du/dy], [dv/dx, dv/dy]]
  return rows.map((r) => [0.5 + m[0][0] * r[0] + m[0][1] * r[1], 0.5 + m[1][0] * r[0] + m[1][1] * r[1]]);
}

/**
 * case=keyOrder: TWO plates in one asset, identical in every respect (POSITION +0.3 and NORMAL delta, weights [1]) except the order of the keys in their
 * morph target object: {POSITION, NORMAL} and {NORMAL, POSITION}. JSON object key order carries no meaning in glTF ("a flat key-value store",
 * Specification.adoc l.1832), so both plates must be green. The Khronos Sample Renderer 1.2.0 gives each morphed attribute a texture layer in key order
 * (primitive.initGl: HAS_MORPH_TARGET_x / MORPH_TARGET_x_OFFSET defines) and hashes a shader's defines by XOR-ing their string hashes
 * (ShaderCache.selectShader): swapping the two offsets gives the SAME hash, so the second plate reuses the first plate's shader and reads its position
 * deltas from the normal layer and vice versa.
 */
function buildKeyOrder(cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const h = 0.2;
  const plate = (cx: number, order: ("POSITION" | "NORMAL")[], name: string): void => {
    const rest = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([dx, dy]) => [cx - 0.3 + dx, dy, CHECK_Z]);
    const fin = rest.map((r) => [r[0] + 0.3, r[1], r[2]]);
    const parts: Record<string, number> = { POSITION: positions(doc, rowsSub(fin, rest)), NORMAL: acc(doc, four(vsub(L_HAT, DARK))) };
    const target = Object.fromEntries(order.map((k) => [k, parts[k]]));
    cell.addQuad({
      name: `x.plate.${name}`, center: [cx, 0], size: [2 * h - 0.04, 2 * h - 0.04], layer: X_LAYER,
      material: { name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: X_TL
    });
    const mesh = doc.push("meshes", {
      name: `check.plate.${name}`,
      primitives: [{
        attributes: { POSITION: positions(doc, rest), NORMAL: acc(doc, four(DARK)), TEXCOORD_0: doc.addTexCoords(cornerUvs(FULL).flat()) },
        indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: litPlateMaterial(cell, "lit"), mode: 4, targets: [target]
      }],
      weights: [1]
    });
    cell.addChild(cell.scene.node({ name: `check.plate.${name}`, mesh }));
    const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
    cell.addMarker({
      id: `check.${name}`, oracle: "reveal", expected: "green", samplePoints: STROKE_POINTS,
      box: { min: [r6(cell.origin[0] + cx - h), r6(cell.origin[1] - h), CHECK_Z], max: [r6(cell.origin[0] + cx + h), r6(cell.origin[1] + h), CHECK_Z] }
    });
  };
  plate(-0.25, ["POSITION", "NORMAL"], "posFirst");
  plate(0.25, ["NORMAL", "POSITION"], "normalFirst");
}

export const morphNormals: FeatureModule = registerFeature({
  id: "mesh.morphNormals",
  group: "Mesh_MorphNormals",
  summary:
    "Morph target normals (lit, self-verifying): POSITION+NORMAL deltas both applied; POSITION-only target keeps normals intact; NORMAL-only target keeps positions; no normals = flat normals at every state; TANGENT without NORMAL ignored.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "reveal",
  lighting: "lit",
  sheet: false,
  covers: [
    "mesh.primitive.targets",
    "mesh.primitive.targets=POSITION",
    "mesh.primitive.targets=NORMAL",
    "mesh.primitive.attributes=NORMAL",
    "mesh.primitive.attributes=TANGENT",
    "mesh.weights",
    "behaviour.morph-weighted-sum",
    "behaviour.morph-missing-delta-zero",
    "behaviour.morph-normals-applied",
    "behaviour.morph-normals-intact-without-delta",
    "behaviour.morph-normals-flat-when-absent",
    "behaviour.morph-tangents-ignored-without-normals",
    "behaviour.flat-normals-when-absent",
    "behaviour.tangent-generation"
  ],
  coverWhere: {
    "mesh.primitive.targets=POSITION": { case: ["posNormal", "posOnly", "noNormals"] },
    "mesh.primitive.targets=NORMAL": { case: ["posNormal", "normalOnly"] },
    "mesh.primitive.attributes=NORMAL": { case: ["posNormal", "posOnly", "normalOnly"] },
    "mesh.primitive.attributes=TANGENT": { case: ["tangentsIgnored"] },
    "behaviour.morph-missing-delta-zero": { case: ["posOnly", "normalOnly"] },
    "behaviour.morph-normals-applied": { case: ["posNormal", "normalOnly"] },
    "behaviour.morph-normals-intact-without-delta": { case: ["posOnly"] },
    "behaviour.morph-normals-flat-when-absent": { case: ["noNormals"] },
    "behaviour.morph-tangents-ignored-without-normals": { case: ["tangentsIgnored"] },
    "behaviour.flat-normals-when-absent": { case: ["noNormals", "tangentsIgnored"] },
    "behaviour.tangent-generation": { case: ["tangentsIgnored"] }
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const c = p.case as Case;
    let rest: number[][];
    let fin: number[][];
    const attributes: Record<string, number> = {};
    const parts: Record<string, number> = {};
    // JSON key order inside a target is irrelevant to the spec, but the Sample Renderer assigns morph layers in key order and hashes its shader defines
    // order-insensitively (see keyOrder): every case except keyOrder lists POSITION, NORMAL, TANGENT in this canonical order so that they cannot collide by accident
    const canonical = (): Record<string, number> => Object.fromEntries(["POSITION", "NORMAL", "TANGENT"].filter((k) => k in parts).map((k) => [k, parts[k]]));
    if (c === "keyOrder") return buildKeyOrder(cell);
    let cx = 0;
    if (c === "posNormal" || c === "posOnly") {
      cx = REST_X + SHIFT;
      rest = quad(REST_X, c === "posNormal" ? flatZ : highZ);
      fin = quad(cx, c === "posNormal" ? flatZ : zPerp);
    } else if (c === "normalOnly") {
      rest = fin = quad(0, flatZ);
    } else {
      rest = quad(0, zPerp);
      fin = c === "noNormals" ? quad(0, zLit) : rest;
    }
    attributes.POSITION = positions(doc, rest);
    if (c === "posNormal" || c === "normalOnly") {
      attributes.NORMAL = acc(doc, four(DARK));
      parts.NORMAL = acc(doc, four(vsub(L_HAT, DARK)));
    }
    if (c === "posOnly") attributes.NORMAL = acc(doc, four(L_HAT));
    if (c === "posNormal" || c === "posOnly" || c === "noNormals") parts.POSITION = positions(doc, rowsSub(fin, rest));
    let tangents = false;
    if (c === "tangentsIgnored") {
      tangents = true;
      attributes.TANGENT = acc(doc, four([...vunit(vscale(T_C, -1)), 1]));
      parts.TANGENT = acc(doc, four([...B_C]));
      attributes.TEXCOORD_0 = acc(doc, tangentUvs(rest));
      attributes.TEXCOORD_1 = doc.addTexCoords(cornerUvs(FULL).flat());
    } else attributes.TEXCOORD_0 = doc.addTexCoords(cornerUvs(FULL).flat());
    // the red X plate under the place the plate belongs in the morphed state
    cell.addQuad({
      name: "x.plate", center: [cx, 0], size: [2 * H - 0.04, 2 * H - 0.04], layer: X_LAYER,
      material: { name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP }, uv: X_TL
    });
    const material = litPlateMaterial(cell, "lit", tangents ? NTS : undefined, tangents ? 1 : 0);
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4, targets: [canonical()] }],
      weights: [1]
    });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    const zs = [...rest, ...fin].map((r) => r[2]);
    const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
    const box: Box = { min: [r6(cell.origin[0] + cx - H), r6(cell.origin[1] - H), r6(Math.min(...zs))], max: [r6(cell.origin[0] + cx + H), r6(cell.origin[1] + H), r6(Math.max(...zs))] };
    cell.addMarker({ id: "check", oracle: "reveal", expected: "green", samplePoints: STROKE_POINTS, box });
    void LAYER_DZ;
  },
  mutants: [
    mutant({
      id: "ignores-morph-targets", description: "Viewer ignores morph targets",
      effective: (p) => p.case !== "tangentsIgnored",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets)) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-position-deltas", description: "Viewer ignores POSITION morph deltas",
      effective: (p) => p.case === "posNormal" || p.case === "posOnly" || p.case === "noNormals" || p.case === "keyOrder",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.POSITION))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-normal-deltas", description: "Viewer ignores NORMAL morph deltas",
      effective: (p) => p.case === "posNormal" || p.case === "normalOnly" || p.case === "keyOrder",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => delete t.NORMAL))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "swaps-morph-layers-by-key-order", description: "Viewer reuses one compiled shader for two primitives whose morph attributes are listed in different key order, so the second one reads POSITION deltas from the NORMAL layer and vice versa (Sample Renderer 1.2.0)",
      effective: (p) => p.case === "keyOrder",
      rewrite: (j, p) => p.case === "keyOrder" && j.meshes.forEach((m: any) => String(m.name).endsWith("normalFirst") && m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        [t.POSITION, t.NORMAL] = [t.NORMAL, t.POSITION];
      })))
    }),
    mutant({
      id: "recomputes-normals-from-morphed-geometry", description: "Viewer ignores the NORMAL attribute and shades with flat normals of the MORPHED positions (the provided normals do not stay intact)",
      effective: (p) => p.case === "posOnly",
      rewrite: (j, p) => p.case === "posOnly" && j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => { delete pr.attributes.NORMAL; pr.targets?.forEach((t: any) => delete t.NORMAL); })) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "normal-delta-moves-positions", description: "Viewer reads a NORMAL-only target's deltas as position deltas",
      effective: (p) => p.case === "normalOnly",
      rewrite: (j, p) => p.case === "normalOnly" && j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets?.forEach((t: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        t.POSITION = t.NORMAL;
        delete t.NORMAL;
      })))
    }),
    mutant({
      id: "flat-normals-of-rest-pose", description: "Viewer computes the implicit flat normals once, from the REST positions, and does not update them when the target moves the vertices",
      effective: (p) => p.case === "noNormals",
      rewrite: (j, p) => {
        if (p.case !== "noNormals") return;
        const bin = new Bin(j);
        const a = bin.addAccessor(four(N_PERP).flat(), "VEC3", 3);
        bin.commit();
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => (pr.attributes.NORMAL = a))); // eslint-disable-line @typescript-eslint/no-explicit-any
      }
    }),
    ...(["uses-provided-tangents-without-normals", "uses-provided-tangents-without-deltas"] as const).map((id) =>
      mutant({
        id,
        description:
          id === "uses-provided-tangents-without-normals"
            ? "Viewer trusts the provided TANGENT (and its morph deltas) although the primitive has no NORMAL (the spec says both are ignored)"
            : "Viewer trusts the provided base TANGENT but ignores its morph deltas, although the primitive has no NORMAL",
        effective: (p) => p.case === "tangentsIgnored",
        rewrite: (j, p) => {
          if (p.case !== "tangentsIgnored") return;
          // a viewer that uses the tangents behaves like a spec viewer on a primitive that DOES have the flat normal
          const bin = new Bin(j);
          const a = bin.addAccessor(four(N_PERP).flat(), "VEC3", 3);
          bin.commit();
          j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
            pr.attributes.NORMAL = a;
            if (id === "uses-provided-tangents-without-deltas") pr.targets?.forEach((t: any) => delete t.TANGENT); // eslint-disable-line @typescript-eslint/no-explicit-any
          }));
        }
      })
    )
  ]
});
