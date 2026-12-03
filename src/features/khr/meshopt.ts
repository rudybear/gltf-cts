/**
 * KHR_meshopt_compression (ext.meshopt, release candidate). Spec: gltf/extensions/2.0/Khronos/KHR_meshopt_compression/README.md
 *   l.37-59   a bufferView's extension overrides the data source: buffer / byteOffset / byteLength of the COMPRESSED bytes, plus byteStride, count, mode, filter;
 *             the parent bufferView (buffer, byteOffset, byteLength, byteStride, target) describes the layout of the DECOMPRESSED data and may point at
 *             uncompressed fallback bytes in another buffer
 *   l.65-89   properties and constraints: parent byteLength == byteStride x count; ATTRIBUTES stride 4..256 and %4; TRIANGLES count %3; TRIANGLES / INDICES stride 2 or 4
 *             and filter NONE; OCTAHEDRAL stride 4 / 8; QUATERNION 8; EXPONENTIAL %4; COLOR 4 / 8
 *   l.97-117  modes 0 ATTRIBUTES, 1 TRIANGLES, 2 INDICES; filters 0 NONE (default), 1 OCTAHEDRAL, 2 QUATERNION, 3 EXPONENTIAL, 4 COLOR
 *   l.119     "the filter is applied after the attribute decoder ... the resulting data can then be used according to the referencing accessors"
 *   l.121     with filters the accessor min / max are exact for the FALLBACK data, not necessarily for the decoded data
 *   l.127-157 fallback buffers: the parent view must reference a valid buffer; a buffer without uri (placeholder, index >= 1 in a GLB) means no fallback data and then the
 *             extension must be REQUIRED; `fallback: true` on a buffer tags it (all references from views that carry the extension, none from the extension JSON)
 *   l.225-232 bitstream versions: header 0xa1 (version 1) or 0xa0 (version 0, identical to EXT_meshopt_compression)
 *   l.174     "this extension cleanly interacts with KHR_mesh_quantization": the normal-octahedral cases store int8 / int16 normals, which needs KHR_mesh_quantization (required)
 *
 * Design (occlude family): the ✓ plate (4 vertices, 2 triangles, src/features/khr/compressedSources.ts) exists only in the compressed streams, in buffer 0 (the GLB BIN chunk).
 *   form=optional  the parent views point at a SECOND buffer tagged `fallback: true` that holds a DECOY (positions on a diagonal, clockwise indices, X-tile UVs, normals
 *                  facing away, white vertex colour). A viewer that ignores the extension draws the decoy: the red X stays visible.
 *   form=required  the second buffer is a placeholder without uri (`fallback: true`), the extension is in extensionsRequired. No viewer may read data from it.
 * Cases: attributes (separate POSITION / TEXCOORD_0 views, TRIANGLES indices), interleaved (one stride-20 view), tri32 / seq16 / seq32 (index modes and widths), mixed (the
 * indices stay plain: compressed and uncompressed views side by side), exponential (EXPONENTIAL filter on float positions), oct8 / oct16 (OCTAHEDRAL on int8 / int16 normals,
 * KHR_mesh_quantization; lit staging), color8 / color16 (COLOR filter on COLOR_0, orange tile x (0,1,1) = green). bitstream v1 (default) and v0 (baseline cases).
 * Mutants (JSON rewrites): ignores the extension, does not decode the vertex views / the index views (the fallback is used), skips the filter (EXPONENTIAL / COLOR: the
 * raw filter output is read), ignores byteStride=... The test (tests/khrCompression.test.ts) decodes every stream with the real meshoptimizer decoder and applies the spec's
 * rules to the asset JSON (a reference viewer), then evaluates the plain result with the CPU scene evaluator.
 * Encoder: meshoptimizer 1.3.0 in scripts/gen-compressed.ts (deterministic); the committed bytes live in src/features/khr/blobs/meshopt.ts.
 */
import { dataUri, fromB64 } from "../../builder/bytes";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { MESHOPT_BLOBS } from "./blobs/meshopt";
import { addPlate, f32, litIf, plateMaterial, POS_MAX, POS_MIN } from "./compressedCommon";
import { INDICES, MESHOPT_STREAMS, meshoptDecoy, meshoptKey, meshoptTruth, POSITIONS_ROT, uvRounded, type Look, type MeshoptStream } from "./compressedSources";

