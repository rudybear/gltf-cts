/**
 * Node_Transform (node.transform): matrix vs TRS vs single-component transforms, split across 1-3
 * hierarchy levels, with negative scale on none / one / three axes.
 *
 * The leaf node's plate is authored as the inverse image of the world-space ✓ square, so the plate lands
 * exactly over the red X only if the whole chain composes correctly (T * R * S per node, parent * child
 * down the hierarchy). Its UVs follow the corners, so the glyph is upright in world space for any transform.
 *
 * Negative scale: with det(world) < 0 the winding order is reversed. The plate's index order is chosen so it
 * is front-facing exactly when that rule is honoured (screen-space winding * sign(det) > 0); for det < 0 it
 * therefore appears clockwise on screen and a viewer that ignores the rule back-face culls it, leaving the X.
 *
 * Components: T = (0.3, -0.2, 0.015); R = 90 degrees about Z (quaternion 0,0,sqrt(.5),sqrt(.5)); S = (1.6, 0.5, 2)
 * with its sign flipped on x (one) or on x, y, z (three). Hierarchy: depth 2 = {T,R} then {S}; depth 3 = {T} {R} {S}.
 * Single-component representations split their component instead (translations add, rotations 45+45 / 30x3,
 * scales multiply per axis).
 */
import { clean, det3, invert, mul, rotation, scaling, transformPoint, translation, type Mat4 } from "../../oracle/mat4";
import {
  addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, CHECK_TL, CHECK_Z, bounds, corners, cornerUvs, mutant
} from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

type V3 = [number, number, number];
type V4 = [number, number, number, number];
interface Comp { t?: V3; r?: V4; s?: V3 }

/** Wide, non-square plates: a 90 degree rotation does not map them onto themselves, so ignoring a rotation exposes the X. */
const X_RECT: [number, number] = [0.8, 0.5];
const CHECK_RECT: [number, number] = [0.86, 0.56];
const Q = Math.SQRT1_2;
const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const R90: V4 = [0, 0, Q, Q];
const clean3 = (v: number[]) => v.map(clean) as V3;

function scaleFor(neg: string): V3 {
  if (neg === "one") return [-1.6, 0.5, 2];
  if (neg === "three") return [-1.6, -0.5, -2];
  return [1.6, 0.5, 2];
}

/** Outermost-first list of per-node components for the parameters. */
function chain(p: Params): Comp[] {
  const S = scaleFor(p.negScale as string);
  const depth = p.depth as number;
  const T: V3 = [0.3, -0.2, 0.015];
  switch (p.repr) {
    case "t":
      return depth === 1 ? [{ t: T }] : depth === 2 ? [{ t: [0.1, -0.3, 0.005] }, { t: [0.2, 0.1, 0.01] }] : [{ t: [0.1, -0.3, 0.005] }, { t: [0.1, 0.2, 0.005] }, { t: [0.1, -0.1, 0.005] }];
    case "r":
      return depth === 1 ? [{ r: R90 }] : depth === 2 ? [{ r: qz(45) }, { r: qz(45) }] : [{ r: qz(30) }, { r: qz(30) }, { r: qz(30) }];
    case "s":
      return depth === 1 ? [{ s: S }] : depth === 2 ? [{ s: [S[0], 1, 1] }, { s: [1, S[1], S[2]] }] : [{ s: [S[0], 1, 1] }, { s: [1, S[1], 1] }, { s: [1, 1, S[2]] }];
    default:
      // matrix / trs: full T, R, S
      return depth === 1 ? [{ t: T, r: R90, s: S }] : depth === 2 ? [{ t: T, r: R90 }, { s: S }] : [{ t: T }, { r: R90 }, { s: S }];
  }
}

/** Nodes of the transform chain (not the cell root / backplate / label nodes, whose translations place the cell in a sheet). */
const inChain = (n: { name?: string }): boolean => /^xf\d$/.test(n.name ?? "") || n.name === "check.plate";

const compMatrix = (c: Comp): Mat4 => mul(translation(c.t ?? [0, 0, 0]), mul(rotation(c.r ?? [0, 0, 0, 1]), scaling(c.s ?? [1, 1, 1])));

