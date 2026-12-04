/**
 * Staging of a probe into a tile of an asset, writer-neutral: the same objects whichever writer puts the value into the property.
 * `stageProbe(st, d, v)` adds the probe's scenery, backdrop, material, own light, plate / sphere (or the objects of `place`) authored with the property value `v`
 * (the decoy W for every animated or scripted writer, the target V for the static writer) and returns the concrete Object Model pointer plus the judge marker setup.
 */
import { addMaterialQuad, materialIndex } from "../cell/materialQuad";
import { addBackdrop, addSphere } from "../features/khr/common";
import { GATE_PLATE, GATE_POINTS, GATE_UV, type Placement, type Probe, type ProbeStage, type V } from "./types";

export interface Staged {
  /** Object Model pointer of the property in this asset. */
  pointer: string;
  /** The probe's markers (a plate marker at the tile centre unless `place` gave its own). */
  markers: NonNullable<Placement["markers"]>;
  /** The plate / sphere centre marker box (a fallback for probes without own markers). */
  plate: ReturnType<ProbeStage["cell"]["boxOf"]>;
  sample: typeof GATE_POINTS;
}

export function stageProbe(st: ProbeStage, d: Probe, v: V): Staged {
  const [cx, cy] = st.center;
  const size = d.size ?? GATE_PLATE;
  d.scenery?.(st);
  let ptr: string;
  let markers: Placement["markers"];
  if (d.place) {
    ({ pointer: ptr, markers } = d.place(st, v));
  } else {
    if (d.backdrop) addBackdrop(st.cell, `backdrop.${st.index}`, [cx, cy], [size * 0.8, size * 0.8], d.backdrop);
    const spec = d.material!(`probe.${st.index}`, v);
    const mat = materialIndex(st.scene, spec);
    d.post?.(st.doc.json.materials[mat], v);
    let li = -1;
    if (d.light) {
      const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
      ext.lights.push({ type: d.light.type, name: `light.${st.index}`, ...d.light.props(v) });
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
  const plate = d.sphere ? st.cell.boxOf([cx, cy], [0.12, 0.12], 2) : st.cell.boxOf([cx, cy], [size, size], 2);
  return { pointer: ptr, markers: markers ?? [{}], plate, sample: GATE_POINTS };
}
