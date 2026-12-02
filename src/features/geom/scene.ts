/**
 * Scene (scene.default): which scene a viewer loads.
 *
 * The default scene holds the whole cell (red X below, green ✓ in front). With two scenes the other one
 * holds only a decoy red X plate at the same place, 0.01 in FRONT of the ✓ plate, so a viewer that picks
 * the wrong scene (or merges all scenes) shows the red X. `scene` omitted is only generated with a single
 * scene: with several scenes the spec leaves the choice to the implementation.
 *
 * A sheet cannot hold several scenes per cell, so this group has no sheet (sheet: false).
 */
import type { Doc } from "../../builder/doc";
import { LAYER_DZ } from "../../cell/cell";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, CHECK_LAYER, CHECK_SIZE, CHECK_TL, geomImage, mutant, NEAREST_CLAMP, X_TL } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";

/** Index of the scene a conforming viewer loads. */
export const defaultScene = (p: Params): number => (p.sceneProp === "omitted" ? 0 : Number(p.sceneProp));

export const scene: FeatureModule = registerFeature({
  id: "scene.default",
  group: "Scene",
  summary: "Default scene selection: `scene` 0 / 1 / omitted with one or two scenes (the non-default scene holds a red X).",
  axes: [
    { name: "sceneProp", values: [0, 1, "omitted"] },
    { name: "scenes", values: [1, 2] }
  ],
  valid: (p) => {
    if (p.sceneProp === 1 && p.scenes === 1) return "scene=1 needs two scenes";
    if (p.sceneProp === "omitted" && p.scenes === 2) return "with several scenes and no `scene` property the choice is implementation-defined";
    return true;
  },
  oracle: "reveal",
  covers: [
    "glTF.scene",
    "scene.nodes",
    "behaviour.default-scene",
    "asset.version",
    "glTF.asset"
  ],
  coverWhere: {
    "scene.nodes": { scenes: ["2"] },
    "asset.version": "implicit",
    "glTF.asset": "implicit"
  },
  sheet: false,
  build(p, cell) {
    addXPlate(cell);
    cell.addQuad({
      name: "check.plate",
      center: [0, 0],
      size: [CHECK_SIZE, CHECK_SIZE],
      layer: CHECK_LAYER,
      material: { name: ATLAS_TL, image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP },
      uv: CHECK_TL
    });
    addCheckMarker(cell, { oracle: "reveal" });
    if (p.scenes === 2) {
      // decoy (not a child of the cell): a red X plate in front of the ✓ plate, placed in the non-default scene
      const mesh = cell.scene.quadMesh("x.decoy", CHECK_SIZE, CHECK_SIZE, atlasMaterial(cell, ATLAS_TL), X_TL);
      cell.scene.node({ name: "scene.decoy", mesh, translation: [0, 0, (CHECK_LAYER + 1) * LAYER_DZ] });
    }
  },
  finalize(p, doc: Doc) {
    const cellRoot = doc.json.scenes[0].nodes[0];
    if (p.scenes === 2) {
      const decoy = doc.json.nodes.findIndex((n: { name: string }) => n.name === "scene.decoy");
      const d = defaultScene(p);
      const list = [{ name: "decoy", nodes: [decoy] }];
      list.splice(d, 0, { name: "default", nodes: [cellRoot] });
      doc.json.scenes = list;
    }
    if (p.sceneProp === "omitted") delete doc.json.scene;
    else doc.json.scene = defaultScene(p);
  },
  mutants: [
    mutant({
      id: "ignores-scene-property",
      description: "Viewer ignores `scene` and always loads scenes[0]",
      effective: (p) => p.scenes === 2 && defaultScene(p) === 1,
      rewrite: (j) => delete j.scene
    }),
    mutant({
      id: "loads-last-scene",
      description: "Viewer loads the last scene",
      effective: (p) => p.scenes === 2 && defaultScene(p) === 0,
      rewrite: (j) => (j.scene = j.scenes.length - 1)
    }),
    mutant({
      id: "renders-all-scenes",
      description: "Viewer renders every scene at once instead of only the default one",
      effective: (p) => p.scenes === 2,
      evalOptions: { allScenes: true }
    })
  ]
});
