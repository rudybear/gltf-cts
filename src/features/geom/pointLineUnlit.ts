/**
 * Mesh_PointLineUnlit (mesh.pointLineUnlit): points and lines WITHOUT a NORMAL attribute are drawn WITHOUT lighting, as the sum of the base colour
 * (times COLOR_0 when present) and the emissive value (gap-audit row G32, Specification.adoc "Point and Line Materials" l.2981-2986).
 *
 * That rule is a SHOULD ("the following conventions are RECOMMENDED"), so a failing cell is a quality finding against a SHOULD, not a conformance error;
 * the behaviour is declared as such. The point / line SIZE is not specified (SHOULD be one pixel), so the glyph is made DENSE: a 0.12 x 0.12 field of
 * lines (0.0012 apart) or points (0.0012 apart in x and y), every output pixel is covered by several of them in any viewer that draws them one pixel wide
 * or wider. The harness stages the cell with `lighting: "asset"` (no light at all): an unlit viewer shows the pass green, a viewer that lights the
 * normal-less primitive shows black (nothing lights it). Red is not available as a failure colour here: a lit shader has no texture to reveal a ghost X on
 * a one-pixel primitive and the pass colour is the sum of the same terms, so the failures read "not green" (black); the cell is therefore a weak oracle by
 * construction and says so in its marker sample points (80 percent of a dense field must read green).
 *
 *   source  base      baseColorFactor = green, no COLOR_0, no emissive
 *           color0    baseColorFactor white, COLOR_0 = green: the COLOR_0 factor of the sum
 *           emissive  baseColorFactor black, emissiveFactor = green: the emissive term of the sum
 * mode LINES | POINTS. Mutants are baked: the pass colour a viewer that lights the primitive / ignores COLOR_0 / ignores emissive would show.
 * `unlitColour` below is an independent CPU reader of the glTF JSON (the evaluator draws triangles only).
 */
import { classifyColour } from "../../raster/markers";
import { linearToSrgb8 } from "../../oracle/material";
import type { Colour, SamplePoint } from "../../oracle/types";
import { CHECK_Z, GREEN_FACTOR, mutant } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";

const F = 0.12;
const PITCH = 0.0012;
const N = Math.round(F / PITCH) + 1;
const SAMPLES: SamplePoint[] = [[0.1, 0.1], [0.5, 0.1], [0.9, 0.1], [0.1, 0.5], [0.5, 0.5], [0.9, 0.5], [0.1, 0.9], [0.5, 0.9], [0.9, 0.9], [0.3, 0.7], [0.7, 0.3]].map(([s, t]) => ({ s, t }));

const sourceOf = (p: Params) => String(p.source);

/** Unlit colour class of the glyph as a spec-following viewer draws it: (base * COLOR_0) + emissive, then the sRGB transfer. */
export function unlitColour(j: GltfJson): Colour {
  const prim = j.meshes.find((m: GltfJson) => m.name === "check.glyph").primitives[0];
  const mat = j.materials[prim.material];
  const base: number[] = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
  const col = prim.attributes.COLOR_0 !== undefined ? [0, GREEN_FACTOR[1], GREEN_FACTOR[2]] : [1, 1, 1]; // the baked COLOR_0 is the green factor (every row identical)
  const em: number[] = mat.emissiveFactor ?? [0, 0, 0];
  const rgb = [0, 1, 2].map((k) => linearToSrgb8(Math.min(1, base[k] * col[k] + em[k])));
  return classifyColour(rgb) as Colour;
}

