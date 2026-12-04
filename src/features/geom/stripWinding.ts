/**
 * Mesh_StripWinding (mesh.stripWinding): the winding of TRIANGLE_STRIP and TRIANGLE_FAN triangles with a SINGLE-SIDED material (gap-audit row G22,
 * Specification.adoc l.1795-1810). The spec's equations give every triangle a consistent winding: strip triangle i is (v_i, v_i+1+i%2, v_i+2-i%2), so
 * odd triangles swap their first two vertices and stay counter-clockwise; fan triangle i is (v_i+1, v_i+2, v_0). A viewer that expands a strip as
 * (i, i+1, i+2) flips every second triangle, which back-face culling then removes.
 *
 * The plate is a single-sided check over the red X, authored so that it is front-facing under the spec rule. axes:
 *   mode      strip | fan
 *   indexed   true | false (non-indexed: the vertex array itself is the draw sequence)
 *   node      plain | mirrored: the node has scale (-1, 1, 1). The plate is symmetric about x = 0, so its local vertices are the design vertices and its
 *             world image is the mirrored one: every triangle is clockwise on screen and the negative determinant makes it front-facing (l.2205).
 * Mutants (baked into a TRIANGLES list with the broken vertex order): strip-naive-list-order, strip-reversed, fan-reversed; and determinant-ignored for the mirrored cells (the same lists).
 */
import { u16 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_SIZE, CHECK_TL, CHECK_Z, mutant } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { addU16Accessor } from "./skinCommon";
import { uvAt } from "./meshPrimitives";

type V3 = [number, number, number];
const H = CHECK_SIZE / 2;
const z = CHECK_Z;
const mirrored = (p: Params) => p.node === "mirrored";

/** Unique vertices and the draw sequence of the plate in each mode (the same geometry as mesh.primitiveMode). */
function plate(mode: string): { verts: V3[]; seq: number[] } {
  if (mode === "strip") {
    const xs = [-H, 0, H];
    return { verts: xs.flatMap((x) => [[x, H, z] as V3, [x, -H, z] as V3]), seq: [0, 1, 2, 3, 4, 5] };
  }
  return { verts: [[0, 0, z], [-H, -H, z], [H, -H, z], [H, H, z], [-H, H, z]], seq: [0, 1, 2, 3, 4, 1] };
}

export const stripWinding: FeatureModule = registerFeature({
  id: "mesh.stripWinding",
  group: "Mesh_StripWinding",
  summary: "Winding of TRIANGLE_STRIP / TRIANGLE_FAN triangles with a single-sided material, indexed and not, under a plain and a mirrored node: odd strip triangles are not flipped.",
  axes: [
    { name: "mode", values: ["strip", "fan"] },
    { name: "indexed", values: [true, false] },
    { name: "node", values: ["plain", "mirrored"] }
  ],
  oracle: "occlude",
  covers: [
    "mesh.primitive.mode=TRIANGLE_STRIP", "mesh.primitive.mode=TRIANGLE_FAN", "mesh.primitive.indices", "node.scale",
    "behaviour.strip-fan-consistent-winding", "behaviour.front-face-ccw", "behaviour.non-indexed-primitives", "behaviour.negative-determinant-winding"
  ],
  coverWhere: {
    "mesh.primitive.mode=TRIANGLE_STRIP": { mode: ["strip"] },
    "mesh.primitive.mode=TRIANGLE_FAN": { mode: ["fan"] },
    "mesh.primitive.indices": { indexed: ["true"] },
    "node.scale": { node: ["mirrored"] },
    "behaviour.non-indexed-primitives": { indexed: ["false"] },
    "behaviour.negative-determinant-winding": { node: ["mirrored"] }
  },
  build(p, cell: CellBuilder) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const { verts, seq } = plate(String(p.mode));
    const indexed = p.indexed === true;
    // indexed: store the vertices scrambled (odd ones first) so that ignoring `indices` leaves holes; not indexed: the draw sequence is the vertex array
    const perm = [...verts.keys()].filter((i) => i % 2 === 1).concat([...verts.keys()].filter((i) => i % 2 === 0));
    const stored = indexed ? perm.map((i) => verts[i]) : seq.map((i) => verts[i]);
    const idx = indexed ? seq.map((i) => perm.indexOf(i)) : undefined;
    // texture coordinates follow the WORLD position of each vertex (a mirrored node maps local x to world -x)
    const uv = stored.flatMap((v) => uvAt(CHECK_TL, mirrored(p) ? -v[0] : v[0], v[1]));
    const b = bounds(stored);
    const prim: Record<string, unknown> = {
      attributes: { POSITION: doc.addPositions(stored.flat(), b.min, b.max), TEXCOORD_0: doc.addTexCoords(uv) },
      material: atlasMaterial(cell, ATLAS_TL),
      mode: p.mode === "strip" ? 5 : 6
    };
    if (idx) prim.indices = doc.addAccessor({ bufferView: doc.addView(u16(idx), { target: 34963 }), componentType: CT.u16, count: idx.length, type: "SCALAR" });
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [prim] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    if (mirrored(p)) doc.json.nodes[doc.json.nodes.length - 1].scale = [-1, 1, 1];
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "strip-naive-list-order", description: "Viewer expands TRIANGLE_STRIP as the list (i, i+1, i+2): every second triangle is clockwise and back-face culled",
      effective: (p) => p.mode === "strip", rewrite: (j, p) => p.mode === "strip" && expand(j, (i) => [i, i + 1, i + 2])
    }),
    mutant({
      id: "strip-all-reversed", description: "Viewer reverses every triangle of a TRIANGLE_STRIP (i, i+2, i+1 for even i)",
      effective: (p) => p.mode === "strip", rewrite: (j, p) => p.mode === "strip" && expand(j, (i) => (i % 2 === 0 ? [i, i + 2, i + 1] : [i + 1, i + 2, i]))
    }),
    mutant({
      id: "fan-reversed", description: "Viewer builds TRIANGLE_FAN triangles as (v0, v_i+2, v_i+1): the opposite winding",
      effective: (p) => p.mode === "fan", rewrite: (j, p) => p.mode === "fan" && expand(j, (i) => [0, i + 2, i + 1])
    }),
    mutant({
      id: "determinant-ignored", description: "Viewer ignores the negative determinant of the mirrored node (the mirrored plate is back-face culled)",
      // baked: not honouring the determinant is a correct viewer drawing the plate with every triangle reversed
      effective: (p) => mirrored(p),
      rewrite: (j, p) => mirrored(p) && expand(j, p.mode === "strip" ? (i) => (i % 2 === 0 ? [i, i + 2, i + 1] : [i + 1, i + 2, i]) : (i) => [0, i + 2, i + 1])
    })
  ]
});

/** Replace each strip / fan primitive of the check mesh by a TRIANGLES list; `tri(i)` gives the vertex sequence positions of triangle i. */
function expand(j: GltfJson, tri: (i: number) => [number, number, number]): void {
  const bufs = loadBuffers(j);
  for (const pr of j.meshes.find((m: GltfJson) => m.name === "check.plate").primitives) {
    const n = pr.indices !== undefined ? j.accessors[pr.indices].count : j.accessors[pr.attributes.POSITION].count;
    const seq = pr.indices !== undefined ? readAccessor(j, bufs, pr.indices).map((e) => e[0]) : Array.from({ length: n }, (_, i) => i);
    const out: number[] = [];
    for (let i = 0; i + 2 < n; i++) out.push(...tri(i).map((k) => seq[k]));
    pr.mode = 4;
    pr.indices = addU16Accessor(j, out);
  }
}
