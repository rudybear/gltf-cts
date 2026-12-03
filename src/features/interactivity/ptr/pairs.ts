/**
 * Pointer cells whose write is judged by the EXISTING extension staging (src/features/khr/common.ts): a REFERENCE swatch authored with the
 * target value V and a TEST swatch authored with a decoy W that looks clearly different (comparePair "same": the pair must look identical).
 * The graph reads V from the reference material with pointer/get (the asset's real authored value), then writes it into the test material
 * with pointer/set and reads it back. If the engine ignores the write (or reads / writes another property) the two swatches stay different and
 * the oracle fails: the same colour comparison the khr.* modules use proves the engine's rendering reacts to the changed Object Model property.
 * Lighting is the extension module's (procedural softbox "env" or the uniform "furnace" for transmission / volume).
 */
import { materialIndex, type MatSpec, type TexSlot } from "../../../cell/materialQuad";
import { addMaterialQuad } from "../../../cell/materialQuad";
import { HOT } from "../../../oracle/env";
import { NEAREST_CLAMP } from "../../materialCommon";
import { DIELECTRIC, PLATE, R, addBackdrop, addSphere, matSpec, slot, texels, type Mat } from "../../khr/common";
import { BD } from "../../khr/transmission";
import type { CellDef, StageApi } from "../asset";
import type { Sig } from "../graph";
import { PTR_NODES, PTR_SET, P, writeFlow, pget, close, type V } from "./kit";
import type { RGBA } from "../../../raster/image";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface PairDef {
  id: string;
  /** Catalogue templates the cell covers. */
  tmpl: string[];
  label: string[];
  spec: string;
  shape: "sphere" | "plate";
  region: "hot" | "whole" | "rim";
  tangent?: boolean;
  /** Plates with textures read UV set 0 (the left texel). */
  textured?: boolean;
  /** Backdrop behind both swatches (transmission / volume). */
  backdrop?: boolean;
  /** Material of a swatch authored with the property value `v`. */
  build(v: V): Mat;
  /** Extra edits of the material JSON of a swatch (texture transforms). */
  post?(m: Json, v: V): void;
  /** JSON path of the property inside the material. */
  path: string[];
  sig: Sig;
  /** Target (reference swatch, written value) and decoy (test swatch before the write). */
  V: V;
  W: V;
  uses: string[];
  /** Lights: every swatch gets its own KHR_lights_punctual light (properties authored with the swatch's value); `path` is then relative to the light. */
  light?: { type: "point" | "spot"; props(v: V): Record<string, unknown> };
}

const X = { ref: -0.235, test: 0.235 };

function swatchBox(cx: number, cy: number, x: number, d: PairDef): { min: [number, number, number]; max: [number, number, number] } {
  if (d.shape === "plate") return { min: [cx + x - PLATE / 2, cy - PLATE / 2, 0.02], max: [cx + x + PLATE / 2, cy + PLATE / 2, 0.02] };
  const [x0, x1, y0, y1] = d.region === "hot" ? [-HOT.halfWidth * R, HOT.halfWidth * R, HOT.y0 * R, HOT.y1 * R] : d.region === "rim" ? [-0.4 * R, 0.4 * R, 0.55 * R, 0.85 * R] : [-R, R, -R, R];
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  return { min: [r6(cx + x + x0), r6(cy + y0), R], max: [r6(cx + x + x1), r6(cy + y1), R] };
}

const at = (json: Json, path: string[]): Json => path.reduce((o, k) => o?.[k], json);

/** The cell for a pair definition. */
export function pairCell(d: PairDef): CellDef {
  return {
    id: d.id, label: d.label, spec: d.spec, visual: "pair",
    covers: [...PTR_NODES, ...PTR_SET, ...d.tmpl.map(P)],
    stage(st: StageApi) {
      const [cx, cy] = st.center;
      const idx: Record<string, number> = {};
      const lightIdx: Record<string, number> = {};
      for (const role of ["ref", "test"] as const) {
        const x = X[role];
        const v = role === "ref" ? d.V : d.W;
        if (d.backdrop) addBackdrop(st.cell, `backdrop.${role}.${st.index}`, [cx + x, cy], [0.45, 0.45], BD);
        const spec: MatSpec = matSpec(`${role}.${st.index}`, d.build(v));
        const mat = materialIndex(st.scene, spec);
        d.post?.(st.doc.json.materials[mat], v);
        idx[role] = mat;
        if (d.light) {
          const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
          ext.lights.push({ type: d.light.type, name: `${role}.light.${st.index}`, ...d.light.props(v) });
          const li = ext.lights.length - 1;
          st.addNode({ name: `${role}.lightnode.${st.index}`, translation: [cx + x, cy, 0.22], extensions: { KHR_lights_punctual: { light: li } } });
          lightIdx[role] = li;
        }
        if (d.shape === "sphere") addSphere(st.cell, `${role}.${st.index}`, cx + x, spec, cy);
        else
          addMaterialQuad(st.cell, {
            name: `${role}.${st.index}`, center: [cx + x, cy], size: [PLATE, PLATE], layer: 2, material: spec, tangent: !!d.tangent,
            ...(d.textured ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 1] as [number, number] } } : {})
          });
      }
      st.uses(...d.uses);
      const root = (role: "ref" | "test") => (d.light ? `/extensions/KHR_lights_punctual/lights/${lightIdx[role]}` : `/materials/${idx[role]}`);
      const base = `${root("test")}/${d.path.join("/")}`;
      const refPtr = `${root("ref")}/${d.path.join("/")}`;
      st.sim.pointer = base;
      st.sim.value = d.V;
      st.cell.addMarker({ id: `r${String(st.index).padStart(2, "0")}`, oracle: "comparePair", box: swatchBox(cx, cy, X.ref, d), expected: "green" });
      st.cell.addMarker({ id: `c${String(st.index).padStart(2, "0")}`, oracle: "comparePair", pairWith: `r${String(st.index).padStart(2, "0")}`, box: swatchBox(cx, cy, X.test, d), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: st.sim });
      void at;
      return { ptr: base, refPtr, refIdx: idx.ref, testIdx: idx.test };
    },
    emit(c, S) {
      c.duration = 0;
      const g = c.g;
      const rg = pget(g, S.refPtr, d.sig);
      const w = writeFlow(c, { pointer: S.ptr, sig: d.sig, rest: d.W, pass: d.V, pre: [rg.ok, close(g, d.sig, rg.v, d.V)] });
      c.finish(w.pass, w.rows);
    }
  };
}

/* ---------- tables ---------- */
export const TT_URI = "KHR_texture_transform";
const px = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a];
const tex = (name: string, a: RGBA, b: RGBA): TexSlot => ({ img: { name, image: texels(a, b) }, sampler: NEAREST_CLAMP });
export const norm = (deg: number): RGBA => {
  const t = (deg * Math.PI) / 180;
  const v = [0, Math.sin(t), Math.cos(t)];
  const l = Math.hypot(...v);
  return [128, Math.round(((v[1] / l + 1) / 2) * 255), Math.round(((v[2] / l + 1) / 2) * 255), 255];
};
export const FLAT: RGBA = [128, 128, 255, 255];
export const TT_FIELDS: { field: "offset" | "rotation" | "scale"; V: V; W: V }[] = [
  { field: "offset", V: [0.5, 0], W: [0, 0] },
  { field: "rotation", V: 1.5, W: 0 },
  { field: "scale", V: [4, 1], W: [1, 1] }
];
export const ttSig = (f: string): Sig => (f === "rotation" ? "float" : "float2");

export { DIELECTRIC, slot };
