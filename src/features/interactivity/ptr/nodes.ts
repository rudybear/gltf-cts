/**
 * Object Model pointers of glTF nodes (core + KHR_node_visibility / selectability / hoverability), spec Specification.adoc l.3861-4163
 * (pointer/get, pointer/set) and ObjectModel.adoc (the glTF 2.0 Object Model). Every cell reads the asset's REAL authored value with
 * pointer/get; mutable properties are written and read back, and where the write is visible the red X turns into the green check only
 * when the engine applied it; read-only properties must answer `err` to pointer/set (l.4129-4131).
 */
import { CHECK_LAYER } from "../../geom/common";
import { LAYER_DZ } from "../../../cell/cell";
import type { CellDef } from "../asset";
import { PTR_NODES, PTR_SET, P, N, capture, carrier, close, mustErr, pget, roFlow, roundTrip, writeFlow } from "./kit";
import type { Sig } from "../graph";

export const PASS_Z = CHECK_LAYER * LAYER_DZ;
export const REST_Z = -0.0625;
const OM = "ObjectModel.adoc";

/** Rest the plate behind the backplate with dyadic z so a get compares exactly. */
const restTranslation = (cx: number, cy: number): number[] => [cx, cy, REST_Z];

export function nodeCells(): CellDef[] {
  const cells: CellDef[] = [];
  const plate = (o: { id: string; label: string[]; tmpl: string; path: string; sig: Sig; rest: (c: number[]) => number[] | boolean; pass: (c: number[]) => number[] | boolean; stage?: (st: Parameters<NonNullable<CellDef["stage"]>>[0]) => void; ext?: string; spec: string }): CellDef => ({
    id: o.id, label: o.label, spec: o.spec, covers: [...PTR_NODES, ...PTR_SET, P(o.tmpl)],
    stage(st) {
      const [cx, cy] = st.center;
      // every plate but the translation one rests at its visible position and hides through the property under test
      st.doc.json.nodes[st.checkNode].translation = [cx, cy, o.path === "translation" ? REST_Z : PASS_Z];
      o.stage?.(st);
      if (o.ext) st.uses(o.ext);
      const pointer = `/nodes/${st.checkNode}/${o.path}`;
      st.sim.pointer = pointer;
      st.sim.value = o.pass(st.center);
      return { pointer, rest: o.rest(st.center), pass: o.pass(st.center) };
    },
    emit(c, S) {
      c.duration = 0;
      const w = writeFlow(c, { pointer: S.pointer, sig: o.sig, rest: S.rest, pass: S.pass });
      c.finish(w.pass, w.rows, null);
    }
  });

  cells.push(plate({
    id: "/nodes/{}/translation", label: ["node translation", "get, set, visible"], tmpl: "/nodes/{}/translation", path: "translation", sig: "float3",
    rest: (c) => [c[0], c[1], REST_Z], pass: (c) => [c[0], c[1], PASS_Z], spec: `l.4022 pointer/get, l.4096 pointer/set; ${OM} l.193 (translation, float3, mutable)`,
  }));
  void restTranslation;
  cells.push(plate({
    id: "/nodes/{}/scale", label: ["node scale", "get, set, visible"], tmpl: "/nodes/{}/scale", path: "scale", sig: "float3",
    rest: () => [0.0009765625, 0.0009765625, 1], pass: () => [1, 1, 1], spec: `l.4022, l.4096; ${OM} l.192 (scale, float3, mutable)`,
    stage: (st) => { st.doc.json.nodes[st.checkNode].scale = [0.0009765625, 0.0009765625, 1]; }
  }));
  cells.push(plate({
    id: "/nodes/{}/rotation", label: ["node rotation", "get, set, visible"], tmpl: "/nodes/{}/rotation", path: "rotation", sig: "float4",
    rest: () => [0, Math.SQRT1_2, 0, Math.SQRT1_2], pass: () => [0, 0, 0, 1], spec: `l.4022, l.4096; ${OM} l.191 (rotation, float4 XYZW, mutable); the plate rests edge-on (90 degrees about Y)`,
    stage: (st) => { st.doc.json.nodes[st.checkNode].rotation = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; }
  }));
  cells.push(plate({
    id: "/nodes/{}/extensions/KHR_node_visibility/visible", label: ["node_visibility", "visible"], tmpl: "/nodes/{}/extensions/KHR_node_visibility/visible", path: "extensions/KHR_node_visibility/visible", sig: "bool",
    rest: () => false, pass: () => true, ext: "KHR_node_visibility", spec: `l.4022, l.4096; ${OM} l.513 (KHR_node_visibility visible, bool, mutable)`,
    stage: (st) => { st.doc.json.nodes[st.checkNode].extensions = { KHR_node_visibility: { visible: false } }; }
  }));

  // selectability / hoverability: no visible effect of their own (the effect is the event delivery: see interactivity.input.*)
  for (const [ext, prop, id, oml] of [["KHR_node_selectability", "selectable", "selectable", 505], ["KHR_node_hoverability", "hoverable", "hoverable", 497]] as const) {
    cells.push({
      id: `/nodes/{}/extensions/${ext}/${prop}`, label: [id, "get, set, read back"], spec: `l.4022, l.4096; ${OM} l.${oml} (${ext} ${prop}, bool, mutable)`,
      covers: [...PTR_NODES, ...PTR_SET, P(`/nodes/{}/extensions/${ext}/${prop}`)],
      stage(st) {
        st.uses(ext);
        return { n: carrier(st, { extensions: { [ext]: { [prop]: false } } }) };
      },
      emit(c, S) {
        const rt = roundTrip(c, { pointer: `/nodes/${S.n}/extensions/${ext}/${prop}`, sig: "bool", rest: false, val: true });
        c.finish(rt.pass, rt.rows);
      }
    });
  }

  // matrix / globalMatrix: read-only
  cells.push({
    id: "/nodes/{}/matrix", label: ["node matrix", "ro, local TRS"], spec: `${OM} l.243 (matrix, float4x4, read-only): the local matrix of translation, rotation (180 degrees about Z), scale`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/matrix")],
    stage: (st) => ({ n: carrier(st, { translation: [0.25, 0.5, -0.25], rotation: [0, 0, 1, 0], scale: [2, 3, 4] }) }),
    emit(c, S) {
      const g = c.g;
      const ptr = `/nodes/${S.n}/matrix`;
      const r = pget(g, ptr, "float4x4");
      const want = [-2, 0, 0, 0, 0, -3, 0, 0, 0, 0, 4, 0, 0.25, 0.5, -0.25, 1];
      const rows = roFlow(c, { pointer: ptr, sig: "float4x4", value: g.konst("float4x4", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), pre: [r.ok, close(g, "float4x4", r.v, want)], want });
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "/nodes/{}/globalMatrix", label: ["node globalMatrix", "ro, parent * local"], spec: `${OM} l.242 (globalMatrix, float4x4, read-only): world matrix of a child of a scaled, translated parent`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/globalMatrix")],
    stage(st) {
      const child = st.addNode({ name: `child.${st.index}`, translation: [0, 0.5, 0.25] }, false);
      const parent = st.addNode({ name: `parent.${st.index}`, translation: [1, 0, 0], scale: [2, 2, 2], children: [child] });
      return { n: child, parent };
    },
    emit(c, S) {
      const g = c.g;
      const ptr = `/nodes/${S.n}/globalMatrix`;
      const r = pget(g, ptr, "float4x4");
      const want = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 1, 0.5, 1];
      const rows = roFlow(c, { pointer: ptr, sig: "float4x4", value: g.konst("float4x4", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), pre: [r.ok, close(g, "float4x4", r.v, want)], want });
      c.finish(g.and(rows), rows);
    }
  });

  // hierarchy: parent / children
  const family = (st: Parameters<NonNullable<CellDef["stage"]>>[0]) => {
    const kids = [0, 1, 2].map((k) => st.addNode({ name: `kid${k}.${st.index}`, translation: [k * 0.25, 0, -0.25] }, false));
    const parent = st.addNode({ name: `family.${st.index}`, children: kids, translation: [0, 0, -0.25] });
    return { kids, parent };
  };
  cells.push({
    id: "/nodes/{}/children.length", label: ["children.length", "ro, 3 children"], spec: `${OM} l.240 (children.length, int, read-only)`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/children.length")], stage: family,
    emit(c, S) {
      const g = c.g;
      const ptr = `/nodes/${S.parent}/children.length`;
      const r = pget(g, ptr, "int");
      const rows = roFlow(c, { pointer: ptr, sig: "int", value: g.i(7), pre: [r.ok, close(g, "int", r.v, 3)], want: 3 });
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "/nodes/{}/children/[]", label: ["children/[i]", "ro ref, i = 1"], spec: `${OM} l.241 (children/[], ref, read-only)`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/children/[]")], stage: family,
    emit(c, S) {
      const g = c.g;
      const ptr = `/nodes/${S.parent}/children/[i]`;
      const r = pget(g, ptr, "ref", { i: g.i(1) });
      const want = pget(g, `/nodes/${S.kids[1]}`, "ref");
      const other = pget(g, `/nodes/${S.kids[2]}`, "ref");
      const rows = roFlow(c, { pointer: ptr, sig: "ref", value: g.nullRef(), params: { i: g.i(1) }, pre: [r.ok, want.ok, close(g, "ref", r.v, want.v), g.not(close(g, "ref", r.v, other.v))] });
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "/nodes/{}/parent", label: ["node parent", "ro ref"], spec: `${OM} l.245 (parent, ref, read-only); a root node has no parent: isValid false`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/parent")], stage: family,
    emit(c, S) {
      const g = c.g;
      const r = pget(g, `/nodes/${S.kids[2]}/parent`, "ref");
      const want = pget(g, `/nodes/${S.parent}`, "ref");
      const rows = roFlow(c, { pointer: `/nodes/${S.kids[2]}/parent`, sig: "ref", value: g.nullRef(), pre: [r.ok, want.ok, close(g, "ref", r.v, want.v)] });
      c.finish(g.and(rows), rows);
    }
  });
  cells.push({
    id: "/nodes/{}", label: ["nodes/{n}, nodes.length", "ref, count"], spec: `${OM} l.238 (nodes/{}, ref, read-only), l.237 (nodes.length, int, read-only)`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}"), P("/nodes.length")], stage: family,
    emit(c, S) {
      const g = c.g;
      const len = pget(g, "/nodes.length", "int");
      const first = pget(g, "/nodes/[i]", "ref", { i: g.i(0) });
      const last = pget(g, "/nodes/[i]", "ref", { i: g.val("math/sub", { a: len.v, b: g.i(1) }) });
            // the authored count is only known when every cell has added its nodes (patched after the build); the Sample Renderer harness injects one camera node, so the check is `>=` plus the index-validity boundary
      const expect = g.i(0);
      c.late((doc) => { (expect as { value: number[] }).value[0] = doc.json.nodes.length; });
      const pre = [len.ok, first.ok, last.ok, g.val("math/ge", { a: len.v, b: expect })];
      const rows = roFlow(c, { pointer: "/nodes.length", sig: "int", value: g.i(1), pre, want: len.v });
      const rows2 = mustErr(c, { pointer: "/nodes/0", sig: "ref", value: g.nullRef() });
      rows.push(...rows2);
      c.finish(g.and(rows), rows);
    }
  });

  // morph weights: the check plate carries two morph targets; target 0 lifts it in front of the backplate
  const morph = (st: Parameters<NonNullable<CellDef["stage"]>>[0]): { n: number } => {
    const node = st.doc.json.nodes[st.checkNode];
    node.translation = [st.center[0], st.center[1], REST_Z];
    const prim = st.doc.json.meshes[node.mesh as number].primitives[0];
    const dz = PASS_Z - REST_Z;
    const lift = st.doc.addPositions([0, 0, dz, 0, 0, dz, 0, 0, dz, 0, 0, dz], [0, 0, dz], [0, 0, dz]);
    const still = st.doc.addPositions(new Array(12).fill(0), [0, 0, 0], [0, 0, 0]);
    prim.targets = [{ POSITION: lift }, { POSITION: still }];
    node.weights = [0, 0.5];
    return { n: st.checkNode };
  };
  cells.push({
    id: "/nodes/{}/weights/[]", label: ["node weights/[i]", "morph target 0 lifts"], spec: `${OM} l.195 (weights/[], float, mutable); the plate's morph target 0 moves it in front of the backplate`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/weights/[]")], stage: (st) => { const r = morph(st); st.sim.pointer = `/nodes/${r.n}/weights/0`; st.sim.value = 1; return r; },
    emit(c, S) {
      const g = c.g;
      const other = pget(g, `/nodes/${S.n}/weights/[i]`, "float", { i: g.i(1) });
      const bad = pget(g, `/nodes/${S.n}/weights/[i]`, "float", { i: g.i(2) });
      const w = writeFlow(c, { pointer: `/nodes/${S.n}/weights/[i]`, sig: "float", rest: 0, pass: 1, params: { i: g.i(0) }, pre: [other.ok, close(g, "float", other.v, 0.5)] });
      c.finish(w.pass, w.rows, null);
    }
  });
  cells.push({
    id: "/nodes/{}/weights.length", label: ["weights.length", "ro; weights float[]"], spec: `${OM} l.247 (weights.length, int, read-only), l.194 (weights is float[], unsupported by interactivity: get is invalid, set takes err; spec l.4081-4085 authoring note)`,
    covers: [...PTR_NODES, ...PTR_SET, P("/nodes/{}/weights.length"), P("/nodes/{}/weights")],
    stage: (st) => morph(st),
    emit(c, S) {
      const g = c.g;
      const len = pget(g, `/nodes/${S.n}/weights.length`, "int");
      const arr = pget(g, `/nodes/${S.n}/weights`, "float");
      const rows = roFlow(c, { pointer: `/nodes/${S.n}/weights.length`, sig: "int", value: g.i(5), pre: [len.ok, close(g, "int", len.v, 2), g.not(arr.ok)], want: 2 });
      const rows2 = mustErr(c, { pointer: `/nodes/${S.n}/weights`, sig: "float", value: g.f(1) });
      c.finish(g.and([...rows, ...rows2]), [...rows, ...rows2]);
    }
  });
  void N; void capture;
  return cells;
}