export const pointLineUnlit: FeatureModule = registerFeature({
  id: "mesh.pointLineUnlit",
  group: "Mesh_PointLineUnlit",
  summary: "SHOULD: points and lines without NORMAL are unlit (base colour x COLOR_0 + emissive). A dense one-pixel glyph over a cell with no lights reads green when unlit, black when the viewer lights it.",
  axes: [
    { name: "mode", values: ["LINES", "POINTS"] },
    { name: "source", values: ["base", "color0", "emissive"] }
  ],
  oracle: "reveal",
  lighting: "asset",
  covers: [
    "mesh.primitive.mode=POINTS", "mesh.primitive.mode=LINES", "material.emissiveFactor", "material.pbrMetallicRoughness.baseColorFactor", "mesh.primitive.attributes=COLOR_0",
    "behaviour.points-lines-unlit-without-normals"
  ],
  coverWhere: {
    "mesh.primitive.mode=POINTS": { mode: ["POINTS"] },
    "mesh.primitive.mode=LINES": { mode: ["LINES"] },
    "material.emissiveFactor": { source: ["emissive"] },
    "material.pbrMetallicRoughness.baseColorFactor": { source: ["base"] },
    "mesh.primitive.attributes=COLOR_0": { source: ["color0"] }
  },
  coverNotes: {
    "behaviour.points-lines-unlit-without-normals": "SHOULD (the spec RECOMMENDS it, l.2981-2986). A dense glyph is judged at sample points: a failing viewer shows black, there is no red failure colour, so the cell is not a strict oracle for the exact shading, only for 'lit or not lit'."
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    const lines = p.mode === "LINES";
    const pos: number[] = [];
    if (lines) {
      for (let i = 0; i < N; i++) {
        const y = -F / 2 + i * PITCH;
        pos.push(-F / 2, y, CHECK_Z, F / 2, y, CHECK_Z);
      }
    } else {
      for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) pos.push(-F / 2 + k * PITCH, -F / 2 + i * PITCH, CHECK_Z);
    }
    const n = pos.length / 3;
    const attributes: Record<string, number> = { POSITION: doc.addPositions(pos, [-F / 2, -F / 2, CHECK_Z], [F / 2, F / 2, CHECK_Z]) };
    const src = sourceOf(p);
    if (src === "color0") attributes.COLOR_0 = doc.addFloats(Array.from({ length: n }, () => GREEN_FACTOR).flat(), "VEC4");
    const material = cell.scene.material({ name: `glyph-${src}`, baseColorFactor: src === "base" ? GREEN_FACTOR : src === "color0" ? [1, 1, 1, 1] : [0, 0, 0, 1] });
    if (src === "emissive") doc.json.materials[material].emissiveFactor = [GREEN_FACTOR[0], GREEN_FACTOR[1], GREEN_FACTOR[2]];
    const mesh = doc.push("meshes", { name: "check.glyph", primitives: [{ attributes, material, mode: lines ? 1 : 0 }] });
    cell.addChild(cell.scene.node({ name: "check.glyph", mesh }));
    cell.addMarker({ id: "glyph", oracle: "reveal", box: cell.boxOf([0, 0], [F, F], 2), expected: "green", samplePoints: SAMPLES });
  },
  mutants: [
    mutant({
      id: "lit-without-lights", description: "Viewer shades the normal-less primitive with lighting (the scene has no light): the base colour contributes nothing and the glyph is black",
      effective: (p) => sourceOf(p) !== "emissive",
      rewrite: (j, p) => sourceOf(p) !== "emissive" && j.materials.forEach((m: GltfJson) => m.name?.startsWith("glyph") && ((m.pbrMetallicRoughness ??= {}).baseColorFactor = [0, 0, 0, 1]))
    }),
    mutant({
      id: "color0-ignored", description: "Viewer ignores COLOR_0 on points and lines (the white base colour shows)",
      effective: (p) => sourceOf(p) === "color0",
      rewrite: (j, p) => sourceOf(p) === "color0" && j.meshes.forEach((m: GltfJson) => m.primitives.forEach((pr: GltfJson) => delete pr.attributes.COLOR_0))
    }),
    mutant({
      id: "emissive-ignored", description: "Viewer ignores the emissive term on points and lines (the black base colour shows)",
      effective: (p) => sourceOf(p) === "emissive",
      rewrite: (j, p) => sourceOf(p) === "emissive" && j.materials.forEach((m: GltfJson) => delete m.emissiveFactor)
    })
  ]
});
