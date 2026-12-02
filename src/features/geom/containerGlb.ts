/**
 * Container_GLB (container.glb): the binary glTF container (Specification.adoc l.3769-3840 "GLB File Format Specification").
 * Container oracle: the harness loads the glTF-Binary file itself (module.container = "glb"), and the plate only shows the ✓ when
 * the BIN chunk is located and read correctly. The rest of the cell is the Buffer_Layout plate (tight POSITION / TEXCOORD_0 views,
 * indices, the atlas PNG in the BIN chunk after the geometry).
 *
 * jsonPad   how the JSON chunk is padded to a multiple of 4 (l.3811: "can be padded with any valid JSON whitespace: space, tab, LF, CR"):
 *           spaces      the minimum number of spaces, at least one (so a viewer that forgets the padding is off by 1..4 bytes);
 *           spaces+8    8 more spaces than needed: the BIN chunk header sits 8 bytes later than "end of the JSON text, rounded up", so a viewer
 *                       must walk the chunks by `chunkLength`, not by the JSON string length;
 *           tab-lf-cr   the padding cycles tab, LF, CR (+4 bytes): valid JSON whitespace that is not a space.
 * binTail   0..3 extra bytes at the end of the glTF buffer that no bufferView references (l.3833: "the byte length of the corresponding glTF
 *           buffer can be less than the byte length of the chunk"): buffer.byteLength is then not a multiple of 4 and the BIN chunk is zero-padded
 *           up to 3 bytes beyond it. A viewer that insists on chunkLength == byteLength rejects the file.
 *
 * Checked with the Khronos glTF-Validator (0 errors, 0 warnings for every combination above). NOT usable because the validator warns: a BIN
 * chunk bigger than the buffer by 4 or more bytes (BUFFER_GLB_CHUNK_TOO_BIG), an unknown chunk type after BIN (GLB_UNKNOWN_CHUNK_TYPE), a GLB without
 * a BIN chunk whose buffer is a data URI (DATA_URI_GLB), and buffer 1 as a data URI (existing Buffer_Layout restriction).
 * The glTF / glTF-Embedded renditions of these cells are plain plates (only the GLB carries the container variation; the harness renders the GLB).
 * Mutants rewrite the GLB bytes (`rewriteGlb`): the BIN data as a viewer reads it that does not honour the JSON padding or the BIN chunk.
 */
import { T_BIN, T_JSON, glbRaw, glbToEmbeddedJson, parseGlb } from "../../builder/glb";
import { concat } from "../../builder/bytes";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, normalsZ } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";

const JSON_PADS = ["spaces", "spaces+8", "tab-lf-cr"] as const;
const PAD_OPTS = {
  spaces: { atLeast1: true },
  "spaces+8": { atLeast1: true, extra: 8 },
  "tab-lf-cr": { atLeast1: true, extra: 4, chars: "\t\n\r" }
} as const;

/** The padding bytes after the JSON text of the GLB's JSON chunk. */
function jsonPadOf(glb: Uint8Array): number {
  const chunk = parseGlb(glb).chunks[0].bytes;
  let end = chunk.length;
  while (end > 0 && [0x20, 0x09, 0x0a, 0x0d].includes(chunk[end - 1])) end--;
  return chunk.length - end;
}
/** Re-assemble `glb` with the BIN chunk payload replaced. */
const withBin = (glb: Uint8Array, fn: (bin: Uint8Array) => Uint8Array): Uint8Array => {
  const { chunks } = parseGlb(glb);
  return glbRaw(chunks.map((c) => (c.type === T_BIN ? { type: c.type, bytes: fn(c.bytes) } : c)));
};

const mutants: Mutant[] = [
  {
    id: "bin-offset-ignores-json-padding",
    description: "Viewer locates the BIN data right after the JSON TEXT (ignores the JSON chunk's whitespace padding): its buffer starts a few bytes early",
    mutate: (p) => ({ ...p, viewer: "bin-offset-ignores-json-padding" }),
    // the viewer's buffer = the padding bytes followed by the real data: every offset is shifted by the padding length
    rewriteGlb: (glb) => {
      const pad = jsonPadOf(glb);
      return withBin(glb, (bin) => concat([new Uint8Array(pad).fill(0x20), bin]));
    }
  },
  {
    id: "ignores-bin-chunk",
    description: "Viewer does not read the GLB-stored BIN chunk (buffer 0 is empty)",
    mutate: (p) => ({ ...p, viewer: "ignores-bin-chunk" }),
    rewriteGlb: (glb) => withBin(glb, (bin) => new Uint8Array(bin.length))
  }
];

export const containerGlb: FeatureModule = registerFeature({
  id: "container.glb",
  group: "Container_GLB",
  summary: "Binary glTF container: JSON chunk padded with spaces / extra spaces / tab-LF-CR, BIN chunk padded beyond the buffer's byteLength. The plate shows the check only if the BIN chunk is located and read correctly.",
  axes: [
    { name: "jsonPad", values: [...JSON_PADS] },
    { name: "binTail", values: [0, 1, 2, 3] }
  ],
  oracle: "occlude",
  container: "glb",
  sheet: false,
  covers: ["behaviour.glb-container", "buffer.byteLength", "buffer.uri"],
  coverWhere: { "buffer.byteLength": { binTail: ["1", "2", "3"] }, "buffer.uri": "implicit" },
  coverNotes: {
    "buffer.byteLength": "buffer.byteLength shorter than the BIN chunk (up to 3 bytes of padding) is loaded; no mutant can show a viewer that rejects it, so the verifying mutants isolate the JSON padding / BIN location only",
    "behaviour.glb-container": "GLB chunk walk (JSON chunkLength vs JSON text length) is verified; unknown trailing chunks and BIN-less GLBs are not testable without a validator warning"
  },
  finalize(p: Params, doc) {
    doc.glb = { jsonPad: PAD_OPTS[p.jsonPad as (typeof JSON_PADS)[number]], binTail: p.binTail as number };
  },
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const pts = corners();
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(pts.flat(), ...(Object.values(bounds(pts)) as [number[], number[]])),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_BL).flat()),
      NORMAL: normalsZ(doc, 4)
    };
    const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
    const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
    void p; void T_JSON; void glbToEmbeddedJson;
  },
  mutants
});
