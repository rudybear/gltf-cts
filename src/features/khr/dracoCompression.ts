/**
 * KHR_draco_mesh_compression (ext.dracoCompression). Spec: gltf/extensions/2.0/Khronos/KHR_draco_mesh_compression/README.md
 *   l.34      a primitive whose extensions carry KHR_draco_mesh_compression MUST use the Draco data
 *   l.41-59   `bufferView` = the compressed data; the extension is listed in extensionsUsed; when the uncompressed version of the asset is NOT
 *             provided it is also in extensionsRequired ("the primitive must only contain the Draco compressed data")
 *   l.109     `attributes` = attribute name -> attribute id INSIDE the Draco stream; a SUBSET of the primitive's attributes
 *   l.111-112 the accessors of attributes / indices must match the decompressed data
 *   l.115     mode TRIANGLES or TRIANGLE_STRIP
 *   l.127-133 conformance: (1) required + no decoder => the loader must fail; (2) optional + not supported / not processed => the loader ignores
 *             the extension (core accessors); (3) supported: decode FIRST, then fill indices and attributes from the decoded geometry, ignoring
 *             the accessors' bufferView / byteOffset; attributes of the primitive that are NOT in the extension's `attributes` are loaded as usual
 *   l.139-141 non-normative: compressed data in a separate buffer, fallback built from the DECOMPRESSED data (we deliberately differ, see below)
 *
 * Design (occlude family; red X plate at layer 1, the ✓ plate at layer 2): the ✓ plate (4 vertices, 2 triangles, src/features/khr/compressedSources.ts)
 * exists ONLY in the Draco stream. A viewer that does not decode shows the red X:
 *   form=decoy     the optional form: the primitive keeps core accessors with real bytes (the "uncompressed fallback") but they hold a DECOY: positions
 *                  collapsed onto a diagonal (draws nothing, same min / max), clockwise indices (culled), UVs of the X tile, normals facing away, white vertex
 *                  colour on the orange tile. extensionsUsed only. A viewer that ignores the extension shows the decoy = the X (RED), one that decodes shows the ✓.
 *   form=required  no fallback: the compressed accessors have no bufferView, `extensionsRequired` lists the extension. A viewer without the decoder must
 *                  refuse (or draw nothing): either way no green, the X plate (not part of the compressed data) is what remains. Fully decoded = green.
 * Axes: attrs (which attributes are IN the Draco stream; the others keep real plain accessors: the spec's "additional attributes ... as usual"), quant
 * (14/12/10 bits vs 8 bits: lossless-enough for the check, but the decoder must apply the stream's own range / origin), ids (attribute ids = the order the
 * encoder added them: POSITION first, or REVERSED so a loader assuming id == position in the semantic list fails), form.
 * NORMAL decides only the shading: permutations with it use the lit staging (a plate lit from the front is green; normals facing away give ambient only).
 * Mutants (JSON rewrites): ignores the extension, does not decode one attribute (position / uv / normal / color: the accessor data, decoy or absent, is used), swaps the
 * ids of two three-component attributes, assumes ids in semantic order. The test (tests/khrCompression.test.ts) decodes the REAL Draco stream with draco3d and applies
 * the spec's loading rules to the asset JSON (a reference viewer), then evaluates the result with the CPU scene evaluator: correct = green, every mutant not green.
 * Encoder: draco3d 1.5.9 in scripts/gen-compressed.ts (deterministic: same bytes twice and across runs); the committed bytes live in src/features/khr/blobs/draco.ts.
 */
import { fromB64 } from "../../builder/bytes";
import { mutant } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { DRACO_BLOBS } from "./blobs/draco";
import { addPlate, f32, litIf, platePrimitive, plateMaterial, POS_MAX, POS_MIN, u16 } from "./compressedCommon";
import { DRACO_PRIMITIVE_ATTRS, DRACO_SETS, INDICES, INDICES_CW, dracoCombos, dracoData, dracoDecoy, dracoKey, dracoLook, type DracoSemantic } from "./compressedSources";

