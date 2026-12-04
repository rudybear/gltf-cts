/**
 * SELF-VERIFYING gate cells of the material / light Object Model pointers (ext.materialGates idiom, see src/features/khr/materialGates.ts).
 *
 * The old pair cells (pairs.ts) compared a reference swatch with the test swatch (comparePair, "weak": the coverage matrix cannot show a red X for a
 * pair). A gate has ONE probe plate and ONE `reveal` marker. The probe is authored with the DECOY value W so that it looks clearly NOT green (red tint,
 * black, white, ...); the graph reads W back with pointer/get, writes the target value V with pointer/set, reads V back (writeFlow) and the probe
 * then shows GREEN exactly when the engine's rendering reacted to the Object Model write. A viewer that ignores the write (the `set-ignored` mutant and
 * every wrong engine) keeps the decoy: the marker is not green. Every design below is documented next to its table (src/probes): which property
 * makes the probe green, under which staging, and why the decoy is not green.
 *
 * Conventions shared by the designs:
 *  - GREEN means the sRGB class of src/raster/markers.ts classifyColour (g > r + 60 and g > b + 40); the decoy is RED or "other" (never green);
 *  - a probe that shows its effect through light gets the dark-red TINT term (emissive 0.2, sRGB 124): without the effect only the tint shows (RED);
 *  - the property value that makes the probe green is `V` (the value the graph writes), the decoy `W` is authored in the asset.
 */
import { addMaterialQuad, materialIndex } from "../../../cell/materialQuad";
import { GATE_PLATE, GATE_POINTS, GATE_UV, type Placement, type Probe } from "../../../probes";
import { addBackdrop, addSphere } from "../../khr/common";
import type { CellDef, StageApi } from "../asset";
import type { Sig } from "../graph";
import { PTR_NODES, PTR_SET, P, writeFlow } from "./kit";

/** `finalize` of the module of solo probes viewed through their own camera: the grey backplate and the labels would sit in the camera's view. */
export const dropViewDecor = (doc: import("../../../builder/doc").Doc): void => {
  const nodes = doc.json.nodes as { name?: string; children?: number[] }[];
  const root = nodes[doc.json.scenes[0].nodes[0]];
  root.children = (root.children ?? []).filter((c) => nodes[c].name !== "backplate" && !nodes[c].name?.startsWith("label"));
};

/** Probes the graph can write: KHR_interactivity has no array type (Specification.adoc l.4081-4085), so a `float[]` probe (node weights) is for KHR_animation_pointer only. */
export const writable = (d: Probe): boolean => d.sig !== "float[]";

/**
 * The cell of a probe written by pointer/set (the graph reads W back, writes V, reads V back). A probe with `place` (node, morph weights, camera) adds its own
 * objects and names its pointer; a `solo` probe (a camera) is the only cell of its asset and is judged through the camera: no backplate, no labels.
 */
export function gateCell(d: Probe): CellDef {
  if (d.sig === "float[]") throw new Error(`${d.id}: a float[] probe cannot be written by KHR_interactivity`);
  const sig: Sig = d.sig;
  return {
    id: d.id, label: d.label, spec: d.spec, visual: "pair",
    covers: [...PTR_NODES, ...PTR_SET, P(d.tmpl)],
    stage(st: StageApi) {
      const [cx, cy] = st.center;
      const size = d.size ?? GATE_PLATE;
      d.scenery?.(st);
      let ptr: string;
      let markers: Placement["markers"];
      if (d.place) {
        ({ pointer: ptr, markers } = d.place(st, d.W));
      } else {
        if (d.backdrop) addBackdrop(st.cell, `backdrop.${st.index}`, [cx, cy], [size * 0.8, size * 0.8], d.backdrop);
        const spec = d.material!(`probe.${st.index}`, d.W);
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
            name: `probe.${st.index}`, center: [cx, cy], size: [size, size], layer: 2, material: spec, tangent: !!d.tangent, ...(d.normal ? { normal: d.normal } : {}),
            ...(d.textured ? { uv0: { u: GATE_UV.u, v: GATE_UV.v } } : {})
          });
        ptr = d.light ? `/extensions/KHR_lights_punctual/lights/${li}/${d.path.join("/")}` : `/materials/${mat}/${d.path.join("/")}`;
      }
      st.uses(...d.uses);
      st.sim.pointer = ptr;
      st.sim.value = d.V;
      const plate = d.sphere ? st.cell.boxOf([cx, cy], [0.12, 0.12], 2) : st.cell.boxOf([cx, cy], [size, size], 2);
      (markers ?? [{}]).forEach((m, k) =>
        st.cell.addMarker({
          id: `c${String(st.index).padStart(2, "0")}${k ? String.fromCharCode(97 + k) : ""}`, oracle: "reveal", box: m.box ?? plate, expected: "green", samplePoints: m.samplePoints ?? GATE_POINTS,
          ...(m.screenBox ? { screenBox: m.screenBox } : {}), ...(m.forbidRed ? { forbidRed: true as const } : {}), sim: st.sim
        })
      );
      return { ptr };
    },
    emit(c, S) {
      c.duration = 0;
      const w = writeFlow(c, { pointer: S.ptr, sig, rest: d.W, pass: d.V });
      c.finish(w.pass, w.rows);
    }
  };
}
