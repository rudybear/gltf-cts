/**
 * Node probes (furnace staging): translation, rotation, scale, KHR_node_visibility `visible` and the morph target weights of a node. Every probe is a GREEN emissive plate
 * in front of a RED backdrop; the property under test either puts the plate in front of the backdrop (V) or takes it out of the view (W):
 *
 *   transform / visibility   anchor (a fixed node at the plate's lower left corner) -> mover (the node the pointer addresses) -> plate (its centre at (size/2, size/2) of the anchor).
 *       translation  W (0, 0, -0.5) puts the plate behind the cell's backplate (hidden), V (0, 0, 0)
 *       rotation     W 90 degrees about Y: the plate turns edge-on about its left edge (a line outside every sample point), V identity
 *       scale        W (2^-10, 2^-10, 1): the plate shrinks to a point at its lower left corner, V (1, 1, 1)
 *       visible      W false hides the subtree (the plate), V true
 *   weights      the plate node itself rests 0.0625 behind the backplate; its morph target 0 moves every vertex 0.0925 towards the viewer (in front of the backdrop), target 1 is a
 *       zero target that keeps the weights array two long. weights[0] 0 -> 1, or the whole array [0, 0.5] -> [1, 0.5].
 * The weights array pointer (`/nodes/{}/weights`, float[]) cannot be read or written by KHR_interactivity (Specification.adoc l.4081-4085): the probe is for the writers that can
 * (KHR_animation_pointer).
 */
import { materialQuadNode, type MatSpec } from "../cell/materialQuad";
import { LAYER_DZ } from "../cell/cell";
import { addBackdrop } from "../features/khr/common";
import { note } from "./kit";
import type { Placement, Probe, ProbeStage, V } from "./types";

const NODE_SIZE = 0.6;
const PLATE_LAYER = 3;
const PASS_Z = PLATE_LAYER * LAYER_DZ;
const REST_Z = -0.0625;
const GREEN_PLATE = (name: string): MatSpec => ({ name, baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.8, 0.1] });

type Json = Record<string, unknown>;
const decoy = (st: ProbeStage, size: number): void => addBackdrop(st.cell, `decoy.${st.index}`, st.center, [size * 0.9, size * 0.9], [1, 0, 0]);

/** anchor -> mover (carries the property, authored with `w`) -> plate. Returns the mover. */
function moverPlate(st: ProbeStage, size: number, setW: (mover: Json) => void): number {
  const [cx, cy] = st.center;
  decoy(st, size);
  const plate = materialQuadNode(st.scene, { name: `probe.${st.index}`, center: [0, 0], size: [size, size], layer: 0, material: GREEN_PLATE(`probe.${st.index}`) });
  st.doc.json.nodes[plate].translation = [size / 2, size / 2, 0];
  const mover: Json = { name: `mover.${st.index}`, children: [plate] };
  setW(mover);
  const m = st.addNode(mover, false);
  st.addNode({ name: `anchor.${st.index}`, translation: [cx - size / 2, cy - size / 2, PASS_Z], children: [m] });
  return m;
}

/** A morph-weight probe: the plate node itself with two morph targets (see the header). */
function morphPlate(st: ProbeStage, size: number, weights: number[]): number {
  const [cx, cy] = st.center;
  decoy(st, size);
  const node = materialQuadNode(st.scene, { name: `probe.${st.index}`, center: [cx, cy], size: [size, size], layer: 0, material: GREEN_PLATE(`probe.${st.index}`) });
  const n = st.doc.json.nodes[node];
  n.translation = [cx, cy, REST_Z];
  const dz = PASS_Z - REST_Z;
  const lift = st.doc.addPositions([0, 0, dz, 0, 0, dz, 0, 0, dz, 0, 0, dz], [0, 0, dz], [0, 0, dz]);
  const still = st.doc.addPositions(new Array(12).fill(0), [0, 0, 0], [0, 0, 0]);
  st.doc.json.meshes[n.mesh as number].primitives[0].targets = [{ POSITION: lift }, { POSITION: still }];
  n.weights = weights;
  st.cell.addChild(node);
  return node;
}

export const nodeGates = (): Probe[] => {
  const t = (p: string) => `/nodes/{}/${p}`;
  const tr = (prop: string, label: string[], what: string, W: V, V_: V, sig: Probe["sig"], setW: (m: Json, w: V) => void): Probe => ({
    id: t(prop), tmpl: t(prop), label, spec: note(t(prop), what), lighting: "furnace",
    path: prop.split("/"), sig, V: V_, W, uses: [], size: NODE_SIZE,
    place(st, w): Placement {
      const m = moverPlate(st, NODE_SIZE, (mover) => setW(mover, w));
      return { pointer: `/nodes/${m}/${prop}` };
    }
  });
  const weights = (prop: string, label: string[], what: string, W: V, V_: V, sig: Probe["sig"]): Probe => ({
    id: t(prop), tmpl: t(prop), label, spec: note(t(prop), what), lighting: "furnace",
    path: prop.split("/"), sig, V: V_, W, uses: [], size: NODE_SIZE,
    place(st, w): Placement {
      const node = morphPlate(st, NODE_SIZE, Array.isArray(w) ? w : [w as number, 0.5]);
      return { pointer: `/nodes/${node}/${prop.replace("[]", "0")}` };
    }
  });
  return [
    tr("translation", ["node translation", "behind -> in place"], "A green plate under a node: translation (0, 0, -0.5) puts it behind the cell's backplate (the red backdrop shows), (0, 0, 0) in front of the backdrop (green).", [0, 0, -0.5], [0, 0, 0], "float3", (m, w) => { m.translation = w; }),
    tr("rotation", ["node rotation", "edge-on -> flat"], "A green plate under a node pivoting about the plate's left edge: 90 degrees about Y turns it edge-on (the red backdrop shows), the identity rotation shows it (green).", [0, Math.SQRT1_2, 0, Math.SQRT1_2], [0, 0, 0, 1], "float4", (m, w) => { m.rotation = w; }),
    tr("scale", ["node scale", "2^-10 -> 1"], "A green plate under a node scaled about the plate's lower left corner: scale (2^-10, 2^-10, 1) shrinks it to a point (the red backdrop shows), (1, 1, 1) shows it (green).", [0.0009765625, 0.0009765625, 1], [1, 1, 1], "float3", (m, w) => { m.scale = w; }),
    {
      ...tr("extensions/KHR_node_visibility/visible", ["node_visibility", "false -> true"], "A green plate under a node: visible false hides the subtree (the red backdrop shows), true shows it (KHR_node_visibility README: the node and its descendants).", false, true, "bool", (m, w) => { m.extensions = { KHR_node_visibility: { visible: w } }; }),
      uses: ["KHR_node_visibility"]
    },
    weights("weights/[]", ["node weights/[0]", "0 -> 1 (morph)"], "The plate rests behind the backplate; morph target 0 moves it in front of the backdrop: weights[0] 0 keeps it hidden (red backdrop), 1 shows it (green).", 0, 1, "float"),
    weights("weights", ["node weights", "[0, .5] -> [1, .5]"], "The same plate, the whole weights array written at once: [0, 0.5] keeps it hidden, [1, 0.5] shows it. Not writable through KHR_interactivity (float[]).", [0, 0.5], [1, 0.5], "float[]")
  ];
};
