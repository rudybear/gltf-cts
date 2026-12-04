/**
 * GLB containers with external data and oversized chunks (audit G07, G08; glTF-Sample-Assets issue #76 "Lack of binary glTF examples with external data").
 *
 * container.glbExternal (G07, Specification.adoc l.1040-1063): in a GLB only buffer 0 WITHOUT `uri` is the BIN chunk; every other buffer, and every image,
 * may be an external file next to the .glb (the glTF-Binary directory is served over http by the harness).
 *   buffer1          POSITION + TEXCOORD_0 in buffer 1 = geometry.bin (the BIN chunk holds the rest)
 *   image            the check atlas is atlas.png (the BIN chunk holds all geometry)
 *   buffer1+image    both
 *   buffer0-no-bin   buffer 0 itself is main.bin (it has a uri, so it is NOT the GLB-stored buffer): a GLB with no BIN chunk at all
 * Decoy files next to the real ones (`*.decoy.*`: the red X atlas, geometry with the plate shifted aside) are what a viewer that ignores the uri of a GLB's
 * non-zero buffer / image (or of buffer 0) would use; the mutant rewrites the uri to the decoy.
 *
 * container.glbSlack (G08, l.1029, l.3833-3877, l.3839): only bytes [0, byteLength) of a buffer belong to it; the BIN chunk MAY be larger than the buffer; chunks of
 * other types MAY follow the BIN chunk and must be skipped.
 *   bin-slack         the BIN chunk is 16 bytes (4-aligned, not just padding) longer than buffer.byteLength
 *   unknown-chunk     an unknown chunk type follows the BIN chunk
 *   both
 *   external-longer   buffer 1 is geometry.bin, a file 16 bytes longer than byteLength
 * Both modules need `external: "glTF-Binary"` for the harness (external files / the viewer reads the .glb bytes from an http URL, like a browser would).
 * The validator warns about the oversized chunk (BUFFER_GLB_CHUNK_TOO_BIG), the unknown chunk type (GLB_UNKNOWN_CHUNK_TYPE): accepted in src/validate.ts, they are
 * exactly what the spec allows. A viewer that REJECTS such a file shows nothing: the mutants model the wrong READING of the chunks / file, which is visible.
 */
import { concat } from "../../builder/bytes";
import type { Doc } from "../../builder/doc";
import { mapGlbJson, parseGlb, T_BIN, glbRaw } from "../../builder/glb";
import { ATLAS_TL } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { checkPositionOffset, decoyGeometryBytes, plateGeometryBytes, plateInBuffer1, shiftedPositions, standardPlate } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const CASES = ["buffer1", "image", "buffer1+image", "buffer0-no-bin"] as const;
const hasBuffer1 = (c: string) => c === "buffer1" || c === "buffer1+image";
const hasImage = (c: string) => c === "image" || c === "buffer1+image";

/**
 * Every image of these assets is an external file (the label images and the X plate atlas; only the check atlas varies in container.glbExternal): the BIN chunk and the
 * external buffers then hold geometry only, so a mutant that shifts or replaces a buffer garbles geometry (the plate misses the X) without corrupting embedded PNGs
 * (an engine that cannot decode a corrupted image refuses the whole mutant asset, which would prove nothing).
 */
function externalImages(doc: Doc): void {
  for (const img of doc.images) img.external = { uri: `${img.name}.png`, file: `${img.name}.png` };
}

/** GLB-level mutant: a viewer that reads the JSON of a GLB but takes `uri`s of buffers / images in it as if they were absent. */
const glbJson = (fn: (j: any, p: Params) => void) => (glb: Uint8Array, p: Params): Uint8Array => mapGlbJson(glb, (j) => fn(j, p));

export const containerGlbExternal: FeatureModule = registerFeature({
  id: "container.glbExternal",
  group: "Container_GLB_External",
  summary: "A GLB whose buffer 1, image or even buffer 0 is an external file: the viewer must load the neighbours of the .glb (and a GLB without a BIN chunk).",
  axes: [{ name: "external", values: [...CASES] }],
  oracle: "occlude",
  container: "glb",
  external: "glTF-Binary",
  unsupportedFormats: () => ["glTF", "glTF-Embedded"],
  sheet: false,
  covers: ["behaviour.glb-external-resources", "behaviour.glb-container", "buffer.uri", "image.uri"],
  coverWhere: {
    "behaviour.glb-container": "implicit",
    "buffer.uri": { external: ["buffer1", "buffer1+image", "buffer0-no-bin"] },
    "image.uri": { external: ["image", "buffer1+image"] }
  },
  coverNotes: { "behaviour.glb-external-resources": "glTF-Sample-Assets #76: the GLB convention (self-contained) is not a spec rule; buffers other than the GLB-stored one and images may be external (l.1040-1063)" },
  build(p, cell) {
    const c = p.external as string;
    if (hasBuffer1(c)) plateInBuffer1(cell, { external: { uri: "geometry.bin", file: "geometry.bin" } });
    else standardPlate(cell);
  },
  finalize(p: Params, doc) {
    const c = p.external as string;
    externalImages(doc);
    if (hasImage(c)) {
      const img = doc.images.find((i) => i.name === "geom_atlas_bl")!;
      img.external = { uri: "atlas.png", file: "atlas.png" };
      doc.extraFiles.set("atlas.decoy.png", doc.images.find((i) => i.name === ATLAS_TL)!.bytes);
    }
    if (hasBuffer1(c)) doc.extraFiles.set("geometry.decoy.bin", decoyGeometryBytes());
    if (c === "buffer0-no-bin") {
      doc.buffer0External = { uri: "main.bin", file: "main.bin" };
      doc.extraFiles.set("main.decoy.bin", shiftedPositions(doc.bin(), checkPositionOffset(doc.json)));
    }
  },
  mutants: [
    {
      id: "external-buffer-ignored",
      description: "Viewer resolves a GLB's external buffer to the wrong file (the decoy with the plate shifted aside)",
      mutate: (p) => (hasBuffer1(p.external as string) || p.external === "buffer0-no-bin" ? { ...p, viewer: "external-buffer-ignored" } : p),
      rewriteGlb: glbJson((j, p) => {
        const k = p.external === "buffer0-no-bin" ? 0 : 1;
        j.buffers[k].uri = j.buffers[k].uri.replace(/\.bin$/, ".decoy.bin");
      })
    },
    {
      id: "external-image-ignored",
      description: "Viewer resolves a GLB's external image to the wrong file (the red X atlas)",
      mutate: (p) => (hasImage(p.external as string) ? { ...p, viewer: "external-image-ignored" } : p),
      rewriteGlb: glbJson((j) => { for (const im of j.images) if (im.uri === "atlas.png") im.uri = "atlas.decoy.png"; })
    }
  ]
});

