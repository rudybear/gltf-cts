/**
 * KHR_animation_pointer on material factors (khr.animationPointer.material) and on KHR_node_visibility (khr.animationPointer.visibility).
 *
 * Spec: Khronos/KHR_animation_pointer/README.md l.41-43 (the property must be mutable and defined: explicit, or defaulted inside an existing
 * object), l.70-86 (output accessor type per Object Model type: float4 VEC4, float3 VEC3, float SCALAR, bool SCALAR),
 * l.88-102 (float outputs may be normalized integers; bool outputs: unsigned byte, 0 = false, STEP only), l.110-113 (node-less target:
 * ignored by a viewer without the extension). Object Model (ObjectModel.adoc): /materials/{}/pbrMetallicRoughness/baseColorFactor float4
 * l.188, /materials/{}/emissiveFactor float3 l.185, /materials/{}/alphaCutoff float l.184, /materials/{}/extensions/KHR_materials_emissive_strength/
 * emissiveStrength float l.375, /nodes/{}/extensions/KHR_node_visibility/visible bool (KHR_node_visibility README l.57-62).
 *
 * khr.animationPointer.material: a flat plate over the red X plate whose material property is animated. The REST value of the property is
 * the failing one (baseColorFactor / emissiveFactor: red; alphaCutoff 0.9 above the base alpha 0.6, the MASK plate is discarded and the X shows;
 * emissiveStrength 0: the black plate is not green, a weaker detection), every KEY is green-classified (alpha cutoff: always below 0.6), so a
 * correct viewer shows green at every instant (looping, any speed) while a viewer that ignores the node-less channels shows the failing rest value.
 * WEAK POINT, stated plainly: colour classification is convex (green stays green between two green keys), so STEP vs LINEAR interpolation is NOT
 * observable on these properties (the node and texture modules, which use the same sampler machinery, prove it); what IS observable here is that the
 * pointer resolves to the right property and material, that the values are decoded (float, unorm8, unorm16) and that the CUBICSPLINE element layout
 * (in-tangent, value, out-tangent per key) is read right (the tangent elements are zeros / black / cutoff 0: a viewer that reads the first K
 * elements as keys shows black or hides the plate).
 *
 * khr.animationPointer.visibility: two coincident green plates A and B over the X plate, both explicitly visible: false at rest; STEP bool
 * channels (unsigned byte) show A in [0, 2) and B in [1, 3] (overlapping, so a bool read inverted leaves a gap in [1, 2)). A viewer that ignores the channels, applies only the first channel or reads the
 * bool inverted exposes the X. A decoy plate with the red X art sits on top, visible at rest and hidden by a third channel: a viewer that
 * knows KHR_animation_pointer but not KHR_node_visibility (it shows A, B and the decoy: no hiding) still shows red. `target`: the plate itself, or a parent node whose child is the plate (visibility inherits).
 */
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { CT } from "../../builder/doc";
import { encodeOut, getAnimation, addInput, addPointerChannel, segmentTimes, tangentsOf, type OutType } from "../anim/common";
import { NOT_NORMALIZED } from "../anim/mutants";
import { addCheckMarker, addXPlate, ATLAS_TL, CHECK_LAYER, CHECK_SIZE, geomImage, NEAREST_CLAMP, X_TL } from "../geom/common";
import { LAYER_DZ } from "../../cell/cell";
import { b64decode, loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { dataUri } from "../../builder/bytes";
import { mutant } from "../geom/common";
import { POINTER_EXT } from "./animationPointerNode";
import { pointerOf } from "../../probes";

export const EMISSIVE_STRENGTH_EXT = "KHR_materials_emissive_strength";
export const VISIBILITY_EXT = "KHR_node_visibility";
export const KEY_TIMES = [0, 1, 3];
const DURATION = 3;

type PropName = "baseColorFactor" | "emissiveFactor" | "emissiveStrength" | "alphaCutoff" | "baseColorFactorDefault" | "emissiveFactorDefault";
interface PropDef { dims: number; rest: number[]; keys: number[][]; ptr: (m: number) => string; float?: true }
// Object Model templates of the animated properties (emissiveStrength is a probe of src/probes; the other three are still PROBE_GAPS)
const BASE_COLOR = "/materials/{}/pbrMetallicRoughness/baseColorFactor";
const EMISSIVE = "/materials/{}/emissiveFactor";
const EMISSIVE_STRENGTH = `/materials/{}/extensions/${EMISSIVE_STRENGTH_EXT}/emissiveStrength`;
const ALPHA_CUTOFF = "/materials/{}/alphaCutoff";
const GREENS3 = [[0, 0.305, 0.045], [0, 0.5, 0.1], [0.02, 0.4, 0]];
export const PROPS: Record<PropName, PropDef> = {
  baseColorFactor: { dims: 4, rest: [0.8, 0, 0, 1], keys: GREENS3.map((g) => [...g, 1]), ptr: (m) => pointerOf(BASE_COLOR, m) },
  emissiveFactor: { dims: 3, rest: [0.8, 0, 0], keys: GREENS3, ptr: (m) => pointerOf(EMISSIVE, m) },
  emissiveStrength: { dims: 1, rest: [0], keys: [[1], [1.6], [1.3]], ptr: (m) => pointerOf(EMISSIVE_STRENGTH, m), float: true },
  alphaCutoff: { dims: 1, rest: [0.9], keys: [[0.1], [0.45], [0.3]], ptr: (m) => pointerOf(ALPHA_CUTOFF, m) },
  // README l.43-45: a property that is only IMPLIED by its default (the parent object exists) is a valid target. The JSON omits the property: its value at rest is the default
  // (baseColorFactor [1, 1, 1, 1] = a white plate, emissiveFactor [0, 0, 0] on a black base = a black plate), neither is green
  baseColorFactorDefault: { dims: 4, rest: [1, 1, 1, 1], keys: GREENS3.map((g) => [...g, 1]), ptr: (m) => pointerOf(BASE_COLOR, m) },
  emissiveFactorDefault: { dims: 3, rest: [0, 0, 0], keys: GREENS3, ptr: (m) => pointerOf(EMISSIVE, m) }
};
export const BASE_ALPHA = 0.6;
export const MAT = "fx.anim";
const TYPES = ["", "SCALAR", "VEC2", "VEC3", "VEC4"];

/* eslint-disable @typescript-eslint/no-explicit-any */
const isPtr = (c: any) => c.target?.path === "pointer";
const ptrOf = (c: any): string => c.target.extensions.KHR_animation_pointer.pointer;
const setPtr = (c: any, s: string) => (c.target.extensions.KHR_animation_pointer.pointer = s);

const propOf = (p: Params) => p.property as PropName;
const unsigned = (p: Params) => p.output === "unorm8" || p.output === "unorm16";

export const animationPointerMaterial: FeatureModule = registerFeature({
  id: "khr.animationPointer.material",
  group: "KHR_animation_pointer_material",
  summary:
    "KHR_animation_pointer on material properties: baseColorFactor, emissiveFactor, emissiveStrength, alphaCutoff animated by pointer channels (STEP, LINEAR, CUBICSPLINE; float and normalized outputs). The rest value is the failing one (red plate / discarded plate), every key is green, so the plate is green at any instant only if the channel is applied.",
  axes: [
    { name: "property", values: ["baseColorFactor", "emissiveFactor", "emissiveStrength", "alphaCutoff", "baseColorFactorDefault", "emissiveFactorDefault"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "unorm8", "unorm16"] }
  ],
  valid: (p) =>
    propOf(p) === "emissiveStrength" && p.output !== "float32" ? "emissiveStrength exceeds the normalized range"
      : p.property.toString().endsWith("Default") && (p.output !== "float32" || p.interpolation === "CUBICSPLINE") ? "defaulted targets are tested with float32 STEP / LINEAR outputs"
      : true,
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [POINTER_EXT],
  covers: [`${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.integer-output-conversion`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`, `${POINTER_EXT}/behaviour.default-valued-target`, `${POINTER_EXT}/behaviour.output-accessor-type-matches`],
  coverWhere: {
    [`${POINTER_EXT}/behaviour.integer-output-conversion`]: { output: ["unorm8", "unorm16"] },
    [`${POINTER_EXT}/behaviour.default-valued-target`]: { property: ["baseColorFactorDefault", "emissiveFactorDefault"] }
  },
  coverNotes: {
    [`${POINTER_EXT}/behaviour.unsupported-channels-ignored`]: "a viewer without the extension keeps the failing rest value",
    [`${POINTER_EXT}/behaviour.output-accessor-type-matches`]: "every channel's output accessor has the type of the animated property (VEC4 colour, VEC3 emissive, SCALAR cutoff / strength, README l.70-86); mutant output-type-mismatch drives a property of another type with it",
  },
  times: () => segmentTimes(KEY_TIMES, DURATION),
  build(p, cell) {
    const prop = propOf(p);
    const def = PROPS[prop];
    const doc = cell.scene.doc;
    if (prop === "emissiveStrength") doc.json.extensionsUsed = [...new Set([...(doc.json.extensionsUsed ?? []), EMISSIVE_STRENGTH_EXT])];
    addXPlate(cell);
    const node = cell.addQuad({ name: "check.plate", center: [0, 0], size: [CHECK_SIZE, CHECK_SIZE], layer: CHECK_LAYER, material: { name: MAT, baseColorFactor: [0, 0, 0, 1] } });
    const mi = doc.json.meshes[doc.json.nodes[node].mesh].primitives[0].material as number;
    const m = doc.json.materials[mi];
    m.name = MAT;
    if (prop === "baseColorFactor") m.pbrMetallicRoughness.baseColorFactor = [...def.rest];
    else m.pbrMetallicRoughness.baseColorFactor = prop === "alphaCutoff" ? [0, 0.305, 0.045, BASE_ALPHA] : [0, 0, 0, 1];
    if (prop === "baseColorFactorDefault") delete m.pbrMetallicRoughness.baseColorFactor; // implied by its default (white)
    // emissiveFactorDefault: the material has no emissiveFactor (default [0, 0, 0]) over the black base colour
    m.pbrMetallicRoughness.metallicFactor = 0;
    m.pbrMetallicRoughness.roughnessFactor = 1;
    if (prop === "emissiveFactor") m.emissiveFactor = [...def.rest];
    if (prop === "emissiveStrength") (m.emissiveFactor = [0, 0.3, 0.04], (m.extensions = { [EMISSIVE_STRENGTH_EXT]: { emissiveStrength: def.rest[0] } }));
    if (prop === "alphaCutoff") (m.alphaMode = "MASK", (m.alphaCutoff = def.rest[0]));
    // sampler: keys, CUBICSPLINE with in / value / out per key
    const interp = p.interpolation as string;
    const cubic = interp === "CUBICSPLINE";
    const keys = def.keys;
    const tan = cubic ? (unsigned(p) ? { tanIn: keys.map((k) => k.map(() => 0)), tanOut: keys.map((k) => k.map(() => 0)) } : tangentsOf(KEY_TIMES, keys, 0.25)) : undefined;
    const flat: number[] = [];
    KEY_TIMES.forEach((_, k) => {
      const z = keys[k].map(() => 0);
      if (cubic) flat.push(...(k === 0 ? z : tan!.tanIn[k]), ...keys[k], ...(k === KEY_TIMES.length - 1 ? z : tan!.tanOut[k]));
      else flat.push(...keys[k]);
    });
    const enc = encodeOut(p.output as OutType, flat);
    const output = doc.addAccessor({
      bufferView: doc.addView(enc.bytes), componentType: enc.componentType, ...(enc.normalized ? { normalized: true } : {}), count: flat.length / def.dims, type: TYPES[def.dims]
    });
    const anim = getAnimation(doc, 0);
    anim.samplers.push({ input: addInput(doc, KEY_TIMES), output, interpolation: interp });
    addPointerChannel(anim, 0, def.ptr(mi));
    addCheckMarker(cell);
  },
  mutants: materialMutants()
});

/** The colour pointers exchanged: baseColorFactor <-> emissiveFactor. */
function swapColourPointers(j: any): void {
  (j.animations ?? []).forEach((a: any) =>
    a.channels.filter(isPtr).forEach((c: any) => setPtr(c, ptrOf(c).endsWith("/baseColorFactor") ? ptrOf(c).replace("/pbrMetallicRoughness/baseColorFactor", "/emissiveFactor") : ptrOf(c).replace(/\/emissiveFactor$/, "/pbrMetallicRoughness/baseColorFactor")))
  );
}

function materialMutants(): Mutant[] {
  const cubic = (p: Params) => p.interpolation === "CUBICSPLINE";
  return [
    mutant({
      id: "pointer-channels-ignored",
      description: "Viewer without KHR_animation_pointer: the node-less pointer channels are dropped, the property keeps its (failing) rest value",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c))))
    }),
    { ...mutant({
      id: "default-target-unresolved",
      description: "Viewer resolves a pointer only against properties that are present in the JSON: a target implied by its default (README l.43-45) is not found and the channel is dropped",
      effective: (p) => String(propOf(p)).endsWith("Default"),
      rewrite: (j) =>
        (j.animations ?? []).forEach((a: any) => {
          const present = (ptr: string) => { let o: any = j; for (const seg of ptr.split("/").slice(1)) { if (o === undefined || o === null || !(seg in Object(o))) return false; o = o[seg]; } return true; };
          a.channels = a.channels.filter((c: any) => !isPtr(c) || present(ptrOf(c)));
        })
    }), covers: [`${POINTER_EXT}/behaviour.default-valued-target`] },
    mutant({
      id: "pointer-material-index-offset",
      description: "Viewer resolves /materials/N against the wrong list (N + 1): the animated material is never touched",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => a.channels.filter(isPtr).forEach((c: any) => setPtr(c, ptrOf(c).replace(/^\/materials\/(\d+)/, (_m, n) => `/materials/${Number(n) + 1}`))))
    }),
    mutant({
      id: "pointer-base-emissive-swapped",
      description: "Viewer confuses baseColorFactor and emissiveFactor (the pointer is applied to the other colour slot)",
      effective: (p) => propOf(p) === "baseColorFactor" || propOf(p) === "emissiveFactor" || propOf(p) === "baseColorFactorDefault",
      rewrite: swapColourPointers
    }),
    mutant({
      id: "pointer-extension-property-unresolved",
      description: "Viewer resolves only core material pointers; /materials/N/extensions/... is not mapped to the extension's property",
      effective: (p) => propOf(p) === "emissiveStrength",
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c) || !ptrOf(c).includes("/extensions/"))))
    }),
    mutant({
      id: "cubic-layout-ignored",
      description: "Viewer reads a CUBICSPLINE output as plain keys: the first K elements (in-tangent, value, out-tangent of the first keys) are taken as the key values",
      effective: (p) => cubic(p) && propOf(p) !== "alphaCutoff",
      rewrite: (j) =>
        (j.animations ?? []).forEach((a: any) =>
          a.samplers.forEach((s: any) => {
            if (s.interpolation !== "CUBICSPLINE") return;
            j.accessors[s.output].count = j.accessors[s.input].count;
            s.interpolation = "LINEAR";
          })
        )
    }),
    { ...mutant({
      id: "output-type-mismatch",
      description: "Viewer does not match the keyframe element type to the animated property: the VEC4 colour channel drives the float3 emissiveFactor and the VEC3 emissive channel the float4 baseColorFactor",
      effective: (p) => ["baseColorFactor", "emissiveFactor", "baseColorFactorDefault"].includes(String(propOf(p))),
      rewrite: swapColourPointers
    }), covers: [`${POINTER_EXT}/behaviour.output-accessor-type-matches`] },
    NOT_NORMALIZED((p) => p.output !== "float32")
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Node visibility

const VIS_KEYS = [0, 1, 2, 3];
const VIS_DURATION = 3;
export const animationPointerVisibility: FeatureModule = registerFeature({
  id: "khr.animationPointer.visibility",
  group: "KHR_animation_pointer_node_visibility",
  summary:
    "KHR_animation_pointer on KHR_node_visibility: two coincident check plates, hidden at rest, shown by overlapping STEP bool pointer channels (A in [0,2), B in [1,3]) and a red X decoy plate on top, visible at rest and hidden by a pointer channel (the plate itself or a parent node). Ignoring the channels, applying only the first, or inverting the bool shows red.",
  axes: [{ name: "target", values: ["plate", "parent"], describe: (v) => (v === "parent" ? "parent node of the plate" : "the plate node") }],
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [POINTER_EXT, VISIBILITY_EXT],
  covers: [`${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.int-bool-outputs`, `${POINTER_EXT}/behaviour.int-bool-step-only`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`, `${VISIBILITY_EXT}/behaviour.pointer-mutable`],
  coverWhere: {},
  times: () => segmentTimes(VIS_KEYS, VIS_DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell);
    const mat = { name: "vis.check", baseColorFactor: [0, 0.305, 0.045, 1] as [number, number, number, number] };
    const xMat = cell.scene.material({ name: "vis.decoy", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP });
    const anim = getAnimation(doc, 0);
    const targets: number[] = [];
    const z = (CHECK_LAYER + 0) * LAYER_DZ;
    // plates A and B (green, hidden at rest) and the decoy D (the red X art over everything, visible at rest, hidden by the animation)
    const specs = [
      { name: "check.a", mesh: cell.scene.quadMesh("check.a", CHECK_SIZE, CHECK_SIZE, cell.scene.material(mat)), z, rest: false },
      { name: "check.b", mesh: cell.scene.quadMesh("check.b", CHECK_SIZE, CHECK_SIZE, cell.scene.material(mat)), z, rest: false },
      { name: "decoy.x", mesh: cell.scene.quadMesh("decoy.x", CHECK_SIZE, CHECK_SIZE, xMat, X_TL), z: z + LAYER_DZ, rest: true }
    ];
    for (const sp of specs) {
      const ext = { [VISIBILITY_EXT]: { visible: sp.rest } };
      if (p.target === "plate") {
        const plate = cell.scene.node({ name: sp.name, mesh: sp.mesh, translation: [0, 0, sp.z] });
        doc.json.nodes[plate].extensions = ext;
        targets.push(plate);
      } else {
        const plate = cell.scene.node({ name: sp.name, mesh: sp.mesh });
        targets.push(doc.push("nodes", { name: `${sp.name}.parent`, translation: [0, 0, sp.z], extensions: ext, children: [plate] }));
      }
    }
    targets.forEach((n) => cell.addChild(n));
    // A shows in [0, 2), B in [1, 3]: both in [1, 2) (so that a bool read inverted leaves a gap there); the decoy is hidden from t = 0 on
    const values = [[1, 1, 0, 0], [0, 1, 1, 1], [0, 0, 0, 0]];
    targets.forEach((n, i) => {
      const enc = new Uint8Array(values[i]);
      const output = doc.addAccessor({ bufferView: doc.addView(enc), componentType: CT.u8, count: 4, type: "SCALAR" });
      anim.samplers.push({ input: addInput(doc, VIS_KEYS), output, interpolation: "STEP" });
      addPointerChannel(anim, anim.samplers.length - 1, `/nodes/${n}/extensions/${VISIBILITY_EXT}/visible`);
    });
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "pointer-channels-ignored",
      description: "Viewer without KHR_animation_pointer: A and B stay hidden and the decoy X stays visible (their rest values)",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c))))
    }),
    mutant({
      id: "pointer-first-channel-only",
      description: "Viewer applies only the first pointer channel of an animation: the second plate is never shown",
      effective: () => true,
      rewrite: (j) =>
        (j.animations ?? []).forEach((a: any) => {
          let seen = false;
          a.channels = a.channels.filter((c: any) => !isPtr(c) || (!seen && (seen = true)));
        })
    }),
    mutant({
      id: "bool-inverted",
      description: "Viewer reads the bool output inverted (0 = true)",
      effective: () => true,
      rewrite: (j) => {
        const bufs = loadBuffers(j);
        const bytes = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
        for (const a of j.animations ?? [])
          for (const c of a.channels.filter(isPtr)) {
            const acc = j.accessors[a.samplers[c.sampler].output];
            const at = (j.bufferViews[acc.bufferView].byteOffset ?? 0) + (acc.byteOffset ?? 0);
            readAccessor(j, bufs, a.samplers[c.sampler].output).forEach((r, k) => (bytes[at + k] = r[0] ? 0 : 1));
          }
        j.buffers[0] = { byteLength: bytes.length, uri: dataUri(bytes) };
      }
    })
  ]
});
