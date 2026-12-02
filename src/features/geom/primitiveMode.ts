/**
 * Mesh_PrimitiveMode (mesh.primitiveMode): TRIANGLES / TRIANGLE_STRIP / TRIANGLE_FAN, each with and
 * without indices, plus POINTS / LINES / LINE_LOOP / LINE_STRIP.
 *
 * Triangle modes: the ✓ plate (a textured square, 0.86 wide) is authored so that the CORRECT topology
 * covers the whole red X below it, and a wrong topology cannot:
 *   TRIANGLES       4 triangles-worth: BL BR TR / BL TR TL.
 *   TRIANGLE_STRIP  six vertices in two columns of three; read as a list only (v0 v1 v2)(v3 v4 v5) is drawn.
 *   TRIANGLE_FAN    centre + rim BL BR TR TL BL (six vertices); read as a list leaves two wedges missing.
 * Indexed variants store the vertices in a scrambled order (odd vertices first) and select them by index, so ignoring
 * `indices` also leaves holes.
 *
 * Line/point modes cannot occlude reliably (thin primitives, 1 px points): they draw a green ✓ glyph
 * with that mode over the plain backplate, with no X plate (oracle goldenOnly).
 */
import { u16 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { CHECK_SIZE, CHECK_Z, addCheckMarker, addXPlate, forCheckPrims, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, GREEN_FACTOR, mutant, normalsZ } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";

export const MODES = ["TRIANGLES", "TRIANGLE_STRIP", "TRIANGLE_FAN", "POINTS", "LINES", "LINE_LOOP", "LINE_STRIP"] as const;
export const GL_MODE: Record<string, number> = { POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3, TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6 };
const isTri = (m: string) => m.startsWith("TRIANGLE");

type V3 = [number, number, number];
const H = CHECK_SIZE / 2;

/** Unique vertices and the draw sequence (indices into them) of the plate in each triangle mode. */
function plateGeometry(mode: string): { verts: V3[]; seq: number[] } {
  const z = CHECK_Z;
  if (mode === "TRIANGLES") {
    return { verts: [[-H, -H, z], [H, -H, z], [H, H, z], [-H, H, z]], seq: [0, 1, 2, 0, 2, 3] };
  }
  if (mode === "TRIANGLE_STRIP") {
    // columns left/middle/right, each (top, bottom): strip triangles (0,1,2) (2,1,3) (2,3,4) (4,3,5) are all CCW
    const xs = [-H, 0, H];
    const verts: V3[] = xs.flatMap((x) => [[x, H, z] as V3, [x, -H, z] as V3]);
    return { verts, seq: [0, 1, 2, 3, 4, 5] };
  }
  // fan: centre, BL, BR, TR, TL, BL(again, indexed variants share it)
  const verts: V3[] = [[0, 0, z], [-H, -H, z], [H, -H, z], [H, H, z], [-H, H, z]];
  return { verts, seq: [0, 1, 2, 3, 4, 1] };
}

const GLYPH_A: V3 = [-0.3, -0.02, CHECK_Z];
const GLYPH_B: V3 = [-0.1, -0.25, CHECK_Z];
const GLYPH_C: V3 = [0.3, 0.3, CHECK_Z];
const LOOP: V3[] = [[-0.32, -0.02], [-0.24, 0.04], [-0.1, -0.12], [0.26, 0.28], [0.34, 0.22], [-0.1, -0.28]].map(([x, y]) => [x, y, CHECK_Z] as V3);

function glyph(mode: string): { verts: V3[]; seq: number[] } {
  const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, CHECK_Z];
  switch (mode) {
    case "LINE_STRIP":
      return { verts: [GLYPH_A, GLYPH_B, GLYPH_C], seq: [0, 1, 2] };
    case "LINES":
      return { verts: [GLYPH_A, GLYPH_B, GLYPH_C], seq: [0, 1, 1, 2] };
    case "LINE_LOOP":
      return { verts: LOOP, seq: LOOP.map((_, i) => i) };
    default: {
      const pts: V3[] = [];
      for (let i = 0; i < 12; i++) pts.push(lerp(GLYPH_A, GLYPH_B, i / 12));
      for (let i = 0; i <= 24; i++) pts.push(lerp(GLYPH_B, GLYPH_C, i / 24));
      return { verts: pts, seq: pts.map((_, i) => i) };
    }
  }
}

