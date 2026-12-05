/**
 * On-demand generation of matrix cells (the picker of generate.html; browser-safe). The prebuilt modules fix the probe packing (a sheet per writer / trigger / value);
 * here the caller chooses the probes, writer, trigger and value class and gets ONE sheet of exactly those cells, built by the same writers with the same validity rules
 * (`Writer.valid`). Selecting every probe of a family is the "whole sheet" shortcut: the sheets are packed like the prebuilt ones.
 */
import { FORMATS, type Format } from "../../builder/doc";
import { renderTest, type OneResult } from "../../core";
import { mainFile } from "../../emit";
import { WRITERS, type WriterAxes } from "../../writers";
import { FAMILIES, customMatrixModule, familyProbes, type MatrixSelection } from "./index";

export interface MatrixPickerInfo {
  id: string;
  title: string;
  probes: { id: string; label: string }[];
  writers: { id: string; label: string; triggers: string[]; values: string[] }[];
}

/** Every matrix family with its probes and the writers (and their trigger / value axes): what the picker offers. */
export function matrixPicker(): MatrixPickerInfo[] {
  return FAMILIES.map((def) => ({
    id: def.id,
    title: def.title,
    probes: familyProbes(def).map((p) => ({ id: p.id, label: p.label.join(" ") })),
    writers: WRITERS.filter((w) => familyProbes(def).some((p) => w.triggers.some((trigger) => w.values.some((value) => w.valid(p, { trigger, value }) === true)))).map((w) => ({ id: w.id, label: w.label, triggers: [...w.triggers], values: [...w.values] }))
  }));
}

/** Whether one probe can be written by `writer` with this trigger and value class (`true`) or why not (the writer's own rule). */
export function matrixValid(familyId: string, probeId: string, writerId: string, axes: WriterAxes): true | string {
  const def = FAMILIES.find((f) => f.id === familyId);
  const probe = def && familyProbes(def).find((p) => p.id === probeId);
  const w = WRITERS.find((x) => x.id === writerId);
  if (!def || !probe || !w) return "unknown family, probe or writer";
  if (!w.triggers.includes(axes.trigger) || !w.values.includes(axes.value)) return `${w.id} has no trigger ${axes.trigger} / value ${axes.value}`;
  return w.valid(probe, axes);
}

/** The number of sheets the selection packs into (`generateMatrix` builds the one named by `sheet`, 1-based). */
export function matrixSheets(familyId: string, sel: MatrixSelection): number {
  return customMatrixModule(familyId, sel).axes.find((a) => a.name === "sheet")!.values.length;
}

const dash = (s: string) => s.replace(/\./g, "-");

/** One sheet of the selected cells in one format. Throws an Error (with the reason) when the selection cannot be built. */
export function generateMatrix(familyId: string, sel: MatrixSelection, sheet = 1, format: Format = "glTF-Binary"): OneResult {
  if (!FORMATS.includes(format)) throw new Error(`unknown format ${format}`);
  const feature = customMatrixModule(familyId, sel);
  const pad = String(sheet).padStart(2, "0");
  if (!feature.axes.find((a) => a.name === "sheet")!.values.map(String).includes(pad)) throw new Error(`the selection has sheets 01..${feature.axes.find((a) => a.name === "sheet")!.values.at(-1)}, not ${pad}`);
  const params = { writer: sel.writer, trigger: sel.trigger, value: sel.value, sheet: pad };
  const name = `${feature.group}_${dash(sel.writer)}${sel.trigger === "none" ? "" : `_${sel.trigger}`}${sel.value === "typical" ? "" : `_${sel.value}`}_${sel.probes.length === 1 ? (sel.probes[0].split("/").filter((x) => x && x !== "{}").slice(-2).join("-").replace(/[^A-Za-z0-9]+/g, "-") || "Cell") : "Custom"}_${pad}`;
  const ok = feature.valid ? feature.valid(params) : true;
  if (ok !== true) throw new Error(String(ok));
  const r = renderTest({ feature, params, index: 1, name }, [format]);
  const path = mainFile(feature.group, name, format);
  return { name, path, bytes: r.files.get(path)!, files: r.files, entry: r.entry };
}
