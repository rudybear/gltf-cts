/**
 * SELF-VERIFYING gate cells of the material / light Object Model pointers (ext.materialGates idiom, see src/features/khr/materialGates.ts).
 *
 * The old pair cells (pairs.ts) compared a reference swatch with the test swatch (comparePair, "weak": the coverage matrix cannot show a red X for a
 * pair). A gate has ONE probe plate and ONE `reveal` marker. The probe is authored with the DECOY value W so that it looks clearly NOT green (red tint,
 * black, white, ...); the graph reads W back with pointer/get, writes the target value V with pointer/set, reads V back (writeFlow) and the probe
 * then shows GREEN exactly when the engine's rendering reacted to the Object Model write. A viewer that ignores the write (the `set-ignored` mutant and
 * every wrong engine) keeps the decoy: the marker is not green. Every design below is documented next to its table (gateTables.ts): which property
 * makes the probe green, under which staging, and why the decoy is not green.
 *
 * Conventions shared by the designs:
 *  - GREEN means the sRGB class of src/raster/markers.ts classifyColour (g > r + 60 and g > b + 40); the decoy is RED or "other" (never green);
 *  - a probe that shows its effect through light gets the dark-red TINT term (emissive 0.2, sRGB 124): without the effect only the tint shows (RED);
 *  - the property value that makes the probe green is `V` (the value the graph writes), the decoy `W` is authored in the asset.
 */
import { addMaterialQuad, materialIndex, type MatSpec } from "../../../cell/materialQuad";
import type { SamplePoint } from "../../../oracle/types";
import { addBackdrop, addSphere } from "../../khr/common";
import type { CellDef, StageApi } from "../asset";
import type { Sig } from "../graph";
import { PTR_NODES, PTR_SET, P, pget, writeFlow, type V } from "./kit";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export const GATE_PLATE = 0.6;
/**
 * UV rectangle of a textured probe: u in the LEFT texel of a two-texel image, v in its upper part, so that every texture transform of the gates
 * (offset 0.5, rotation 1.5 rad, scale 6) moves EVERY sample point of the plate into the RIGHT texel (a transform that is not applied keeps all of them on the left).
 */
export const GATE_UV = { u: [0.1, 0.45] as [number, number], v: [0.55, 0.95] as [number, number] };
/** Sample points inside the probe plate (the probe is uniform: texel, factor or specular peak). */
export const GATE_POINTS: SamplePoint[] = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];

export interface GateDef {
  id: string;
  /** Catalogue templates the cell covers. */
  tmpl: string[];
  label: string[];
  spec: string;
  /** The probe's material authored with the property value `v` (v = W, the decoy, in the asset). */
  material(name: string, v: V): MatSpec;
  /** Extra edits of the material JSON of the probe (texture transforms). */
  post?(m: Json, v: V): void;
  /** JSON path of the property inside the material (or inside the light). */
  path: string[];
  sig: Sig;
  /** Target value (makes the probe green) and decoy (authored, not green). */
  V: V;
  W: V;
  uses: string[];
  /** Plate size (default GATE_PLATE). */
  size?: number;
  tangent?: boolean;
  /** UV set 0 spans the LEFT texel of a two-texel image (texture transforms move the lookup to the right texel). */
  textured?: boolean;
  /** A sphere (transmission / volume designs; the marker is the small centre square) instead of the plate. */
  sphere?: boolean;
  /** Opaque backdrop behind the probe (transmission designs): colour, smaller than the probe. */
  backdrop?: [number, number, number];
  /** The probe is lit by its own light and the pointer addresses that light (`path` is relative to the light). */
  light?: { type: "point" | "spot"; props(v: V): Record<string, unknown>; pos?: [number, number, number]; rotation?: [number, number, number, number] };
  /** Shared scenery of the asset (directional lights), added once per asset. */
  scenery?(st: StageApi): void;
}

/** KHR_lights_punctual light named `name`, added once per asset; returns its index. */
export function sharedLight(st: StageApi, name: string, light: Record<string, unknown>, node: Record<string, unknown> = {}): void {
  const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
  if (ext.lights.some((l: Json) => l.name === name)) return;
  ext.lights.push({ name, ...light });
  st.doc.json.nodes; // (nodes are added through the stage API below)
  st.addNode({ name: `${name}.node`, ...node, extensions: { KHR_lights_punctual: { light: ext.lights.length - 1 } } });
  st.uses("KHR_lights_punctual");
}

/** The cell for a gate definition. */
export function gateCell(d: GateDef): CellDef {
  return {
    id: d.id, label: d.label, spec: d.spec, visual: "pair",
    covers: [...PTR_NODES, ...PTR_SET, ...d.tmpl.map(P)],
    stage(st: StageApi) {
      const [cx, cy] = st.center;
      const size = d.size ?? GATE_PLATE;
      d.scenery?.(st);
      if (d.backdrop) addBackdrop(st.cell, `backdrop.${st.index}`, [cx, cy], [size * 0.8, size * 0.8], d.backdrop);
      const spec = d.material(`probe.${st.index}`, d.W);
      const mat = materialIndex(st.scene, spec);
      d.post?.(st.doc.json.materials[mat], d.W);
      let li = -1;
      if (d.light) {
        const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
        ext.lights.push({ type: d.light.type, name: `light.${st.index}`, ...d.light.props(d.W) });
        li = ext.lights.length - 1;
        st.addNode({ name: `lightnode.${st.index}`, translation: [cx + (d.light.pos?.[0] ?? 0), cy + (d.light.pos?.[1] ?? 0), d.light.pos?.[2] ?? 0.22], ...(d.light.rotation ? { rotation: d.light.rotation } : {}), extensions: { KHR_lights_punctual: { light: li } } });
        st.uses("KHR_lights_punctual");
      }
      if (d.sphere) addSphere(st.cell, `probe.${st.index}`, cx, spec, cy);
      else
        addMaterialQuad(st.cell, {
          name: `probe.${st.index}`, center: [cx, cy], size: [size, size], layer: 2, material: spec, tangent: !!d.tangent,
          ...(d.textured ? { uv0: { u: GATE_UV.u, v: GATE_UV.v } } : {})
        });
      st.uses(...d.uses);
      const ptr = d.light ? `/extensions/KHR_lights_punctual/lights/${li}/${d.path.join("/")}` : `/materials/${mat}/${d.path.join("/")}`;
      st.sim.pointer = ptr;
      st.sim.value = d.V;
      st.cell.addMarker({ id: `c${String(st.index).padStart(2, "0")}`, oracle: "reveal", box: d.sphere ? st.cell.boxOf([cx, cy], [0.12, 0.12], 2) : st.cell.boxOf([cx, cy], [size, size], 2), expected: "green", samplePoints: GATE_POINTS, sim: st.sim });
      return { ptr };
    },
    emit(c, S) {
      c.duration = 0;
      const w = writeFlow(c, { pointer: S.ptr, sig: d.sig, rest: d.W, pass: d.V });
      c.finish(w.pass, w.rows);
    }
  };
}
void pget;
