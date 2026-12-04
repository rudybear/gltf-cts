/**
 * Compressed geometry with MORPH TARGETS and SKINNING (ext.compressedMorphSkin): KHR_draco_mesh_compression and KHR_meshopt_compression
 * on a plate whose other accessors (morph target deltas, JOINTS_0 / WEIGHTS_0) must line up with the DECODED vertex order.
 *
 * Spec: KHR_draco_mesh_compression README l.109 (the extension's `attributes` are a subset of the primitive's attributes; the example lists JOINTS_0 / WEIGHTS_0),
 * l.127-133 (decode first, fill indices and the attributes named by the extension, load every other attribute "as usual"), l.141 ("Draco compression may change
 * the order and number of vertices in a mesh": the uncompressed attributes must use the decoded data). KHR_meshopt_compression README l.27 (works on a bufferView
 * level, "morph target deltas" included), l.176 ("Morph targets can be treated identically to other vertex attributes"). Morph targets and skins themselves: core
 * Specification.adoc (morph targets: displacement per vertex, applied before skinning; skins: JOINTS_n / WEIGHTS_n per vertex).
 *
 * Design (occlude family, see compressedMorphSkinSources.ts): the ✓ plate is SQUEEZED in the compressed base positions and stretched back by the morph delta (weight 1 from
 * mesh.weights) or by the translations of two joints (left corners joint 0, right corners joint 1). The base positions exist only in the compressed data (optional form:
 * the accessors hold a collapsed DECOY, as in the other compression modules). A delta / joint taken from the wrong vertex puts a corner in the wrong place: a bow-tie.
 *   codec=draco     POSITION + TEXCOORD_0 in a Draco stream; the plain morph delta, JOINTS_0 and WEIGHTS_0 follow the DECODED order (the encoder reorders: [3,0,2,1]).
 *   codec=meshopt   (codec=meshoptExt: the same under the multi-vendor EXT_meshopt_compression name with the v0 bitstream, a control for engines that know only that one)
 *                   POSITION and the morph delta (use=morph) or JOINTS_0 + WEIGHTS_0 (use=skin) are meshopt ATTRIBUTES views (bitstream v1); TEXCOORD_0 and the indices stay plain.
 *                   The meshopt codec itself never reorders vertices, so this case proves the decoded deltas / joints are used, not the vertex-order rule.
 */
import { fromB64, f32, u8 } from "../../builder/bytes";
import { dataUri } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, mutant } from "../geom/common";
import { addSkin } from "../geom/skinCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { b64decode } from "../../oracle/sceneEval";
import { MS_DRACO, MS_MESHOPT, MS_MESHOPT0 } from "./blobs/morphSkin";
import { COMPRESSED_SAMPLES, PLATE_MESH, plateMaterial, platePrimitive } from "./compressedCommon";
import { INDICES, INDICES_CW, uvDecoyRounded, uvRounded } from "./compressedSources";
import { MS_MORPH_DELTA, MS_SKIN_JOINT, MS_SKIN_T, MS_STREAMS, baseOf, msBounds, msDecoy, msDecoyPositions, type MsUse } from "./compressedMorphSkinSources";

export const DRACO = "KHR_draco_mesh_compression";
export const MESHOPT = "KHR_meshopt_compression";
/** The multi-vendor name of the v0 bitstream (README l.208-232): a control for engines that only know that one. */
export const MESHOPT_EXT = "EXT_meshopt_compression";
const meshoptName = (p: Params) => (p.codec === "meshoptExt" ? MESHOPT_EXT : MESHOPT);
const use = (p: Params): MsUse => p.use as MsUse;
const isDraco = (p: Params) => p.codec === "draco";
const EXT_NAMES = [MESHOPT, MESHOPT_EXT];

/** [min, max] of a flat VEC3 array. */
const bnd = (flat: number[]) => ({ min: [0, 1, 2].map((a) => Math.min(...flat.filter((_, k) => k % 3 === a))), max: [0, 1, 2].map((a) => Math.max(...flat.filter((_, k) => k % 3 === a))) });
/** Decoy delta of the meshopt fallback: corner 0's and corner 2's deltas alternate (same bounds as the real delta, so the accessor min / max stay exact). */
const DELTA_DECOY = [0, 2, 0, 2].flatMap((v) => MS_MORPH_DELTA.slice(3 * v, 3 * v + 3));