export const EXT = "KHR_meshopt_compression";
/** The v0 bitstream is binary compatible with the multi-vendor EXT_meshopt_compression (README l.208-232: renaming the extension is lossless): a control for engines that only know that one. */
export const EXT_NAME = "EXT_meshopt_compression";
export const extNameOf = (p: Params): string => (p.namespace === "EXT" ? EXT_NAME : EXT);
export const QUANT = "KHR_mesh_quantization";

/** What a case is made of: the vertex streams (+ the accessors they carry) and the index stream (undefined = indices stay plain). */
interface CaseDef {
  look: Look;
  streams: string[];
  index?: string;
  quantization?: boolean;
  /** Does the filter's raw output differ visibly when the filter is skipped? */
  filterVisible?: boolean;
  /** The plate is stored rotated by -90 degrees and a compressed QUATERNION animation rotates its node back (positions, uv and indices stay plain). */
  animated?: boolean;
}
export const CASES: Record<string, CaseDef> = {
  attributes: { look: "plain", streams: ["pos", "uv"], index: "idx16Tri" },
  interleaved: { look: "plain", streams: ["posUv"], index: "idx16Tri" },
  tri32: { look: "plain", streams: ["pos", "uv"], index: "idx32Tri" },
  seq16: { look: "plain", streams: ["pos", "uv"], index: "idx16Seq" },
  seq32: { look: "plain", streams: ["pos", "uv"], index: "idx32Seq" },
  mixed: { look: "plain", streams: ["pos", "uv"] },
  exponential: { look: "plain", streams: ["posExp", "uv"], index: "idx16Tri", filterVisible: true },
  oct8: { look: "plain", streams: ["pos", "uv", "nrm8Oct"], index: "idx16Tri", quantization: true },
  oct16: { look: "plain", streams: ["pos", "uv", "nrm16Oct"], index: "idx16Tri", quantization: true },
  color8: { look: "tinted", streams: ["pos", "uv", "col8"], index: "idx16Tri", filterVisible: true },
  color16: { look: "tinted", streams: ["pos", "uv", "col16"], index: "idx16Tri" },
  quaternion: { look: "plain", streams: [], animated: true, filterVisible: true }
};
const CASE_NAMES = Object.keys(CASES);
const V0_CASES = new Set(["attributes", "interleaved", "tri32"]);
const caseOf = (p: Params): CaseDef => CASES[String(p.case)];
export const versionOf = (p: Params): 0 | 1 => (p.bitstream === "v0" ? 0 : 1);
export const isRequired = (p: Params): boolean => p.form === "required";
/** form=fallback: like optional, but the parent views hold the REAL decompressed data (a valid equivalent fallback, README l.127-157). */
export const isFallback = (p: Params): boolean => p.form === "fallback";
/** Cases without a filter, whose decompressed bytes the fallback can hold exactly. */
const FALLBACK_CASES = new Set(["attributes", "interleaved", "seq16", "mixed"]);

const streamOf = (name: string, look: Look): MeshoptStream => MESHOPT_STREAMS[name](look);

/** The extension object of a view, whichever namespace the asset uses. */
const extOf = (v: GltfJson): GltfJson | undefined => v.extensions?.[EXT] ?? v.extensions?.[EXT_NAME];
const bufferViews = (json: GltfJson): GltfJson[] => json.bufferViews.filter((v: GltfJson) => extOf(v));
const isIndexView = (v: GltfJson): boolean => extOf(v)!.mode !== "ATTRIBUTES";
const dropExt = (which: (v: GltfJson) => boolean) => (json: GltfJson): void => { for (const v of bufferViews(json)) if (which(v)) delete v.extensions; };
const EXT_CASES = new Set(["attributes", "interleaved", "tri32"]);