export const nodeTransform: FeatureModule = registerFeature({
  id: "node.transform",
  group: "Node_Transform",
  summary: "Node transforms: matrix / TRS / T-only / R-only / S-only, hierarchy depth 1-3, negative scale on none/one/three axes.",
  axes: [
    { name: "repr", values: ["matrix", "trs", "t", "r", "s"] },
    { name: "depth", values: [1, 2, 3] },
    { name: "negScale", values: ["none", "one", "three"] }
  ],
  valid: (p) => (p.negScale !== "none" && (p.repr === "t" || p.repr === "r") ? "no scale component in a translation-only / rotation-only chain" : true),
  oracle: "occlude",
  covers: [
    "node.matrix",
    "node.translation",
    "node.rotation",
    "node.scale",
    "node.children",
    "node.mesh",
    "behaviour.node-transform-order",
    "behaviour.negative-determinant-winding"
  ],
  coverWhere: {
    "node.matrix": { repr: ["matrix"] },
    "node.translation": { repr: ["trs", "t"] },
    "node.rotation": { repr: ["trs", "r"] },
    "node.scale": { repr: ["trs", "s"] },
    "node.children": { depth: ["2", "3"] },
    "node.mesh": "implicit",
    "behaviour.negative-determinant-winding": { negScale: ["one", "three"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell, undefined, undefined, X_RECT);
    const comps = chain(p);
    const mats = comps.map(compMatrix);
    const M = mats.reduce((a, b) => mul(a, b));
    const inv = invert(M);
    const world = corners(CHECK_RECT[0], undefined, CHECK_RECT[1]);
    const local = world.map((c) => clean3(transformPoint(inv, c)).map(Math.fround) as V3);
    // local normal = M^T * (0,0,1) = the z row of M's columns
    const nl = [M[2], M[6], M[10]];
    const len = Math.hypot(...nl);
    const normal = nl.map((x) => clean(x / len));
    const b = bounds(local);
    const flip = det3(M) < 0;
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(local.flat(), b.min, b.max),
      NORMAL: doc.addFloats(Array.from({ length: 4 }, () => normal).flat(), "VEC3"),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat())
    };
    // world order BL BR TR TL is counter-clockwise; use it when det > 0, the reverse when det < 0
    const indices = doc.addIndices16(flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_TL), mode: 4 }]
    });

    // build the node chain, leaf last
    const asMatrix = p.repr === "matrix";
    const ids: number[] = [];
    comps.forEach((c, i) => {
      const n: Record<string, unknown> = { name: `xf${i + 1}` };
      if (asMatrix) n.matrix = compMatrix(c).map(clean);
      else {
        if (c.t) n.translation = c.t;
        if (c.r) n.rotation = c.r;
        if (c.s) n.scale = c.s;
      }
      if (i === comps.length - 1) {
        n.name = "check.plate";
        n.mesh = mesh;
      }
      ids.push(doc.push("nodes", n));
    });
    ids.forEach((id, i) => {
      if (i + 1 < ids.length) doc.json.nodes[id].children = [ids[i + 1]];
    });
    cell.addChild(ids[0]);
    addCheckMarker(cell, { size: CHECK_RECT });
    void CHECK_Z;
  },
  mutants: [
    mutant({
      id: "ignores-matrix",
      description: "Viewer ignores node.matrix (treats it as identity)",
      effective: (p) => p.repr === "matrix",
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.matrix) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-translation",
      description: "Viewer ignores node.translation",
      effective: (p) => p.repr === "trs" || p.repr === "t",
      rewrite: (j) => j.nodes.filter(inChain).forEach((n: any) => delete n.translation) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-rotation",
      description: "Viewer ignores node.rotation",
      effective: (p) => p.repr === "trs" || p.repr === "r",
      rewrite: (j) => j.nodes.filter(inChain).forEach((n: any) => delete n.rotation) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-scale",
      description: "Viewer ignores node.scale",
      effective: (p) => p.repr === "trs" || p.repr === "s",
      rewrite: (j) => j.nodes.filter(inChain).forEach((n: any) => delete n.scale) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-ancestors",
      description: "Viewer drops the transforms of the plate node's ancestors",
      effective: (p) => (p.depth as number) > 1,
      rewrite: (j) =>
        j.nodes.forEach((n: any) => {
          // eslint-disable-line @typescript-eslint/no-explicit-any
          if (n.mesh === undefined && /^xf\d$/.test(n.name)) (delete n.matrix, delete n.translation, delete n.rotation, delete n.scale);
        })
    }),
    mutant({
      id: "srt-order",
      description: "Viewer composes a node's TRS as S * R * T instead of T * R * S",
      effective: (p) => p.repr === "trs" && (p.depth as number) < 3,
      evalOptions: { trsOrder: "SRT" }
    }),
    mutant({
      id: "quaternion-wxyz",
      description: "Viewer reads the rotation quaternion as (w, x, y, z) instead of (x, y, z, w)",
      effective: (p) => p.repr === "trs" || p.repr === "r",
      rewrite: (j) => j.nodes.filter(inChain).forEach((n: any) => n.rotation && (n.rotation = [n.rotation[3], n.rotation[0], n.rotation[1], n.rotation[2]])) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-negative-determinant",
      description: "Viewer does not reverse the winding order when the node's world determinant is negative (mirrored geometry is back-face culled)",
      effective: (p) => p.negScale !== "none",
      evalOptions: { ignoreDeterminant: true }
    })
  ]
});
