/**
 * Skin_Weights (skin.weights): how the per-vertex influences of a skinned primitive are stored and read (gap-audit rows G35, G36, G37).
 * Specification.adoc line numbers are those of the local copy used by the audit.
 *
 *   weights-u8 / weights-u16  l.1675-1677, l.2065  WEIGHTS_0 may be unorm8 or unorm16 (`normalized: true`). The weights are exact in both encodings
 *                             (0.2 = 51/255 = 13107/65535, 0.8 = 204/255 = 52428/65535, sum exactly 1). A viewer that ignores `normalized` reads 51 / 204 and
 *                             flings the plate away.
 *   set2-MAY-f32 / set2-MAY-u8 / set2-MAY-u16  l.2028-2062, l.2095  up to EIGHT influences per vertex: JOINTS_1 / WEIGHTS_1 carry half of every vertex's influences.
 *                             MAY: "client implementations MAY support only a single set of up to four weights and joints; however, not supporting all weight
 *                             and joint sets present in the file may have an impact on the asset's appearance". A failure of these cells is a capability
 *                             finding against a MAY, NOT a conformance error: the behaviour is declared as such.
 *   set2-MAY-mixed                the same with WEIGHTS_0 unorm8 and WEIGHTS_1 float: after dropping `normalized` the raw integers (102, 51) are no longer proportional to
 *                             the float weights (0.2, 0.2), so even an engine that renormalises each vertex's weights shows the error
 *   zero-weight-middle        l.2040, l.2062  components with weight 0 do not contribute whatever their joint index, and they may sit BETWEEN non-zero ones:
 *                             a decoy joint with a huge transform (translation 30, scale 3) is referenced only with weight 0.
 *   ibm-extra                 l.2131          the inverseBindMatrices accessor may hold MORE elements than there are joints (the extra two are junk scale-5 matrices);
 *                             the first `joints.length` elements belong to the joints.
 *
 * The plate's vertices are authored as the inverse image of the world-space ✓ square under each vertex's blended skin matrix (see skin.static), so a
 * correct viewer lands it on the red X. The skinned mesh node is a scene root with an identity transform; the four joints hang under a skeleton root.
 */
