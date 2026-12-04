/**
 * INVALID-WRITE targets (value class `invalid` of the matrix, writer ia.set): writes that KHR_interactivity pointer/set must answer with `err` and not apply
 * (KHR_interactivity Specification.adoc l.4145-4152: "If any of the <parameter> integer input values is negative ... activate the err output flow and skip the next
 * steps" (l.4148-4149); "If the effective JSON Pointer cannot be resolved against the glTF asset, if the Object Model type of the resolved property does not match the type T,
 * or if the property is not mutable, activate the err output flow" (l.4151-4152)).
 *
 * NOT here: a `value` that is merely invalid for its property (NaN, out of range): "the effective property value becomes implementation-defined ... This is not an error"
 * (l.4135), so a conforming engine MAY apply it and no cell can require a rejection. The wrong-TYPE write of every ordinary probe is the writer's own invalid class.
 *
 * The probes are plates of the core baseColorFactor design (decoy red, target green, furnace lighting); the invalid write targets another property (or the same property with
 * a wrong type / index). The cell is green only when the write was answered with `err` (not `out`), the property kept its value, and the graph's own VALID write of the
 * target colour then worked: every other outcome (graph not run, write accepted, nothing answered) leaves the decoy.
 */
import { pbrFactors } from "./core";
import { M } from "./kit";
import type { Probe } from "./types";

const BASE = (): Probe => pbrFactors().find((p) => p.id === M("pbrMetallicRoughness/baseColorFactor"))!;
const SPEC = "KHR_interactivity Specification.adoc l.4145-4152 (pointer/set: negative index, unresolvable pointer, type mismatch or a property that is not mutable activate `err` and the property is not set)";
const I4: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export const invalidTargets = (): Probe[] => {
  const mk = (id: string, label: string[], why: string, invalid: Omit<NonNullable<Probe["invalid"]>, "why">, post?: Probe["post"]): Probe => ({
    ...BASE(), id, tmpl: id, label, spec: `${SPEC}. ${why}`, readOnly: true, invalid: { ...invalid, why }, ...(post ? { post } : {})
  });
  return [
    mk("/materials/{}/doubleSided", ["write read-only", "doubleSided (bool)"], "doubleSided is read-only in the Object Model (ObjectModel.adoc l.233)", { pointer: (m) => `/materials/${m}/doubleSided`, sig: "bool", value: false, read: true }, (m) => { m.doubleSided = true; }),
    mk("/materials.length", ["write read-only", "/materials.length"], "the array length is read-only (ObjectModel.adoc l.231)", { pointer: () => "/materials.length", sig: "int", value: 0 }),
    mk("/nodes/{}/globalMatrix", ["write read-only", "globalMatrix"], "the global matrix is read-only (ObjectModel.adoc l.244)", { pointer: () => "/nodes/0/globalMatrix", sig: "float4x4", value: I4 }),
    mk("/materials/[i]/pbrMetallicRoughness/baseColorFactor#index-out-of-range", ["write", "material index too big"], "an index past the array end resolves to nothing (l.4151-4152)", { pointer: () => "/materials/[i]/pbrMetallicRoughness/baseColorFactor", params: { i: 1000000 }, sig: "float4", value: [0, 0, 0, 1] }),
    mk("/materials/[i]/pbrMetallicRoughness/baseColorFactor#index-negative", ["write", "negative material index"], "a negative integer parameter activates err (l.4148-4149)", { pointer: () => "/materials/[i]/pbrMetallicRoughness/baseColorFactor", params: { i: -1 }, sig: "float4", value: [0, 0, 0, 1] })
  ];
};
