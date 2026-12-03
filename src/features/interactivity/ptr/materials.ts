/**
 * Core material Object Model pointers whose write is visible on the flat-lit check plate (ObjectModel.adoc l.184-190, l.229-231):
 * baseColorFactor (alpha MASK: the plate appears when alpha reaches 1), alphaCutoff (a plate of alpha 0.5 is discarded until the cutoff drops
 * below it), emissiveFactor (a black plate with an emissive texture shows the check only when the factor is 1), and doubleSided, which is
 * read-only (l.231): a write must answer `err`. metallic / roughness / normal scale / occlusion strength need lighting and live in the env
 * pair modules (pairs.ts).
 */
import type { CellDef, StageApi } from "../asset";
import { PASS_Z } from "./nodes";
import { PTR_NODES, PTR_SET, P, close, pget, roFlow, writeFlow } from "./kit";

const OM = "ObjectModel.adoc";

export function materialCells(): CellDef[] {
  const cells: CellDef[] = [];
  const plateMat = (st: StageApi, edit: (m: any) => void): { pointerBase: string } => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const mat = st.ownMaterial();
    st.doc.json.nodes[st.checkNode].translation = [st.center[0], st.center[1], PASS_Z];
    edit(st.doc.json.materials[mat]);
    return { pointerBase: `/materials/${mat}` };
  };
  const writeCell = (id: string, label: string[], tmpl: string, sub: string, sig: "float" | "float3" | "float4", rest: number | number[], pass: number | number[], edit: (m: any) => void, spec: string, simValue: number | number[] = pass): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
    cells.push({
      id, label, spec, covers: [...PTR_NODES, ...PTR_SET, P(tmpl)],
      stage(st) { const r = plateMat(st, edit); st.sim.pointer = `${r.pointerBase}/${sub}`; st.sim.value = simValue; return r; },
      emit(c, S) {
        c.duration = 0;
        const w = writeFlow(c, { pointer: `${S.pointerBase}/${sub}`, sig, rest, pass });
        c.finish(w.pass, w.rows, null);
      }
    });
  };
  writeCell("/materials/{}/pbrMetallicRoughness/baseColorFactor", ["baseColorFactor", "alpha 0 -> 1 (MASK)"], "/materials/{}/pbrMetallicRoughness/baseColorFactor", "pbrMetallicRoughness/baseColorFactor", "float4", [1, 1, 1, 0], [1, 1, 1, 1],
    (m) => { m.alphaMode = "MASK"; m.alphaCutoff = 0.5; m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0]; }, `l.4022, l.4096; ${OM} l.188 (baseColorFactor, float4, mutable); glTF alphaMode MASK discards alpha < alphaCutoff`);
  writeCell("/materials/{}/alphaCutoff", ["alphaCutoff", "0.75 -> 0.25 (MASK)"], "/materials/{}/alphaCutoff", "alphaCutoff", "float", 0.75, 0.25,
    (m) => { m.alphaMode = "MASK"; m.alphaCutoff = 0.75; m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 0.5]; }, `${OM} l.184 (alphaCutoff, float, mutable); the plate has alpha 0.5, discarded while the cutoff is 0.75`);
  writeCell("/materials/{}/emissiveFactor", ["emissiveFactor", "black -> white"], "/materials/{}/emissiveFactor", "emissiveFactor", "float3", [0, 0, 0], [1, 1, 1],
    (m) => {
      m.pbrMetallicRoughness.emissiveTexture = undefined;
      m.emissiveTexture = m.pbrMetallicRoughness.baseColorTexture;
      m.pbrMetallicRoughness.baseColorTexture = undefined;
      m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1];
      m.emissiveFactor = [0, 0, 0];
    }, `${OM} l.185 (emissiveFactor, float3, mutable); the check image is the emissive texture of a black material`);
  cells.push({
    id: "/materials/{}/doubleSided", label: ["doubleSided", "ro bool"], spec: `${OM} l.231 (doubleSided, bool, read-only): get returns the authored true, pointer/set answers err (Specification.adoc l.4129-4131)`,
    covers: [...PTR_NODES, ...PTR_SET, P("/materials/{}/doubleSided")],
    stage(st) { const m = plateMat(st, (j) => { j.doubleSided = true; }); st.doc.json.nodes[st.checkNode].translation = [st.center[0], st.center[1], -0.0625]; return { m }; },
    emit(c, S) {
      const g = c.g;
      const ptr = `${S.m.pointerBase}/doubleSided`;
      const r = pget(g, ptr, "bool");
      const rows = roFlow(c, { pointer: ptr, sig: "bool", value: g.b(false), pre: [r.ok, close(g, "bool", r.v, true)], want: true });
      c.finish(g.and(rows), rows);
    }
  });
  return cells;
}