export const meshoptModule: FeatureModule = registerFeature({
  id: "ext.meshopt",
  group: "KHR_meshopt_compression",
  summary: "KHR_meshopt_compression: the ✓ plate exists only in meshopt-compressed buffer views (modes, filters, bitstream versions, optional fallback buffer vs required placeholder); a viewer that does not decode shows the red X.",
  axes: [
    { name: "case", values: CASE_NAMES },
    { name: "form", values: ["optional", "required", "fallback"] },
    { name: "bitstream", values: ["v1", "v0"] },
    { name: "namespace", values: ["KHR", "EXT"] }
  ],
  valid: (p) =>
    p.form === "fallback" && (!FALLBACK_CASES.has(String(p.case)) || p.bitstream !== "v1" || p.namespace !== "KHR") ? "the real-fallback form is tested on unfiltered baseline cases, v1 bitstream, KHR namespace"
      : p.bitstream === "v0" && !V0_CASES.has(String(p.case)) ? "the v0 bitstream is tested on the baseline cases only"
      : p.namespace === "EXT" && !(p.bitstream === "v0" && EXT_CASES.has(String(p.case))) ? "the EXT_meshopt_compression control uses the v0 bitstream on the baseline cases only"
      : true,
  times: (p) => (caseOf(p).animated ? [0.5] : []),
  oracle: "occlude",
  sheet: false,
  // the optional form's fallback buffer is a second buffer = a data URI in every format, which a GLB flags (DATA_URI_GLB); the required form's placeholder has no uri
  unsupportedFormats: (p) => (isRequired(p) ? [] : ["glTF-Binary"]),
  extensionsUsed: [EXT],
  lighting: litIf((p) => String(p.case).startsWith("oct")),
  covers: [
    "KHR_meshopt_compression/buffer", "KHR_meshopt_compression/byteOffset", "KHR_meshopt_compression/byteLength",
    "KHR_meshopt_compression/byteStride", "KHR_meshopt_compression/count",
    "KHR_meshopt_compression/mode=ATTRIBUTES", "KHR_meshopt_compression/mode=TRIANGLES", "KHR_meshopt_compression/mode=INDICES",
    "KHR_meshopt_compression/filter=NONE", "KHR_meshopt_compression/filter=OCTAHEDRAL", "KHR_meshopt_compression/filter=EXPONENTIAL", "KHR_meshopt_compression/filter=COLOR",
    "KHR_meshopt_compression/fallback",
    "KHR_meshopt_compression/behaviour.operates-on-bufferviews", "KHR_meshopt_compression/behaviour.placeholder-buffer-no-uri",
    "KHR_meshopt_compression/behaviour.bitstream-version-header", "KHR_meshopt_compression/behaviour.modes-attributes-triangles-indices",
    "KHR_meshopt_compression/filter=QUATERNION", "KHR_meshopt_compression/behaviour.decoder-absent-uses-fallback", "KHR_meshopt_compression/behaviour.filter-decoding",
    "KHR_meshopt_compression/behaviour.composes-with-quantization"
  ],
  coverWhere: {
    "KHR_meshopt_compression/mode=TRIANGLES": { case: ["attributes", "interleaved", "tri32", "exponential", "oct8", "oct16", "color8", "color16"] },
    "KHR_meshopt_compression/mode=INDICES": { case: ["seq16", "seq32"] },
    "KHR_meshopt_compression/filter=OCTAHEDRAL": { case: ["oct8", "oct16"] },
    "KHR_meshopt_compression/filter=QUATERNION": { case: ["quaternion"] },
    "KHR_meshopt_compression/filter=EXPONENTIAL": { case: ["exponential"] },
    "KHR_meshopt_compression/filter=COLOR": { case: ["color8", "color16"] },
    "KHR_meshopt_compression/fallback": { form: ["optional", "required"] },
    "KHR_meshopt_compression/behaviour.placeholder-buffer-no-uri": { form: ["required"] },
    "KHR_meshopt_compression/behaviour.bitstream-version-header": { bitstream: ["v0"] },
    "KHR_meshopt_compression/behaviour.modes-attributes-triangles-indices": { case: ["interleaved", "mixed"] },
    "KHR_meshopt_compression/behaviour.decoder-absent-uses-fallback": { form: ["fallback"] },
    "KHR_meshopt_compression/behaviour.filter-decoding": { case: ["exponential", "color8", "quaternion"] },
    "KHR_meshopt_compression/behaviour.composes-with-quantization": { case: ["oct8", "oct16"] }
  },
  coverNotes: {
    "KHR_meshopt_compression/filter=QUATERNION": "an animation output (rotation, snorm16 VEC4, stride 8) on a plate stored rotated by -90 degrees: the +90 degree rotation decoded by the filter brings it upright; judged at t = 0.5 s",
    "KHR_meshopt_compression/filter=COLOR": "the filter-skipped mutant bites on color8 only: the raw 12-bit YCoCg bytes of color16 read as RGB happen to stay green-dominant",
    "KHR_meshopt_compression/filter=OCTAHEDRAL": "weak: the decoded normals only show through the lit shading and the octahedral raw bytes of a +Z normal read as the same +Z normal, so a viewer that skips the filter is not caught; ignoring the whole extension is (decoy normals face away)",
    "KHR_meshopt_compression/behaviour.decoder-absent-uses-fallback": "form=fallback: the parent views hold the real plate; a viewer without the decoder must show it from them, one that reads them as empty shows the red X (a viewer WITH the decoder passes either way)",
    "KHR_meshopt_compression/behaviour.filter-decoding": "EXPONENTIAL positions, COLOR vertex colours and the QUATERNION animation output only look right when the filter is applied after the bitstream decoder (README l.119); mutant filter-skipped",
    "KHR_meshopt_compression/behaviour.composes-with-quantization": "OCTAHEDRAL int8 / int16 normals need KHR_mesh_quantization (required) next to the extension (README l.174); the decoy normals face away, so a viewer that ignores the extension is dark; skipping only the filter is not caught here (see filter=OCTAHEDRAL)",
    "KHR_meshopt_compression/filter=NONE": "the default: `filter` is omitted from the JSON in every NONE case",
    "KHR_meshopt_compression/buffer": "implicit: the compressed bytes sit in buffer 0 (GLB BIN chunk), the fallback in buffer 1",
    "KHR_meshopt_compression/byteOffset": "implicit: every stream but the first sits at a non-zero offset",
    "KHR_meshopt_compression/byteLength": "implicit: the decoder needs the exact range to find the tail block",
    "KHR_meshopt_compression/fallback": "the second buffer is tagged `fallback: true` in both forms (decoy data / placeholder without uri)"
  },
  mutants: [
    mutant({
      id: "ignores-extension",
      description: "Viewer ignores KHR_meshopt_compression on every view and reads the parent views (the decoy in the optional form, the placeholder buffer without data in the required one)",
      effective: (p) => !isFallback(p),
      rewrite: dropExt(() => true)
    }),
    mutant({
      id: "vertex-views-not-decoded",
      description: "Viewer decodes the index view but reads the vertex views from the parent bufferView (decoy positions on the diagonal / no data)",
      effective: (p) => !isFallback(p),
      rewrite: dropExt((v) => !isIndexView(v))
    }),
    mutant({
      id: "index-view-not-decoded",
      description: "Viewer decodes the vertex views but reads the index view from the parent bufferView (clockwise decoy indices: culled / no data)",
      effective: (p) => !isFallback(p) && caseOf(p).index !== undefined,
      rewrite: dropExt(isIndexView)
    }),
    mutant({
      id: "filter-skipped",
      description: "Viewer decodes the bitstream but does not apply the `filter` (the raw filter output is read as float positions / as vertex colours)",
      effective: (p) => !!caseOf(p).filterVisible,
      rewrite: (j) => { for (const v of bufferViews(j)) delete extOf(v)!.filter; }
    }),
    { ...mutant({
      id: "fallback-data-not-used",
      description: "Viewer without the decoder ignores the extension but does not use the parent views' fallback data either (reads the fallback buffer as zeros): the plate collapses and the red X shows",
      effective: (p) => isFallback(p),
      rewrite: (j) => {
        dropExt(() => true)(j);
        const buf = j.buffers[1];
        buf.uri = dataUri(new Uint8Array(buf.byteLength));
      }
    }), covers: ["KHR_meshopt_compression/behaviour.decoder-absent-uses-fallback"] },
    mutant({
      id: "stride-from-accessor-ignored",
      description: "Viewer treats the interleaved stride-20 view as two tightly packed streams: ignores the view's byteStride and reads POSITION at stride 12",
      effective: (p) => !isFallback(p) && p.case === "interleaved",
      rewrite: (j) => { for (const v of j.bufferViews) if (v.byteStride === 20) delete v.byteStride; }
    })
  ],
  build(p, cell) {
    const def = caseOf(p);
    const version = versionOf(p);
    const required = isRequired(p);
    const doc = cell.scene.doc;
    const look = def.look;
    const FALLBACK_BUFFER = 1;
    const fallback: { at: number; bytes: Uint8Array }[] = [];
    let fallbackLen = 0;
    /** One compressed view: the compressed bytes in buffer 0, the parent view in the fallback buffer (decoy bytes, or placeholder range). */
    const addCompressed = (name: string): { view: number; stream: MeshoptStream } => {
      const stream = streamOf(name, look);
      const blob = fromB64(MESHOPT_BLOBS[meshoptKey(name, look, version)]);
      const offset = doc.addRaw(blob);
      const length = stream.stride * stream.count;
      const decoy = meshoptDecoy(name, look);
      const at = Math.ceil(fallbackLen / 4) * 4;
      fallbackLen = at + length;
      fallback.push({ at, bytes: isFallback(p) ? (meshoptTruth(name, look) as Uint8Array) : decoy });
      const ext: Record<string, unknown> = { buffer: 0, byteOffset: offset, byteLength: blob.length, byteStride: stream.stride, mode: stream.mode, count: stream.count };
      if (stream.filter !== "NONE") ext.filter = stream.filter;
      const parent: Record<string, unknown> = { buffer: FALLBACK_BUFFER, byteOffset: at, byteLength: length, extensions: { [extNameOf(p)]: ext } };
      // vertex data carries byteStride and target; index data a target only; animation data neither (the schema forbids byteStride there, so the extension's own byteStride is what says it)
      if (name === "quat") { /* animation output */ } else if (stream.mode === "ATTRIBUTES") { parent.byteStride = stream.stride; parent.target = 34962; } else parent.target = 34963;
      return { view: doc.push("bufferViews", parent), stream };
    };
    const attributes: Record<string, number> = {};
    const acc = (a: Record<string, unknown>) => doc.addAccessor(a);
    for (const name of def.streams) {
      const { view } = addCompressed(name);
      if (name === "pos" || name === "posExp") attributes.POSITION = acc({ bufferView: view, componentType: 5126, count: 4, type: "VEC3", min: POS_MIN, max: POS_MAX });
      else if (name === "uv") attributes.TEXCOORD_0 = acc({ bufferView: view, componentType: 5126, count: 4, type: "VEC2" });
      else if (name === "posUv") {
        attributes.POSITION = acc({ bufferView: view, byteOffset: 0, componentType: 5126, count: 4, type: "VEC3", min: POS_MIN, max: POS_MAX });
        attributes.TEXCOORD_0 = acc({ bufferView: view, byteOffset: 12, componentType: 5126, count: 4, type: "VEC2" });
      } else if (name === "nrm8Oct") attributes.NORMAL = acc({ bufferView: view, componentType: 5120, normalized: true, count: 4, type: "VEC3" });
      else if (name === "nrm16Oct") attributes.NORMAL = acc({ bufferView: view, componentType: 5122, normalized: true, count: 4, type: "VEC3" });
      else if (name === "col8") attributes.COLOR_0 = acc({ bufferView: view, componentType: 5121, normalized: true, count: 4, type: "VEC4" });
      else if (name === "col16") attributes.COLOR_0 = acc({ bufferView: view, componentType: 5123, normalized: true, count: 4, type: "VEC4" });
      else throw new Error(`unknown stream ${name}`);
    }
    let indices: number;
    if (def.animated) {
      // plain geometry stored rotated by -90 degrees; the compressed QUATERNION output of the animation rotates the node by +90 degrees
      attributes.POSITION = doc.addPositions(POSITIONS_ROT, POS_MIN, POS_MAX);
      attributes.TEXCOORD_0 = doc.addTexCoords(uvRounded(look));
    }
    if (def.index) {
      const { view, stream } = addCompressed(def.index);
      indices = acc({ bufferView: view, componentType: stream.stride === 2 ? 5123 : 5125, count: 6, type: "SCALAR" });
    } else indices = doc.addIndices16(INDICES);
    const node = addPlate(cell, { attributes, indices, material: plateMaterial(cell, look, String(p.case).startsWith("oct")), mode: 4 });
    if (def.animated) {
      const { view } = addCompressed("quat");
      const output = acc({ bufferView: view, componentType: 5122, normalized: true, count: 2, type: "VEC4" });
      const input = acc({ bufferView: doc.addView(f32([0, 1])), componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] });
      doc.push("animations", { name: "quat", channels: [{ sampler: 0, target: { node, path: "rotation" } }], samplers: [{ input, output, interpolation: "LINEAR" }] });
    }
    // the fallback buffer: tagged, with the decoy bytes (optional) or without uri (required placeholder)
    const bytes = new Uint8Array(fallbackLen);
    if (!required) for (const part of fallback) bytes.set(part.bytes, part.at);
    doc.addBuffer(bytes, { placeholder: required, json: { extensions: { [extNameOf(p)]: { fallback: true } } } });
  },
  finalize(p, doc) {
    const j = doc.json;
    const def = caseOf(p);
    j.extensionsUsed = [...new Set([...(j.extensionsUsed ?? []).map((e: string) => (e === EXT ? extNameOf(p) : e)), ...(def.quantization ? [QUANT] : [])])];
    const req = [...(def.quantization ? [QUANT] : []), ...(isRequired(p) ? [extNameOf(p)] : [])];
    if (req.length) j.extensionsRequired = req;
  }
});
