/**
 * Accessor_HighIndex (accessor.highIndex, audit G14): index values above 65535 (UNSIGNED_INT indices; values up to 2^32 - 2 are valid, Specification.adoc
 * l.1743-1747). The vertex array has 65540 vertices; vertices 0..3 are a DECOY (the plate shifted aside), vertices 65536..65539 are the real plate and the
 * indices are (65536, 65537, 65538, 65536, 65538, 65539). A viewer that truncates indices to 16 bits draws the decoy and the red X shows. About 1.6 MB: one asset.
 */
import { u32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, CHECK_BL, corners, cornerUvs } from "../geom/common";
import { addU16Accessor } from "../geom/skinCommon";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";
import { mutant } from "./common";

const N = 65540;
const FIRST = 65536;
export const accessorHighIndex: FeatureModule = registerFeature({
  id: "accessor.highIndex",
  group: "Accessor_HighIndex",
  summary: "UNSIGNED_INT indices above 65535: the plate's vertices sit at 65536..65539, a decoy plate at 0..3; indices truncated to 16 bits pick the decoy.",
  axes: [{ name: "indices", values: ["u32-above-65535"] }],
  oracle: "occlude",
  sheet: false,
  covers: ["accessor.componentType=5125", "behaviour.high-indices"],
  coverNotes: { "behaviour.high-indices": "an index buffer of UNSIGNED_INT values above 65535 (l.1743-1747); a viewer that keeps 16 bits of the index reads the decoy vertices" },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const pts = corners();
    const uvs = cornerUvs(CHECK_BL);
    const pos = new Array<number>(N * 3).fill(0);
    const uv = new Array<number>(N * 2).fill(0);
    pts.forEach((c, i) => {
      pos.splice((FIRST + i) * 3, 3, ...c);
      pos.splice(i * 3, 3, c[0] + 5, c[1], c[2]); // decoy: the same plate, off to the side
      uv.splice((FIRST + i) * 2, 2, ...uvs[i]);
      uv.splice(i * 2, 2, ...uvs[i]);
    });
    // unused vertices stay at the origin (never indexed); min / max of POSITION cover them. No NORMAL: flat normals are used (l.1818-1823), which keeps the asset at ~1.3 MB
    const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k).map(Math.fround)));
    const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k).map(Math.fround)));
    const attributes: Record<string, number> = { POSITION: doc.addPositions(pos, min, max), TEXCOORD_0: doc.addTexCoords(uv) };
    const indices = doc.addAccessor({ bufferView: doc.addView(u32([FIRST, FIRST + 1, FIRST + 2, FIRST, FIRST + 2, FIRST + 3]), { target: 34963 }), componentType: CT.u32, count: 6, type: "SCALAR" });
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "indices-truncated-to-16-bit",
      description: "Viewer keeps only the low 16 bits of an UNSIGNED_INT index (65536 reads vertex 0): the decoy plate is drawn",
      effective: () => true,
      rewrite: (j) => {
        for (const m of j.meshes) for (const pr of m.primitives) if (pr.indices !== undefined && j.accessors[pr.indices].componentType === 5125) pr.indices = addU16Accessor(j, [0, 1, 2, 0, 2, 3]);
      }
    })
  ]
});