/* eslint-disable @typescript-eslint/no-explicit-any */
const dropExt = (keep: (view: any) => boolean = () => true) => (j: GltfJson): void => {
  for (const v of j.bufferViews as any[]) for (const n of EXT_NAMES) if (v.extensions?.[n] && keep(v)) delete v.extensions[n];
};
const accessorViews = (j: GltfJson, ids: (number | undefined)[]): Set<number> => new Set(ids.filter((i): i is number => i !== undefined).map((i) => j.accessors[i].bufferView));
/** The bufferViews of the data the use adds to the base positions: the morph delta (use=morph) or JOINTS_0 + WEIGHTS_0 (use=skin). */
const useViews = (j: GltfJson): Set<number> => {
  const prim = platePrimitive(j);
  return prim.targets ? accessorViews(j, [prim.targets[0].POSITION]) : accessorViews(j, [prim.attributes.JOINTS_0, prim.attributes.WEIGHTS_0]);
};

export const compressedMorphSkin: FeatureModule = registerFeature({
  id: "ext.compressedMorphSkin",
  group: "Compression_MorphSkin",
  summary:
    "Draco / meshopt compressed geometry with a morph target or a skin: the squeezed base plate exists only in the compressed data and is stretched back by the morph delta / joint translations; the plain delta / JOINTS_0 / WEIGHTS_0 follow the decoded vertex order (Draco reorders vertices).",
  axes: [
    { name: "codec", values: ["draco", "meshopt", "meshoptExt"], describe: (v) => (v === "meshoptExt" ? "meshopt (v0 bitstream under EXT_meshopt_compression)" : String(v)) },
    { name: "use", values: ["morph", "skin"] }
  ],
  oracle: "occlude",
  sheet: false,
  // both names are declared for the coverage bookkeeping; `finalize` lists the one the asset really uses
  extensionsUsed: [DRACO, MESHOPT],
  // the optional meshopt form keeps its fallback in a second, uri-carrying buffer: a data URI cannot live in a GLB (validator DATA_URI_GLB), as in ext.meshopt
  unsupportedFormats: (p) => (isDraco(p) ? [] : ["glTF-Binary"]),
  covers: [
    `${DRACO}/behaviour.extra-attributes-loaded-normally`, `${DRACO}/behaviour.decode-before-accessors`, `${DRACO}/behaviour.vertex-order-follows-decoded`,
    `${MESHOPT}/behaviour.morph-skin-views-compressed`, "mesh.primitive.targets", "mesh.primitive.targets=POSITION", "mesh.weights", "node.skin", "skin.joints",
    "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0", "behaviour.morph-weighted-sum", "behaviour.skinning-joint-matrices"
  ],
  coverWhere: {
    [`${DRACO}/behaviour.extra-attributes-loaded-normally`]: { codec: ["draco"] },
    [`${DRACO}/behaviour.decode-before-accessors`]: { codec: ["draco"] },
    [`${DRACO}/behaviour.vertex-order-follows-decoded`]: { codec: ["draco"] },
    [`${MESHOPT}/behaviour.morph-skin-views-compressed`]: { codec: ["meshopt", "meshoptExt"] },
    "mesh.primitive.targets": { use: ["morph"] },
    "mesh.primitive.targets=POSITION": { use: ["morph"] },
    "mesh.weights": { use: ["morph"] },
    "node.skin": { use: ["skin"] },
    "skin.joints": { use: ["skin"] },
    "mesh.primitive.attributes=JOINTS_0": { use: ["skin"] },
    "mesh.primitive.attributes=WEIGHTS_0": { use: ["skin"] },
    "behaviour.morph-weighted-sum": { use: ["morph"] },
    "behaviour.skinning-joint-matrices": { use: ["skin"] }
  },
  mutants: [
    mutant({
      id: "ignores-extension",
      description: "Viewer ignores the compression extension and reads the core accessors / parent views (the collapsed decoy positions)",
      effective: () => true,
      rewrite: (j, p) => { if (isDraco(p)) delete platePrimitive(j).extensions[DRACO]; else dropExt()(j); }
    }),
    mutant({
      id: "plain-data-in-source-order",
      description: "Viewer assumes the plain morph delta / JOINTS_0 / WEIGHTS_0 follow the SOURCE vertex order, not the decoded one (Draco reorders: decoded vertex i is source vertex order[i])",
      effective: (p) => isDraco(p),
      rewrite: (j, p) => {
        const order = MS_DRACO[use(p)].order;
        const prim = platePrimitive(j);
        const ids: number[] = use(p) === "morph" ? [prim.targets[0].POSITION] : [prim.attributes.JOINTS_0, prim.attributes.WEIGHTS_0];
        const bytes = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
        for (const id of ids) {
          const a = j.accessors[id];
          const v = j.bufferViews[a.bufferView];
          const comps = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type];
          const size = comps * ({ 5121: 1, 5126: 4 } as Record<number, number>)[a.componentType];
          const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
          const copy = bytes.slice(at, at + size * a.count);
          for (let i = 0; i < a.count; i++) bytes.set(copy.slice(size * order[i], size * (order[i] + 1)), at + size * i);
        }
        j.buffers[0] = { byteLength: bytes.length, uri: dataUri(bytes) };
      }
    }),
    mutant({
      id: "morph-skin-views-not-decoded",
      description: "Viewer decodes the base position view but reads the morph delta / JOINTS_0 / WEIGHTS_0 views from the parent bufferViews (the fallback decoy)",
      effective: (p) => !isDraco(p),
      rewrite: (j) => { const views = useViews(j); dropExt((v) => views.has(j.bufferViews.indexOf(v)))(j); }
    }),
    mutant({
      id: "morph-weights-ignored",
      description: "Viewer ignores mesh.weights (the default morph weights): the squeezed base plate is drawn",
      effective: (p) => use(p) === "morph",
      rewrite: (j) => { for (const m of j.meshes) delete m.weights; }
    }),
    mutant({
      id: "skin-ignored",
      description: "Viewer ignores the skin: the squeezed base plate is drawn without the joint translations",
      effective: (p) => use(p) === "skin",
      rewrite: (j) => { for (const n of j.nodes) delete n.skin; }
    })
  ],
  build(p, cell) {
    if (cell.origin[0] !== 0 || cell.origin[1] !== 0) throw new Error("ext.compressedMorphSkin authors world-space skin data: the cell must sit at the origin");
    const doc = cell.scene.doc;
    const u = use(p);
    addXPlate(cell);
    const b = msBounds(u);
    const attributes: Record<string, number> = {};
    const prim: Record<string, unknown> = { attributes, mode: 4, material: plateMaterial(cell, "plain", false) };
    const uv = uvRounded("plain");
    let order = [0, 1, 2, 3];
    const perVertex = (flat: number[], comps: number): number[] => order.flatMap((s) => flat.slice(comps * s, comps * (s + 1)));
    const view = (bytes: Uint8Array, target = 34962) => doc.addView(bytes, { target });
    const addJointsWeights = (jointsView: number | undefined, weightsView: number | undefined) => {
      attributes.JOINTS_0 = doc.addAccessor({ bufferView: jointsView ?? view(u8(perVertex(MS_SKIN_JOINT.flatMap((j) => [j, 0, 0, 0]), 4))), componentType: CT.u8, count: 4, type: "VEC4" });
      attributes.WEIGHTS_0 = doc.addAccessor({ bufferView: weightsView ?? view(f32(perVertex(MS_SKIN_JOINT.flatMap(() => [1, 0, 0, 0]), 4))), componentType: weightsView === undefined ? CT.f32 : CT.u8, ...(weightsView === undefined ? {} : { normalized: true }), count: 4, type: "VEC4" });
    };
    const addTarget = (bufferView: number, bb: { min: number[]; max: number[] }) => {
      prim.targets = [{ POSITION: doc.addAccessor({ bufferView, componentType: CT.f32, count: 4, type: "VEC3", ...bb }) }];
    };

    if (isDraco(p)) {
      const blob = MS_DRACO[u];
      order = blob.order; // decoded vertex i is source vertex order[i]
      attributes.POSITION = doc.addAccessor({ bufferView: view(f32(msDecoyPositions(u))), componentType: CT.f32, count: 4, type: "VEC3", ...b });
      // POSITION and TEXCOORD_0 are in the stream; the decoy UVs are the X tile's
      attributes.TEXCOORD_0 = doc.addAccessor({ bufferView: view(f32(uvDecoyRounded())), componentType: CT.f32, count: 4, type: "VEC2" });
      prim.indices = doc.addAccessor({ bufferView: view(new Uint8Array(new Uint16Array(INDICES_CW).buffer), 34963), componentType: CT.u16, count: 6, type: "SCALAR" });
      prim.extensions = { [DRACO]: { bufferView: doc.addView(fromB64(blob.b64)), attributes: blob.ids } };
      if (u === "morph") {
        const d = perVertex(MS_MORPH_DELTA, 3);
        addTarget(view(f32(d)), bnd(d));
      } else addJointsWeights(undefined, undefined);
    } else {
      // meshopt: compressed views in buffer 0, parent views over the decoy bytes of the fallback buffer 1 (tagged fallback: true)
      const fallback: { at: number; bytes: Uint8Array }[] = [];
      let fallbackLen = 0;
      const addCompressed = (name: string, decoy: Uint8Array): number => {
        const s = MS_STREAMS[name];
        const blob = fromB64((p.codec === "meshoptExt" ? MS_MESHOPT0 : MS_MESHOPT)[name]);
        const offset = doc.addRaw(blob);
        const at = Math.ceil(fallbackLen / 4) * 4;
        fallbackLen = at + s.stride * s.count;
        fallback.push({ at, bytes: decoy });
        return doc.push("bufferViews", {
          buffer: 1, byteOffset: at, byteLength: s.stride * s.count, byteStride: s.stride, target: 34962,
          extensions: { [meshoptName(p)]: { buffer: 0, byteOffset: offset, byteLength: blob.length, byteStride: s.stride, mode: "ATTRIBUTES", count: s.count } }
        });
      };
      attributes.POSITION = doc.addAccessor({ bufferView: addCompressed(u === "morph" ? "morphBase" : "skinBase", msDecoy(u === "morph" ? "morphBase" : "skinBase")), componentType: CT.f32, count: 4, type: "VEC3", ...b });
      attributes.TEXCOORD_0 = doc.addTexCoords(uv);
      prim.indices = doc.addIndices16(INDICES);
      if (u === "morph") addTarget(addCompressed("morphDelta", new Uint8Array(f32(DELTA_DECOY))), bnd(MS_MORPH_DELTA));
      else addJointsWeights(addCompressed("skinJoints", msDecoy("skinJoints")), addCompressed("skinWeights", msDecoy("skinWeights")));
      const bytes = new Uint8Array(fallbackLen);
      for (const part of fallback) bytes.set(part.bytes, part.at);
      doc.addBuffer(bytes, { json: { extensions: { [meshoptName(p)]: { fallback: true } } } });
    }

    const mesh = doc.push("meshes", { name: PLATE_MESH, primitives: [prim], ...(u === "morph" ? { weights: [1] } : {}) });
    if (u === "skin") {
      const kit = addSkin(cell, { skel: {}, joints: MS_SKIN_T.map((t) => ({ t })), bind: [{}, {}], skeletonSet: true });
      // a scene root with an identity transform (skinned mesh nodes ignore their transform; the validator warns about local transforms)
      cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin: kit.skin }));
    } else cell.addChild(cell.scene.node({ name: PLATE_MESH, mesh }));
    addCheckMarker(cell, { samples: COMPRESSED_SAMPLES });
    void baseOf;
  },
  finalize(p, doc) {
    doc.json.extensionsUsed = [isDraco(p) ? DRACO : meshoptName(p)];
  }
});
