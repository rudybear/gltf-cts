/**
 * Accessor_NoStorage (accessor.noStorage, audit G11): an accessor with neither `bufferView` nor `sparse` is all zeros (Specification.adoc l.1146-1148, l.1573);
 * no data is read for it. glTF-Sample-Assets #312 suggests the skinned case.
 *   joints        skinned plate whose JOINTS_0 accessor has NO storage: every vertex uses joint 0 (the plate's only joint, translated 0.3 to the right), so the
 *                 skin moves the plate onto the red X. A viewer that drops the attribute draws the rigid mesh (authored 0.3 to the left of the X).
 *   morph-first   a plate with two morph targets, weights (1, 1): target 0 is a zero delta WITHOUT storage, target 1 moves the plate (authored 0.5 to the right) onto
 *   morph-last    the X. (Zero delta in the second position for morph-last.) A viewer that loses all targets when one has no storage leaves the plate off the X.
 * Oracle occlude.
 */
import { f32, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";
import { addSkin, invert, transformPoint } from "../geom/skinCommon";
import { mutant } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const DX = 0.3;
const MORPH_DX = 0.5;

export const accessorNoStorage: FeatureModule = registerFeature({
  id: "accessor.noStorage",
  group: "Accessor_NoStorage",
  summary: "An accessor without bufferView and without sparse is all zeros: a skinned plate with a storage-less JOINTS_0 (all joint 0), and a morph target whose delta accessor has no storage.",
  axes: [{ name: "kind", values: ["joints", "morph-first", "morph-last"] }],
  oracle: "occlude",
  sheet: false,
  covers: ["behaviour.accessor-without-storage-zero", "accessor.bufferView"],
  coverWhere: { "accessor.bufferView": "implicit" },
  coverNotes: { "behaviour.accessor-without-storage-zero": "l.1146-1148: an accessor with neither bufferView nor sparse is initialized with zeros" },
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const target = corners();
    if (p.kind === "joints") {
      const kit = addSkin(cell, { skel: {}, joints: [{ t: [DX, 0, 0] }], bind: [{}], skeletonSet: false });
      const inv = invert(kit.N[0]);
      const local = target.map((c) => transformPoint(inv, c).map((x) => Math.fround(x)));
      const b = bounds(local);
      const attributes: Record<string, number> = {
        POSITION: doc.addPositions(local.flat(), b.min, b.max),
        TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()),
        // all vertices use joint 0: JOINTS_0 carries no data at all (an accessor with no bufferView and no sparse is all zeros)
        JOINTS_0: doc.addAccessor({ componentType: CT.u8, count: 4, type: "VEC4" }),
        WEIGHTS_0: doc.addFloats([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], "VEC4")
      };
      void u8;
      const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4 }] });
      cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin: kit.skin }));
    } else {
      const base = target.map((c) => [c[0] + MORPH_DX, c[1], c[2]]);
      const b = bounds(base);
      const attributes: Record<string, number> = {
        POSITION: doc.addPositions(base.flat(), b.min, b.max),
        TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()),
        NORMAL: normalsZ(doc, 4)
      };
      const zero = () => doc.addAccessor({ componentType: CT.f32, count: 4, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] });
      const real = () => {
        const d = [-MORPH_DX, 0, 0];
        return doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
      };
      const targets = p.kind === "morph-first" ? [{ POSITION: zero() }, { POSITION: real() }] : [{ POSITION: real() }, { POSITION: zero() }];
      const mesh = doc.push("meshes", {
        name: "check.plate",
        primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets }],
        weights: [1, 1]
      });
      cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    }
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "drops-storage-less-joints",
      description: "Viewer drops a JOINTS_0 accessor that has no bufferView and draws the mesh rigid (ignores the skin)",
      effective: (p) => p.kind === "joints",
      rewrite: (j) => {
        j.nodes.forEach((n: any) => delete n.skin);
        j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => { delete pr.attributes.JOINTS_0; delete pr.attributes.WEIGHTS_0; }));
      }
    }),
    mutant({
      id: "drops-all-targets-when-one-has-no-storage",
      description: "Viewer discards the morph targets of a primitive when one target accessor has no bufferView (draws the base mesh)",
      effective: (p) => p.kind !== "joints",
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => delete pr.targets))
    })
  ]
});
