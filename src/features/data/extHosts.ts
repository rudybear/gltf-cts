/**
 * Extensions_UnknownHosts (ext.unknownHosts, audit G80): an unknown, not required extension (listed in `extensionsUsed`) on kinds of objects that ext.unknown does
 * not cover: accessor, bufferView, buffer, image, sampler, animation, animation channel, channel target, camera, skin and asset. Every glTF object MAY carry
 * `extensions` (Specification.adoc l.3640-3700); a viewer that does not know the extension ignores it.
 * Mutants: for accessor / bufferView / buffer / image the extension "applies" (the plate's POSITION data or the check atlas is redirected to a decoy: the same plate
 * shifted aside, the red X atlas) - what a viewer that interpreted an unknown extension as core data would show; for every host `rejects-unknown-extension-object`
 * models a viewer that fails on an extension object it does not expect (the other hosts have no visible override).
 */
import { f32 } from "../../builder/bytes";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson } from "../types";
import { addInertObjects, hostObject } from "./hosts";
import { checkPositionOffset, dropCheckPlate, mutant, patchBuffer0, shiftedPositions, standardPlate } from "./common";
import { bounds, corners } from "../geom/common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const HOSTS = ["accessor", "bufferView", "buffer", "image", "sampler", "animation", "channel", "channelTarget", "camera", "skin", "asset"] as const;
const NAME = "CTS_unknown_alpha";
const SEMANTIC = new Set(["accessor", "bufferView", "buffer", "image"]);
const checkPos = (j: GltfJson) => j.meshes.find((m: any) => m.name === "check.plate").primitives[0].attributes.POSITION;
const decoyView = (j: GltfJson) => j.bufferViews.findIndex((v: any) => v.name === "decoy.positions");

export const extUnknownHosts: FeatureModule = registerFeature({
  id: "ext.unknownHosts",
  group: "Extensions_UnknownHosts",
  summary: "An unknown, not required extension object on an accessor, bufferView, buffer, image, sampler, animation, channel, channel target, camera, skin or asset is ignored: the plate shows the check.",
  axes: [{ name: "host", values: [...HOSTS] }],
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [NAME],
  covers: ["glTFProperty.extensions", "behaviour.unknown-extensions-ignored"],
  coverNotes: {
    "glTFProperty.extensions": "unknown extension objects on eleven more kinds of object (ext.unknown covers root, scene, node, mesh, primitive, material, texture)",
    "behaviour.unknown-extensions-ignored": "the validator reports UNSUPPORTED_EXTENSION as INFO for the unknown name; for hosts without a visible override (sampler, animation, channel, channel target, camera, skin, asset) the mutant models a refusing viewer"
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    standardPlate(cell);
    // decoy: the plate's POSITION data shifted aside, in its own view (an unreferenced bufferView)
    const pts = corners().map((c) => [c[0] + 5, c[1], c[2]]);
    doc.addView(f32(pts.flat()), { target: 34962, name: "decoy.positions" });
    void bounds;
    void p;
  },
  finalize(p, doc) {
    addInertObjects(doc);
    hostObject(doc, p.host as any).extensions = { [NAME]: { note: "unknown extension: a viewer that applies this payload fails the test" } };
  },
  mutants: [
    mutant({
      id: "applies-unknown-extension",
      description: "Viewer interprets the unknown extension as core data: the plate's POSITION accessor / bufferView / buffer or the check atlas image is redirected to its decoy",
      effective: (p) => SEMANTIC.has(p.host as string),
      rewrite: (j, p) => {
        switch (p.host) {
          case "accessor": j.accessors[checkPos(j)].bufferView = decoyView(j); break;
          case "bufferView": j.bufferViews[j.accessors[checkPos(j)].bufferView].byteOffset = j.bufferViews[decoyView(j)].byteOffset; break;
          case "buffer": patchBuffer0(j, (b) => shiftedPositions(b, checkPositionOffset(j))); break;
          case "image": {
            const x = j.materials.find((m: any) => m.name === "x").pbrMetallicRoughness.baseColorTexture;
            const check = j.materials.find((m: any) => m.name === "geom_atlas_bl").pbrMetallicRoughness.baseColorTexture;
            j.images[j.textures[check.index].source].uri = j.images[j.textures[x.index].source].uri;
          }
        }
      }
    }),
    mutant({
      id: "rejects-unknown-extension-object",
      description: "Viewer refuses (or drops) the asset because an object carries an extension it does not know: the plate is not drawn",
      effective: () => true,
      rewrite: dropCheckPlate
    })
  ]
});