export const primitiveMode: FeatureModule = registerFeature({
  id: "mesh.primitiveMode",
  group: "Mesh_PrimitiveMode",
  summary: "Primitive modes: triangle list/strip/fan (occlude the X, with and without indices) and points/lines/line loop/line strip (golden-only ✓ glyphs).",
  axes: [
    { name: "mode", values: [...MODES] },
    { name: "indexed", values: [true, false] }
  ],
  oracle: "occlude",
  covers: [
    "mesh.primitive.mode",
    "mesh.primitive.mode=TRIANGLES",
    "mesh.primitive.mode=TRIANGLE_STRIP",
    "mesh.primitive.mode=TRIANGLE_FAN",
    "mesh.primitive.mode=POINTS",
    "mesh.primitive.mode=LINES",
    "mesh.primitive.mode=LINE_LOOP",
    "mesh.primitive.mode=LINE_STRIP",
    "mesh.primitive.indices",
    "behaviour.non-indexed-primitives"
  ],
  coverWhere: {
    "mesh.primitive.mode=TRIANGLES": { mode: ["TRIANGLES"] },
    "mesh.primitive.mode=TRIANGLE_STRIP": { mode: ["TRIANGLE_STRIP"] },
    "mesh.primitive.mode=TRIANGLE_FAN": { mode: ["TRIANGLE_FAN"] },
    "mesh.primitive.mode=POINTS": { mode: ["POINTS"] },
    "mesh.primitive.mode=LINES": { mode: ["LINES"] },
    "mesh.primitive.mode=LINE_LOOP": { mode: ["LINE_LOOP"] },
    "mesh.primitive.mode=LINE_STRIP": { mode: ["LINE_STRIP"] },
    "mesh.primitive.indices": { indexed: ["true"] },
    "behaviour.non-indexed-primitives": { indexed: ["false"] }
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    const mode = p.mode as string;
    const tri = isTri(mode);
    const { verts, seq } = tri ? plateGeometry(mode) : glyph(mode);
    const indexed = p.indexed === true;
    // unindexed: expand the draw sequence; indexed: store the vertices reversed and index into them
    // scramble: odd-numbered vertices first, then the even ones
    const perm = [...verts.keys()].filter((i) => i % 2 === 1).concat([...verts.keys()].filter((i) => i % 2 === 0));
    const stored = indexed ? perm.map((i) => verts[i]) : seq.map((i) => verts[i]);
    const idx = indexed ? seq.map((i) => perm.indexOf(i)) : undefined;
    const attributes: Record<string, number> = {};
    const b = bounds(stored);
    attributes.POSITION = doc.addPositions(stored.flat(), b.min, b.max);
    let material: number;
    if (tri) {
      const [u0, u1] = CHECK_TL.u;
      const [v0, v1] = CHECK_TL.v;
      const uv = stored.flatMap(([x, y]) => [u0 + ((x + H) / CHECK_SIZE) * (u1 - u0), v1 - ((y + H) / CHECK_SIZE) * (v1 - v0)]);
      attributes.TEXCOORD_0 = doc.addTexCoords(uv);
      attributes.NORMAL = normalsZ(doc, stored.length);
      material = atlasMaterial(cell, ATLAS_TL);
      addXPlate(cell);
    } else {
      material = cell.scene.material({ name: "glyph", baseColorFactor: GREEN_FACTOR });
    }
    const prim: Record<string, unknown> = { attributes, material, mode: GL_MODE[mode] };
    if (idx) {
      const bv = doc.addView(u16(idx), { target: 34963 });
      prim.indices = doc.addAccessor({ bufferView: bv, componentType: CT.u16, count: idx.length, type: "SCALAR" });
    }
    const mesh = doc.push("meshes", { name: tri ? "check.plate" : "check.glyph", primitives: [prim] });
    cell.addChild(cell.scene.node({ name: tri ? "check.plate" : "check.glyph", mesh }));
    if (tri) addCheckMarker(cell);
    else {
      const g = bounds(verts);
      cell.addMarker({
        id: "glyph",
        oracle: "goldenOnly",
        box: {
          min: [cell.origin[0] + g.min[0], cell.origin[1] + g.min[1], CHECK_Z],
          max: [cell.origin[0] + g.max[0], cell.origin[1] + g.max[1], CHECK_Z]
        },
        expected: "green"
      });
    }
  },
  mutants: [
    mutant({
      id: "strip-as-list",
      description: "TRIANGLE_STRIP is drawn as TRIANGLES",
      effective: (p) => p.mode === "TRIANGLE_STRIP",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 5 && (pr.mode = 4))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "fan-as-list",
      description: "TRIANGLE_FAN is drawn as TRIANGLES",
      effective: (p) => p.mode === "TRIANGLE_FAN",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 6 && (pr.mode = 4))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "fan-as-strip",
      description: "TRIANGLE_FAN is drawn as TRIANGLE_STRIP",
      effective: (p) => p.mode === "TRIANGLE_FAN",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 6 && (pr.mode = 5))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "strip-as-fan",
      description: "TRIANGLE_STRIP is drawn as TRIANGLE_FAN",
      effective: (p) => p.mode === "TRIANGLE_STRIP",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 5 && (pr.mode = 6))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "ignores-indices",
      description: "Viewer ignores `indices` and draws the vertex array in order",
      effective: (p) => p.indexed === true,
      rewrite: (j) => forCheckPrims(j, (pr) => delete pr.indices)
    }),
    mutant({
      id: "line-loop-as-strip",
      description: "LINE_LOOP is drawn as LINE_STRIP (no closing segment); golden screenshot only",
      effective: (p) => p.mode === "LINE_LOOP",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 2 && (pr.mode = 3))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    mutant({
      id: "lines-as-strip",
      description: "LINES is drawn as LINE_STRIP (extra connecting segment); golden screenshot only",
      effective: (p) => p.mode === "LINES",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.mode === 1 && (pr.mode = 3))) // eslint-disable-line @typescript-eslint/no-explicit-any
    })
  ]
});
