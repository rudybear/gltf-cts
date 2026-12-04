/**
 * Mesh_PrimitiveModeGate (mesh.primitiveModeGate): SELF-VERIFYING point and line topologies (the older mesh.primitiveMode keeps its golden-only glyphs).
 *
 * The spec does not define the size or style of points and lines (Specification.adoc l.2981: "does not define the size or style of non-triangular primitives ... applications MAY use
 * various techniques"; l.2983: points and lines SHOULD be one pixel wide), and a 1-pixel primitive cannot occlude, so every cell uses a DENSE FIELD in the manner of mesh.pointLineUnlit:
 * 101 rows of lines (or 101 x 101 points) 0.0012 apart cover a 0.12 x 0.12 field so that every output pixel is hit by about two of them in any viewer that draws them one pixel wide
 * or wider (a thicker line or bigger point only reaches further). Under the field lies a RED plate (0.11 x 0.11, emissive red: the cells are staged with no light at all, `lighting:
 * "asset"`, so the primitives without NORMAL are the unlit green of the base colour, see pointLineUnlit) that the field must hide completely: the correct topology shows GREEN
 * and no red (the plate is smaller than the field, so no red fringe shows); a wrong topology leaves holes and the red plate shows through (oracle reveal, area marker).
 *
 *   mode POINTS       every vertex is a point; the vertices are in raster order.
 *   mode LINES        101 separate rows (vertex pairs A0 B0 A1 B1 ...), all left to right.
 *   mode LINE_STRIP   one serpentine strip that STARTS with a short vertical hop: hop, row, hop, row ... Read as LINES it draws only the hops (every odd segment is lost), so the rows vanish.
 *   mode LINE_LOOP    101 loops (one primitive per row) of three vertices A, Q, B: A -> Q and Q -> B are two long tails running down to a far vertex Q, and the ROW is the CLOSING
 *                     segment B -> A. Read as a LINE_STRIP (no closing segment) the rows vanish and only the two tails stay (they are two thin columns at the field's sides).
 * Mutants (rewrites of `mode`, or the field removed):
 *   mode-unsupported-skipped   the viewer does not draw primitives of that mode (many viewers skip points and lines), all modes
 *   mode-ignored-triangles     the viewer ignores `mode` (the default is 4, TRIANGLES): lists of collinear points / rows degenerate or are mostly culled; all modes but LINE_LOOP (whose
 *                              triangles A Q B are long CCW wedges that cover the field with green and are therefore not a failure of that reading)
 *   strip-as-lines             LINE_STRIP drawn as LINES
 *   loop-as-strip              LINE_LOOP drawn as LINE_STRIP (no closing segment)
 * Not isolated (the wrong reading only ADDS lines that land on pixels that are already green, and a line's colour is a blend of its two endpoints' colours, which belong to the rows
 * themselves, so no red can be added): LINES drawn as LINE_STRIP or LINE_LOOP. Those stay a golden comparison in mesh.primitiveMode.
 */
import { u16 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addMaterialQuad } from "../../cell/materialQuad";
import { CHECK_Z, GREEN_FACTOR, bounds, forCheckPrims, mutant } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const F = 0.12;
const PITCH = 0.0012;
const N = Math.round(F / PITCH) + 1;
const PLATE = 0.11;
const Q_Y = -0.3;
const MODES = ["POINTS", "LINES", "LINE_STRIP", "LINE_LOOP"] as const;
type Mode = (typeof MODES)[number];
const GL: Record<Mode, number> = { POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3 };
const ONLY = (...m: Mode[]) => (p: Params): boolean => m.includes(p.mode as Mode);
const setMode = (j: GltfJson, from: number, to: number): void => forCheckPrims(j, (pr) => { if (pr.mode === from) pr.mode = to; });

type V3 = [number, number, number];
const y = (i: number): number => -F / 2 + i * PITCH;

/** Vertices of the field in draw order for every mode but LINE_LOOP. */
function field(mode: Mode): V3[] {
  const v: V3[] = [];
  const z = CHECK_Z;
  if (mode === "POINTS") {
    for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) v.push([-F / 2 + k * PITCH, y(i), z]);
  } else if (mode === "LINES") {
    for (let i = 0; i < N; i++) v.push([-F / 2, y(i), z], [F / 2, y(i), z]);
  } else {
    // serpentine strip: hop, row, hop, row ... (the first vertex is one pitch below the first row)
    v.push([-F / 2, y(0) - PITCH, z]);
    for (let i = 0; i < N; i++) {
      const ltr = i % 2 === 0;
      v.push([ltr ? -F / 2 : F / 2, y(i), z], [ltr ? F / 2 : -F / 2, y(i), z]);
    }
  }
  return v;
}