export const EXT = "KHR_draco_mesh_compression";
const SETS = Object.keys(DRACO_SETS);
const hasSem = (p: Params, sem: DracoSemantic): boolean => DRACO_SETS[String(p.attrs)].includes(sem);
const blobOf = (p: Params) => DRACO_BLOBS[dracoKey(String(p.attrs), String(p.quant), String(p.ids))];
export const isRequired = (p: Params): boolean => p.form === "required";
/** form=fallback: the optional form with a REAL uncompressed fallback (the accessors hold the decoded data; README l.139-141). */
export const isFallback = (p: Params): boolean => p.form === "fallback";

const TYPE: Record<DracoSemantic, string> = { POSITION: "VEC3", NORMAL: "VEC3", TEXCOORD_0: "VEC2", COLOR_0: "VEC3" };

/** Valid permutations: reversed ids only where there is more than one attribute in the stream, only with the fine quantization. */
const validCombos = new Set(dracoCombos().map((c) => `${c.set}|${c.quant}|${c.ids}`));

/** The semantic whose id the "swapped ids" viewer exchanges with POSITION's (same width), if any. */
const swapPartner = (p: Params): DracoSemantic | undefined => (hasSem(p, "NORMAL") ? "NORMAL" : hasSem(p, "COLOR_0") ? "COLOR_0" : undefined);

const dropFromExtension = (sem: DracoSemantic) => (json: GltfJson): void => { delete platePrimitive(json).extensions[EXT].attributes[sem]; };