import { f32, u16, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { clean, invert, mul, transformPoint, type Mat4 } from "../../oracle/mat4";
import { b64decode } from "../../oracle/sceneEval";
import { dataUri } from "../../builder/bytes";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { blend, gmutant, localMat, originMat, trsOf, type Local, type V3, type V4 } from "./skinCommon";

const qz = (deg: number): V4 => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const SKEL_T: V3 = [0.1, -0.05, 0];
const BIND: Local[] = [{ t: [0.25, 0.15, 0] }, { t: [-0.2, 0.1, 0] }, { t: [0.15, -0.2, 0] }, { t: [-0.3, -0.15, 0] }];
const POSE: Local[] = [{ t: [0.3, 0.2, 0], r: qz(15) }, { t: [-0.15, 0.18, 0], r: qz(-20) }, { t: [0.2, -0.15, 0], s: [1.2, 1, 1] }, { t: [-0.25, -0.1, 0], r: qz(25) }];
/** Joint 3 as the decoy of `zero-weight-middle`: far away and big, referenced only by zero weights. */
const DECOY: Local = { t: [30, 30, 0], s: [3, 3, 1] };

/** Poses of the set-2 cells: joints 0 / 1 (set 0) stay near their bind pose, joints 2 / 3 (set 1) move a lot, so that losing set 1 shifts the plate by far more than the X margin even when weights are renormalised. */
const POSE_S2: Local[] = [{ t: [0.26, 0.15, 0] }, { t: [-0.19, 0.1, 0] }, { t: [0.4, -0.02, 0], r: qz(40) }, { t: [-0.5, -0.25, 0], r: qz(-35) }];

export const CASES = ["weights-u8", "weights-u16", "set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed", "zero-weight-middle", "ibm-extra"] as const;
type Case = (typeof CASES)[number];
const caseOf = (p: Params) => String(p.case) as Case;
const isSet2 = (c: Case) => c.startsWith("set2");
const wType = (c: Case): "f32" | "u8" | "u16" => (c.endsWith("u8") || c === "set2-MAY-mixed" ? "u8" : c.endsWith("u16") ? "u16" : "f32");

/** Per vertex (BL, BR, TR, TL): eight (joint, weight) slots; slots 4-7 are JOINTS_1 / WEIGHTS_1. */
interface Infl { j: number[]; w: number[] }
function influences(c: Case): Infl[] {
  if (c === "weights-u8" || c === "weights-u16")
    return [{ j: [0, 1, 0, 0], w: [0.2, 0.8, 0, 0] }, { j: [1, 2, 0, 0], w: [0.2, 0.8, 0, 0] }, { j: [2, 3, 0, 0], w: [0.2, 0.8, 0, 0] }, { j: [3, 0, 0, 0], w: [0.2, 0.8, 0, 0] }];
  if (isSet2(c))
    // set 0 weights (0.4, 0.2), set 1 weights (0.2, 0.2): sum 1; multiples of 51 / 255 and 13107 / 65535
    return [
      { j: [0, 1, 0, 0, 2, 3, 0, 0], w: [0.4, 0.2, 0, 0, 0.2, 0.2, 0, 0] },
      { j: [1, 2, 0, 0, 3, 0, 0, 0], w: [0.4, 0.2, 0, 0, 0.2, 0.2, 0, 0] },
      { j: [2, 3, 0, 0, 0, 1, 0, 0], w: [0.4, 0.2, 0, 0, 0.2, 0.2, 0, 0] },
      { j: [3, 0, 0, 0, 1, 2, 0, 0], w: [0.4, 0.2, 0, 0, 0.2, 0.2, 0, 0] }
    ];
  if (c === "zero-weight-middle")
    return [
      { j: [0, 3, 1, 3], w: [0.5, 0, 0.5, 0] },
      { j: [3, 1, 2, 3], w: [0, 0.4, 0.6, 0] },
      { j: [2, 3, 3, 0], w: [0.7, 0, 0, 0.3] },
      { j: [3, 3, 0, 1], w: [0, 0, 0.5, 0.5] }
    ];
  return [{ j: [0, 1, 0, 0], w: [0.5, 0.5, 0, 0] }, { j: [1, 2, 0, 0], w: [0.5, 0.5, 0, 0] }, { j: [2, 3, 0, 0], w: [0.5, 0.5, 0, 0] }, { j: [3, 0, 0, 0], w: [0.5, 0.5, 0, 0] }];
}

const weightAccessor = (cell: CellBuilder, rows: number[][], t: "f32" | "u8" | "u16"): number => {
  const doc = cell.scene.doc;
  if (t === "f32") return doc.addFloats(rows.flat(), "VEC4");
  const bytes = t === "u8" ? u8(rows.flat().map((x) => Math.round(x * 255))) : u16(rows.flat().map((x) => Math.round(x * 65535)));
  return doc.addAccessor({ bufferView: doc.addView(bytes, { target: 34962 }), componentType: t === "u8" ? CT.u8 : CT.u16, normalized: true, count: rows.length, type: "VEC4" });
};

function build(p: Params, cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const c = caseOf(p);
  addXPlate(cell);
  const pose: Local[] = c === "zero-weight-middle" ? [POSE[0], POSE[1], POSE[2], DECOY] : isSet2(c) ? POSE_S2 : POSE;
  // skeleton root -> four sibling joints
  const skel = doc.push("nodes", { name: "skin.skeleton", ...trsOf({ t: SKEL_T }), children: [] as number[] });
  const joints = pose.map((l, i) => doc.push("nodes", { name: `skin.joint${i}`, ...trsOf(l) }));
  doc.json.nodes[skel].children = joints;
  cell.addChild(skel);
  const org = originMat(cell);
  const worldSkel = mul(org, localMat({ t: SKEL_T }));
  const N: Mat4[] = pose.map((l, i) => mul(mul(worldSkel, localMat(l)), invert(mul(worldSkel, localMat(BIND[i])))));
  const ibm = BIND.map((b) => invert(mul(worldSkel, localMat(b))));
  const ibmRows = ibm.map((m) => m.map(clean));
  if (c === "ibm-extra") ibmRows.push(scaleJunk(5), scaleJunk(0.2));
  const ibmView = doc.addView(f32(ibmRows.flat()));
  const skin = doc.push("skins", {
    name: "skin", joints, skeleton: skel,
    inverseBindMatrices: doc.addAccessor({ bufferView: ibmView, componentType: CT.f32, count: ibmRows.length, type: "MAT4" })
  });
  // plate: inverse image of the world-space target under every vertex's blended skin matrix
  const infl = influences(c);
  const target = corners().map((q) => [q[0] + cell.origin[0], q[1] + cell.origin[1], q[2]]);
  const local = target.map((q, i) => transformPoint(invert(blend(N, infl[i].j.slice(0, 4), infl[i].w.slice(0, 4)).map((x, m) => x + blendRest(N, infl[i], m))), q).map((x) => Math.fround(clean(x))));
  const b = bounds(local);
  const attributes: Record<string, number> = { POSITION: doc.addPositions(local.flat(), b.min, b.max), TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()) };
  const jointsOf = (from: number) => infl.flatMap((v) => v.j.slice(from, from + 4));
  const weightsOf = (from: number) => infl.map((v) => v.w.slice(from, from + 4));
  attributes.JOINTS_0 = doc.addAccessor({ bufferView: doc.addView(u8(jointsOf(0)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" });
  attributes.WEIGHTS_0 = weightAccessor(cell, weightsOf(0), isSet2(c) || c.startsWith("weights") ? wType(c) : "f32");
  if (isSet2(c)) {
    attributes.JOINTS_1 = doc.addAccessor({ bufferView: doc.addView(u8(jointsOf(4)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" });
    attributes.WEIGHTS_1 = weightAccessor(cell, weightsOf(4), c === "set2-MAY-mixed" ? "f32" : wType(c));
  }
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4 }] });
  cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh, skin }));
  addCheckMarker(cell);
}

/** Contribution of slots 4-7 to the blended matrix (blend() takes one set of four). */
function blendRest(N: Mat4[], v: Infl, m: number): number {
  let s = 0;
  for (let k = 4; k < 8; k++) if (v.w[k]) s += v.w[k] * N[v.j[k]][m];
  return s;
}
const scaleJunk = (k: number): number[] => [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0.3, -0.4, 0, 1];

/* ---------------------------------------------------------------- mutants */
const prim = (j: GltfJson): GltfJson => j.meshes.find((m: GltfJson) => m.name === "check.plate").primitives[0];
/** Append an accessor whose bufferView carries no `target` (an inverseBindMatrices view may not have one). */
function appendPlain(j: GltfJson, bytes: Uint8Array, fields: Record<string, unknown>): number {
  const old = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
  const off = Math.ceil(old.length / 4) * 4;
  const grown = new Uint8Array(off + bytes.length);
  grown.set(old);
  grown.set(bytes, off);
  j.buffers[0] = { byteLength: grown.length, uri: dataUri(grown) };
  const bv = j.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length }) - 1;
  return j.accessors.push({ bufferView: bv, ...fields }) - 1;
}
const is = (...cs: Case[]) => (p: Params) => cs.includes(caseOf(p));
const read = (j: GltfJson, i: number): number[] => {
  const a = j.accessors[i];
  const v = j.bufferViews[a.bufferView];
  const bytes = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
  const dv = new DataView(bytes.buffer, bytes.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
  return Array.from({ length: a.count * 16 }, (_, k) => dv.getFloat32(k * 4, true));
};

export const skinWeights: FeatureModule = registerFeature({
  id: "skin.weights",
  group: "Skin_Weights",
  summary:
    "Skin influences: unorm8 / unorm16 WEIGHTS_0, (MAY) a second JOINTS_1 / WEIGHTS_1 set in float / unorm8 / unorm16, zero-weight components in between non-zero ones with a decoy joint, and an inverseBindMatrices accessor with more elements than joints.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "occlude",
  covers: [
    "node.skin", "skin.joints", "skin.inverseBindMatrices", "skin.skeleton", "mesh.primitive.attributes=JOINTS_0", "mesh.primitive.attributes=WEIGHTS_0",
    "accessor.componentType=5121", "accessor.componentType=5123", "accessor.normalized",
    "behaviour.skinning-joint-matrices", "behaviour.skin-weights-normalized", "behaviour.skin-second-joint-set-may", "behaviour.skin-zero-weight-components", "behaviour.skin-ibm-extra-elements"
  ],
  coverWhere: {
    "accessor.componentType=5121": { case: ["weights-u8", "set2-MAY-u8", "set2-MAY-mixed"] },
    "accessor.componentType=5123": { case: ["weights-u16", "set2-MAY-u16"] },
    "accessor.normalized": { case: ["weights-u8", "weights-u16", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed"] },
    "behaviour.skin-weights-normalized": { case: ["weights-u8", "weights-u16", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed"] },
    "behaviour.skin-second-joint-set-may": { case: ["set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed"] },
    "behaviour.skin-zero-weight-components": { case: ["zero-weight-middle"] },
    "behaviour.skin-ibm-extra-elements": { case: ["ibm-extra"] }
  },
  coverNotes: {
    "behaviour.skin-second-joint-set-may": "MAY (l.2095): a client may support only one weight / joint set. A red X in the set2-* cells is a capability finding against a MAY, not a conformance error."
  },
  build,
  mutants: [
    gmutant({
      id: "weights-normalized-ignored", description: "Viewer ignores `normalized` on WEIGHTS_n and reads the raw integers (51 and 204 instead of 0.2 and 0.8)",
      effective: is("weights-u8", "weights-u16", "set2-MAY-u8", "set2-MAY-u16"),
      rewrite: (j, p) => {
        if (!is("weights-u8", "weights-u16", "set2-MAY-u8", "set2-MAY-u16")(p)) return;
        for (const k of ["WEIGHTS_0", "WEIGHTS_1"]) if (prim(j).attributes[k] !== undefined) delete j.accessors[prim(j).attributes[k]].normalized;
      }
    }),
    gmutant({
      id: "mixed-normalized-ignored-renormalised", description: "Viewer ignores `normalized` on the unorm8 WEIGHTS_0 and then renormalises every vertex's eight weights to sum 1 (as engines that fix their weights up do): the float set 1 is out of proportion",
      effective: is("set2-MAY-mixed"),
      rewrite: (j, p) => {
        if (!is("set2-MAY-mixed")(p)) return;
        const raw = influences("set2-MAY-mixed").map((v) => [v.w.slice(0, 4).map((x) => Math.round(x * 255)), v.w.slice(4, 8)]);
        const sum = (r: number[][]) => r[0].reduce((a, b) => a + b, 0) + r[1].reduce((a, b) => a + b, 0);
        const rows = (k: 0 | 1) => raw.flatMap((r) => r[k].map((x) => x / sum(r)));
        for (const [name, k] of [["WEIGHTS_0", 0], ["WEIGHTS_1", 1]] as const) {
          prim(j).attributes[name] = appendPlain(j, f32(rows(k)), { componentType: CT.f32, count: 4, type: "VEC4" });
          j.bufferViews[j.bufferViews.length - 1].target = 34962;
        }
      }
    }),
    gmutant({
      id: "second-joint-set-ignored", description: "Viewer supports only the first JOINTS_0 / WEIGHTS_0 set (allowed by a MAY): the second set's influences are lost",
      effective: is("set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed"),
      rewrite: (j, p) => is("set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed")(p) && (delete prim(j).attributes.JOINTS_1, delete prim(j).attributes.WEIGHTS_1)
    }),
    gmutant({
      id: "second-set-read-as-first", description: "Viewer applies JOINTS_1 / WEIGHTS_1 with the joints of set 0 (the two sets are not told apart)",
      effective: is("set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed"),
      rewrite: (j, p) => is("set2-MAY-f32", "set2-MAY-u8", "set2-MAY-u16", "set2-MAY-mixed")(p) && (prim(j).attributes.JOINTS_1 = prim(j).attributes.JOINTS_0)
    }),
    gmutant({
      id: "stops-at-first-zero-weight", description: "Viewer stops reading a vertex's influences at the first zero weight (assumes they are sorted)",
      effective: is("zero-weight-middle"),
      rewrite: (j, p) => {
        if (!is("zero-weight-middle")(p)) return;
        const rows = influences("zero-weight-middle").map((v) => {
          const cut = v.w.slice(0, 4).findIndex((x) => x === 0);
          return v.w.slice(0, 4).map((x, k) => (cut >= 0 && k > cut ? 0 : x));
        });
        prim(j).attributes.WEIGHTS_0 = appendPlain(j, f32(rows.flat()), { componentType: CT.f32, count: 4, type: "VEC4" });
        j.bufferViews[j.bufferViews.length - 1].target = 34962;
      }
    }),
    gmutant({
      id: "zero-weight-floor", description: "Viewer floors every weight at 0.02 (to avoid dividing by zero when renormalising): the decoy joint contributes",
      effective: is("zero-weight-middle"),
      rewrite: (j, p) => {
        if (!is("zero-weight-middle")(p)) return;
        const rows = influences("zero-weight-middle").map((v) => v.w.slice(0, 4).map((x) => Math.max(x, 0.02)));
        prim(j).attributes.WEIGHTS_0 = appendPlain(j, f32(rows.flat()), { componentType: CT.f32, count: 4, type: "VEC4" });
        j.bufferViews[j.bufferViews.length - 1].target = 34962;
      }
    }),
    gmutant({
      id: "ibm-read-from-end", description: "Viewer takes the LAST joints.length elements of an over-long inverseBindMatrices accessor (the extra elements come first)",
      effective: is("ibm-extra"),
      rewrite: (j, p) => {
        if (!is("ibm-extra")(p)) return;
        const skin = j.skins[0];
        const all = read(j, skin.inverseBindMatrices);
        const n = skin.joints.length;
        const rot = [...all.slice(16 * n), ...all.slice(0, 16 * n)]; // junk first: elements 0..n-1 are now the junk + the first joints
        skin.inverseBindMatrices = appendPlain(j, f32(rot), { componentType: CT.f32, count: all.length / 16, type: "MAT4" });
      }
    })
  ]
});