const SLACK = 16;
const UNKNOWN_CHUNK = 0x54535443; // "CTST": no meaning to any reader
const SLACK_CASES = ["bin-slack", "unknown-chunk", "both", "external-longer"] as const;
const slack = (c: string) => c === "bin-slack" || c === "both";
const unknown = (c: string) => c === "unknown-chunk" || c === "both";

export const containerGlbSlack: FeatureModule = registerFeature({
  id: "container.glbSlack",
  group: "Container_GLB_Slack",
  summary: "Only [0, byteLength) of a buffer belongs to it: a BIN chunk 16 bytes longer than the buffer, an unknown chunk after the BIN chunk, an external .bin longer than byteLength.",
  axes: [{ name: "case", values: [...SLACK_CASES] }],
  oracle: "occlude",
  container: "glb",
  external: "glTF-Binary",
  unsupportedFormats: () => ["glTF", "glTF-Embedded"],
  sheet: false,
  covers: ["behaviour.glb-container", "behaviour.glb-chunk-slack", "buffer.byteLength"],
  coverWhere: { "behaviour.glb-chunk-slack": { case: ["bin-slack", "unknown-chunk", "both"] }, "buffer.byteLength": "implicit" },
  coverNotes: {
    "behaviour.glb-chunk-slack": "a viewer that rejects the file (BIN chunk != byteLength, unknown chunk) cannot be modelled by a visible mutant; the mutants model reading from the chunk end and taking the last chunk as the BIN chunk",
    "buffer.byteLength": "buffer.byteLength shorter than the resource (BIN chunk or external file)"
  },
  build(p, cell) {
    if (p.case === "external-longer") plateInBuffer1(cell, { external: { uri: "geometry.bin", file: "geometry.bin", fileTail: SLACK } });
    else standardPlate(cell);
  },
  finalize(p: Params, doc) {
    const c = p.case as string;
    externalImages(doc);
    if (slack(c)) doc.glb.binSlack = SLACK;
    if (unknown(c)) doc.glb.trailingChunks = [{ type: UNKNOWN_CHUNK, bytes: shiftedPositions(doc.bin(), checkPositionOffset(doc.json)) }];
    // what a correct viewer must find in the file for a viewer that anchors the buffer at the FILE END to see the real data: the real data shifted down by SLACK
    if (c === "external-longer") doc.extraFiles.set("geometry.shifted.bin", concat([plateGeometryBytes().subarray(SLACK), new Uint8Array(SLACK).fill(0xaa)]));
  },
  mutants: [
    {
      id: "reads-buffer-from-chunk-end",
      description: "Viewer takes the LAST byteLength bytes of the BIN chunk as the buffer (anchors it at the chunk end): the data is shifted by the slack",
      mutate: (p) => (slack(p.case as string) ? { ...p, viewer: "reads-buffer-from-chunk-end" } : p),
      rewriteGlb: (glb) => {
        const { chunks, json } = parseGlb(glb);
        const n = json.buffers[0].byteLength;
        return glbRaw(chunks.map((c) => (c.type === T_BIN ? { type: c.type, bytes: c.bytes.subarray(c.bytes.length - n) } : c)));
      }
    },
    {
      id: "last-chunk-is-bin",
      description: "Viewer takes the last chunk of the file as the BIN chunk (it does not check the chunk type): the unknown chunk's bytes become buffer 0",
      mutate: (p) => (unknown(p.case as string) ? { ...p, viewer: "last-chunk-is-bin" } : p),
      rewriteGlb: (glb) => {
        const { chunks } = parseGlb(glb);
        const last = chunks[chunks.length - 1];
        return glbRaw(chunks.map((c) => (c.type === T_BIN ? { type: c.type, bytes: last.bytes } : c)));
      }
    },
    {
      id: "reads-external-buffer-from-file-end",
      description: "Viewer takes the LAST byteLength bytes of an external buffer file as the buffer: the data is shifted by the extra bytes",
      mutate: (p) => (p.case === "external-longer" ? { ...p, viewer: "reads-external-buffer-from-file-end" } : p),
      rewriteGlb: (glb) => mapGlbJson(glb, (j) => { j.buffers[1].uri = "geometry.shifted.bin"; })
    }
  ]
});
