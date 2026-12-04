/**
 * Image_UnknownFormat (image.unknownFormat, audit G53): "Image resources of unknown formats cannot be used by glTF textures unless explicitly enabled by extensions
 * or future Specification versions. However, such image resources MAY be present in glTF assets" (Specification.adoc l.2395; l.2398-2400: they could even stay
 * unused). The asset has an `images[]` entry whose resource is in an unknown format (media type `image/x-cts-unknown`, 32 bytes of text):
 *   unreferenced          nothing refers to the image
 *   extension-referenced  an unknown extension object on a node refers to the image's index (custom extension objects may use images, l.2398-2400)
 * (A texture that refers to the image is NOT generated: textures cannot use images of unknown formats, so the validator rightly reports an error.)
 * A viewer that decodes every image up front fails to load the asset (the plate is missing). The image is stored as a bufferView in every format (a data URL's
 * media type MUST match its content, which the validator cannot check for an unknown format). The validator warns IMAGE_UNRECOGNIZED_FORMAT / VALUE_NOT_IN_LIST
 * (accepted in src/validate.ts).
 */
import { enc } from "../../builder/bytes";
import { registerFeature } from "../registry";
import type { FeatureModule } from "../types";
import { dropCheckPlate, mutant, standardPlate } from "./common";

export const imageUnknownFormat: FeatureModule = registerFeature({
  id: "image.unknownFormat",
  group: "Image_UnknownFormat",
  summary: "An unused image of an unknown format (unreferenced, or referenced only by an unknown extension object) must not stop the asset from loading.",
  axes: [{ name: "use", values: ["unreferenced", "extension-referenced"] }],
  extensionsUsed: ["CTS_unknown_alpha"],
  oracle: "occlude",
  sheet: false,
  covers: ["image.mimeType", "behaviour.unknown-image-format-ignored"],
  coverWhere: { "image.mimeType": "implicit" },
  coverNotes: { "behaviour.unknown-image-format-ignored": "l.2395: images of unknown formats MAY be present when unused; an engine that decodes every image of the asset (the Khronos Sample Renderer loads all images) cannot load it" },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p, doc) {
    const image = doc.addImage("unknown_format", enc.encode("CTS unknown image format: 32 B"), "image/x-cts-unknown", "bufferView");
    if (p.use === "extension-referenced") doc.json.nodes.find((n: { name?: string }) => n.name === "check.plate").extensions = { CTS_unknown_alpha: { image } };
  },
  mutants: [
    mutant({
      id: "rejects-unknown-image-format",
      description: "Viewer decodes every image of the asset and refuses it because one is not PNG or JPEG: the plate is not drawn",
      effective: () => true,
      rewrite: dropCheckPlate
    })
  ]
});