export const primitiveModeGate: FeatureModule = registerFeature({
  id: "mesh.primitiveModeGate",
  group: "Mesh_PrimitiveModeGate",
  summary: "Self-verifying points / lines / line strip / line loop: a dense field of the mode's primitives hides a red plate only when the topology is read right (not drawn, drawn as triangles, strip as lines, loop without its closing segment: red shows).",
  axes: [{ name: "mode", values: [...MODES] }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  covers: [
    "mesh.primitive.mode", "mesh.primitive.mode=POINTS", "mesh.primitive.mode=LINES", "mesh.primitive.mode=LINE_LOOP", "mesh.primitive.mode=LINE_STRIP",
    "behaviour.line-strip-segments", "behaviour.line-loop-closing-segment"
  ],
  coverWhere: {
    "mesh.primitive.mode=POINTS": { mode: ["POINTS"] },
    "mesh.primitive.mode=LINES": { mode: ["LINES"] },
    "mesh.primitive.mode=LINE_LOOP": { mode: ["LINE_LOOP"] },
    "mesh.primitive.mode=LINE_STRIP": { mode: ["LINE_STRIP"] },
    "behaviour.line-strip-segments": { mode: ["LINE_STRIP"] },
    "behaviour.line-loop-closing-segment": { mode: ["LINE_LOOP"] }
  },
  coverNotes: {
    "mesh.primitive.mode=LINES": "a dense field: LINES read as LINE_STRIP / LINE_LOOP only adds connecting segments between pixels that are already green and stays a golden comparison (mesh.primitiveMode); not drawn / drawn as triangles are red",
    "mesh.primitive.mode=POINTS": "point size is not defined (l.2981, SHOULD be 1 px): the field is dense for any size; not drawn / drawn as triangles are red"
  },
  mutants: [
    mutant({
      id: "mode-unsupported-skipped", covers: ["mesh.primitive.mode", "mesh.primitive.mode=POINTS", "mesh.primitive.mode=LINES", "mesh.primitive.mode=LINE_LOOP", "mesh.primitive.mode=LINE_STRIP"],
      description: "the viewer does not draw primitives of this mode at all (points and lines are skipped): the red plate shows",
      effective: () => true,
      rewrite: (j) => { for (const n of j.nodes ?? []) if (n.mesh !== undefined && String(j.meshes[n.mesh].name).startsWith("check")) delete n.mesh; }
    }),
    mutant({
      id: "mode-ignored-triangles", covers: ["mesh.primitive.mode", "mesh.primitive.mode=POINTS", "mesh.primitive.mode=LINES", "mesh.primitive.mode=LINE_STRIP"],
      description: "the viewer ignores `mode` and draws the vertex list as TRIANGLES (the glTF default): collinear point / row triples are degenerate or culled",
      effective: ONLY("POINTS", "LINES", "LINE_STRIP"),
      rewrite: (j) => forCheckPrims(j, (pr) => { pr.mode = 4; })
    }),
    mutant({
      id: "strip-as-lines", covers: ["mesh.primitive.mode=LINE_STRIP", "behaviour.line-strip-segments"],
      description: "LINE_STRIP is drawn as LINES: only every second segment (the hops) is drawn, the rows are lost",
      effective: ONLY("LINE_STRIP"),
      rewrite: (j) => setMode(j, 3, 1)
    }),
    mutant({
      id: "loop-as-strip", covers: ["mesh.primitive.mode=LINE_LOOP", "behaviour.line-loop-closing-segment"],
      description: "LINE_LOOP is drawn as LINE_STRIP: the closing segment (here the row) is missing",
      effective: ONLY("LINE_LOOP"),
      rewrite: (j) => setMode(j, 2, 3)
    })
  ],
  build(p, cell) {
    const doc = cell.scene.doc;
    const mode = p.mode as Mode;
    // the red plate under the field: emissive red (the staging has no light)
    addMaterialQuad(cell, { name: "x.plate", center: [0, 0], size: [PLATE, PLATE], layer: 1, material: { name: "x-red", baseColorFactor: [0, 0, 0, 1], emissiveFactor: [0.8, 0, 0] } });
    const material = cell.scene.material({ name: "glyph", baseColorFactor: GREEN_FACTOR });
    const prims: Record<string, unknown>[] = [];
    if (mode === "LINE_LOOP") {
      // one shared vertex array: row k = A_k (left), Q (far below), B_k (right); three vertices per loop
      const pts: V3[] = [];
      for (let i = 0; i < N; i++) pts.push([-F / 2, y(i), CHECK_Z], [0, Q_Y, CHECK_Z], [F / 2, y(i), CHECK_Z]);
      const b = bounds(pts);
      const POSITION = doc.addPositions(pts.flat(), b.min, b.max);
      const bv = doc.addView(u16(pts.map((_, i) => i)), { target: 34963 });
      for (let i = 0; i < N; i++) prims.push({ attributes: { POSITION }, indices: doc.addAccessor({ bufferView: bv, byteOffset: i * 6, componentType: CT.u16, count: 3, type: "SCALAR" }), material, mode: GL.LINE_LOOP });
    } else {
      const v = field(mode);
      const b = bounds(v);
      prims.push({ attributes: { POSITION: doc.addPositions(v.flat(), b.min, b.max) }, material, mode: GL[mode] });
    }
    const mesh = doc.push("meshes", { name: "check.field", primitives: prims });
    cell.addChild(cell.scene.node({ name: "check.field", mesh }));
    cell.addMarker({ id: "field", oracle: "reveal", box: cell.boxOf([0, 0], [PLATE, PLATE], 2), expected: "green" });
  }
});