export const dracoModule: FeatureModule = registerFeature({
  id: "ext.dracoCompression",
  group: "KHR_draco_mesh_compression",
  summary: "KHR_draco_mesh_compression: the ✓ plate exists only inside the Draco stream (attribute ids, quantization, required / optional form); a viewer that does not decode shows the red X.",
  axes: [
    { name: "attrs", values: SETS, describe: (v) => ({ pos: "POSITION in the stream (UV plain)", posUv: "POSITION + TEXCOORD_0", posNormalUv: "POSITION + NORMAL + TEXCOORD_0", posUvColor: "POSITION + TEXCOORD_0 + COLOR_0", all: "all four attributes" })[String(v)] ?? String(v) },
    { name: "quant", values: ["fine", "coarse"] },
    { name: "ids", values: ["encoder", "reversed"] },
    { name: "form", values: ["decoy", "required", "fallback"] }
  ],
  valid: (p) =>
    p.form === "fallback" && (p.quant !== "fine" || p.ids !== "encoder") ? "the real-fallback form is tested with the fine quantization and the encoder's ids only"
      : validCombos.has(`${p.attrs}|${p.quant}|${p.ids}`) ? (p.ids === "reversed" && p.quant === "coarse" ? "reversed ids are tested with the fine quantization only" : true) : "a single attribute has only one id order",
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [EXT],
  lighting: litIf((p) => hasSem(p, "NORMAL")),
  covers: [
    "KHR_draco_mesh_compression/bufferView", "KHR_draco_mesh_compression/attributes",
    "KHR_draco_mesh_compression/behaviour.decode-before-accessors", "KHR_draco_mesh_compression/behaviour.attribute-id-mapping",
    "KHR_draco_mesh_compression/behaviour.extra-attributes-loaded-normally", "KHR_draco_mesh_compression/behaviour.extension-triggers-draco-decode",
    "KHR_draco_mesh_compression/behaviour.required-when-no-uncompressed-fallback", "KHR_draco_mesh_compression/behaviour.required-primitive-only-draco-data",
    "KHR_draco_mesh_compression/behaviour.mode-triangles-or-strip", "KHR_draco_mesh_compression/behaviour.unsupported-optional-uses-fallback", "KHR_draco_mesh_compression/behaviour.accessors-match-decoded-data"
  ],
  coverWhere: {
    "KHR_draco_mesh_compression/behaviour.attribute-id-mapping": { ids: ["reversed"] },
    "KHR_draco_mesh_compression/behaviour.extra-attributes-loaded-normally": { attrs: ["pos"] },
    "KHR_draco_mesh_compression/behaviour.extension-triggers-draco-decode": { form: ["decoy"] },
    "KHR_draco_mesh_compression/behaviour.unsupported-optional-uses-fallback": { form: ["fallback"] },
    "KHR_draco_mesh_compression/behaviour.accessors-match-decoded-data": { form: ["fallback"] },
    "KHR_draco_mesh_compression/behaviour.required-when-no-uncompressed-fallback": { form: ["required"] },
    "KHR_draco_mesh_compression/behaviour.required-primitive-only-draco-data": { form: ["required"] }
  },
  coverNotes: {
    "KHR_draco_mesh_compression/attributes": "POSITION is always compressed; NORMAL / TEXCOORD_0 / COLOR_0 are compressed in the multi-attribute permutations. Decoded normals are only visible through the lit shading (front-facing normals = lit green, the decoy's normals face away): weak, a viewer that drops NORMAL and uses the flat geometric normal still shows green",
    "KHR_draco_mesh_compression/behaviour.mode-triangles-or-strip": "TRIANGLES only: the generator cannot encode a TRIANGLE_STRIP with a defined face order (see the README engine findings)",
    "KHR_draco_mesh_compression/behaviour.required-when-no-uncompressed-fallback": "a viewer without the decoder must refuse: the harness sees no green (the asset fails to load), not a distinct 'refused' outcome",
    "KHR_draco_mesh_compression/behaviour.unsupported-optional-uses-fallback": "form=fallback: the core accessors hold the real (decoded) plate; a viewer without a Draco decoder must show it from them, one that drops the accessor data shows the red X",
    "KHR_draco_mesh_compression/behaviour.accessors-match-decoded-data": "form=fallback: the accessors carry exactly the plate the stream decodes to (README l.111-112), so a viewer without a decoder is green from them; mutant fallback-accessors-mismatch lets one attribute accessor disagree with the stream (here: no data) and the no-decoder path turns into the red X (form=decoy is the same mismatch authored on purpose)",
    "KHR_draco_mesh_compression/behaviour.extension-triggers-draco-decode": "the fallback accessors of form=decoy are a deliberate DECOY (the spec's non-normative advice is equivalent data): proves which data the viewer used"
  },
  mutants: [
    mutant({
      id: "ignores-extension",
      description: "Viewer ignores KHR_draco_mesh_compression and reads the core accessors (the decoy; for the required form the accessors have no data at all)",
      effective: (p) => !isFallback(p),
      rewrite: (j) => { delete platePrimitive(j).extensions[EXT]; }
    }),
    mutant({
      id: "position-not-decoded",
      description: "Viewer decodes the stream but takes POSITION from the accessor instead (decoy positions on the diagonal / absent data)",
      effective: (p) => !isFallback(p),
      rewrite: dropFromExtension("POSITION")
    }),
    mutant({
      id: "uv-not-decoded",
      description: "Viewer takes TEXCOORD_0 from the accessor instead of the stream (the decoy points at an X tile / absent data samples texel (0,0))",
      effective: (p) => !isFallback(p) && hasSem(p, "TEXCOORD_0"),
      rewrite: dropFromExtension("TEXCOORD_0")
    }),
    mutant({
      id: "normal-not-decoded",
      description: "Viewer takes NORMAL from the accessor instead of the stream (decoy normals facing away / absent data: the lit plate goes dark)",
      effective: (p) => !isFallback(p) && hasSem(p, "NORMAL"),
      rewrite: dropFromExtension("NORMAL")
    }),
    mutant({
      id: "color-not-decoded",
      description: "Viewer takes COLOR_0 from the accessor instead of the stream (white / absent vertex colour: the orange tile is not tinted green)",
      effective: (p) => !isFallback(p) && hasSem(p, "COLOR_0"),
      rewrite: dropFromExtension("COLOR_0")
    }),
    mutant({
      id: "attribute-ids-swapped",
      description: "Viewer looks POSITION up under the id of another three-component attribute (NORMAL, else COLOR_0) and that attribute under POSITION's id",
      effective: (p) => !isFallback(p) && swapPartner(p) !== undefined,
      rewrite: (j, p) => {
        const a = platePrimitive(j).extensions[EXT].attributes;
        const o = swapPartner(p)!;
        [a.POSITION, a[o]] = [a[o], a.POSITION];
      }
    }),
    { ...mutant({
      id: "fallback-accessors-mismatch",
      description: "The fallback's POSITION accessor does not match the decoded data (it has no bytes) and the viewer cannot decode: the plate collapses and the red X shows",
      effective: (p) => isFallback(p),
      rewrite: (j) => {
        const prim = platePrimitive(j);
        delete prim.extensions[EXT];
        delete j.accessors[prim.attributes.POSITION].bufferView;
      }
    }), covers: ["KHR_draco_mesh_compression/behaviour.accessors-match-decoded-data"] },
    { ...mutant({
      id: "fallback-data-not-used",
      description: "Viewer without a Draco decoder ignores the extension but does not use the core accessors' data either (reads them as zeros): the plate collapses and the red X shows",
      effective: (p) => isFallback(p),
      rewrite: (j) => {
        const prim = platePrimitive(j);
        delete prim.extensions[EXT];
        for (const id of [...Object.values<number>(prim.attributes), prim.indices]) delete j.accessors[id].bufferView;
      }
    }), covers: ["KHR_draco_mesh_compression/behaviour.unsupported-optional-uses-fallback"] },
    mutant({
      id: "assumes-ids-in-semantic-order",
      description: "Viewer ignores the `attributes` map and assumes id N is the N-th attribute in POSITION, NORMAL, TEXCOORD_0, COLOR_0 order",
      effective: (p) => p.ids === "reversed",
      rewrite: (j) => {
        const a = platePrimitive(j).extensions[EXT].attributes as Record<string, number>;
        let n = 0;
        for (const sem of ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0"]) if (sem in a) a[sem] = n++;
      }
    })
  ],
  build(p, cell) {
    const set = String(p.attrs);
    const look = dracoLook(set);
    const doc = cell.scene.doc;
    const blob = blobOf(p);
    const inStream = DRACO_SETS[set];
    const required = isRequired(p);
    const compressedView = doc.addView(fromB64(blob.b64));
    const attributes: Record<string, number> = {};
    for (const sem of DRACO_PRIMITIVE_ATTRS(set)) {
      const real = dracoData(sem, look);
      // plain attributes follow the DECODED vertex order (the stream reorders vertices; README l.141); the decoy is order independent
      const inDecodedOrder = blob.order.flatMap((src) => real.values.slice(src * real.comps, (src + 1) * real.comps));
      const bytes = inStream.includes(sem) && !isFallback(p) ? (required ? undefined : f32(dracoDecoy(sem))) : f32(inDecodedOrder);
      const acc: Record<string, unknown> = { componentType: 5126, count: 4, type: TYPE[sem], ...(sem === "POSITION" ? { min: POS_MIN, max: POS_MAX } : {}) };
      if (bytes) acc.bufferView = doc.addView(bytes, { target: 34962 });
      attributes[sem] = doc.addAccessor(acc);
    }
    // fallback form: the same triangles over the decoded vertex order (decoded vertex i is source vertex order[i])
    const fallbackIndices = INDICES.map((i) => blob.order.indexOf(i));
    const indices = doc.addAccessor({ componentType: 5123, count: 6, type: "SCALAR", ...(required ? {} : { bufferView: doc.addView(u16(isFallback(p) ? fallbackIndices : INDICES_CW), { target: 34963 }) }) });
    const ids: Record<string, number> = {};
    for (const sem of inStream) ids[sem] = blob.ids[sem];
    addPlate(cell, { attributes, indices, material: plateMaterial(cell, look, hasSem(p, "NORMAL")), mode: 4, extensions: { [EXT]: { bufferView: compressedView, attributes: ids } } });
  },
  finalize(p, doc) {
    if (isRequired(p)) doc.json.extensionsRequired = [EXT];
  }
});
