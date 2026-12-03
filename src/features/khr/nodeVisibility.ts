/**
 * KHR_node_visibility (ext.nodeVisibility). Spec: gltf/extensions/2.0/Khronos/KHR_node_visibility/README.md
 *   l.24      `visible` (boolean) controls the node that carries it AND all its children recursively; `false` omits everything below from
 *             display, "even any nodes below that have a value of true"
 *   l.26      a hidden node renders none of its visual features (meshes, lights from KHR_lights_punctual, ...); cameras, selectability and
 *             hoverability are NOT affected (lights are covered by the lights module; no camera case here, a render cannot show it)
 *   l.30      default `true`
 *   l.32      a node is visible iff its own `visible` is true and all its parents are visible
 *   l.34-53   the spec example (hidden parent with a mesh and a child with a mesh)
 *
 * Design (occlude family, "red wins over green" on BOTH sides): the cell has a static red X plate at layer 1 (what shows if the green check
 * is wrongly hidden) and the green check plate at layer 2 in a node that must be visible. DECOY red X plates (0.8, layer 3, covering the
 * check completely) hang in nodes that must be HIDDEN. A viewer that ignores the extension, or honours it only partially, draws a decoy
 * (red X over the check: red frame sample points); a viewer that hides too much loses the check plate and shows the X underneath.
 *   case selfHidden           the decoy node has visible:false itself
 *   case parentHidden         the decoy has no flag; its (mesh-less) parent has visible:false
 *   case ownMeshAndChild      the hidden node has its own decoy mesh AND a child with a decoy (the spec example, l.34-53)
 *   case deepHidden           hidden grandparent, decoy four levels below, intermediate nodes carry no flag
 *   case childTrueUnderHidden hidden parent, the decoy child says visible:true explicitly: it stays hidden (l.24)
 *   case siblingStays         a default-visible group holds a hidden decoy and, as its sibling, the check plate (explicit visible:true)
 *   case trueChain            the check plate sits under a chain of explicit visible:true nodes; a hidden decoy elsewhere
 *   case falseTrueFalseTrue   visible:true > false > true: a true node below a false one is still hidden, the true ancestor is irrelevant
 * `honour(json, policy)` is the semantics of a viewer as a JSON rewrite: it deletes the mesh of every node that policy hides and strips the
 * extension. policy "spec" is the reading above; each mutant is another policy (and the harness renders exactly this rewrite in every viewer).
 * Mutants (declared effective only where the visible set differs from the spec's, computed from the tree): ignores-extension, own-node-only
 * (children of a hidden node stay visible), child-true-overrides (an explicit true wins over a hidden ancestor), inverts-visible, default-hidden
 * (a node without the extension is hidden), skips-empty-nodes (the flag on a node without mesh is ignored, so it does not propagate).
 */
import { LAYER_DZ, type CellBuilder } from "../../cell/cell";
import { addCheckMarker, addXPlate, ATLAS_TL, CHECK_SIZE, CHECK_TL, geomImage, NEAREST_CLAMP, X_SIZE, X_TL } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_node_visibility";

interface N { name: string; vis?: boolean; mesh?: "check" | "x"; kids?: N[] }
const CHECK: N = { name: "check", mesh: "check" };
const decoy = (name: string, vis?: boolean): N => ({ name, mesh: "x", ...(vis === undefined ? {} : { vis }) });

export const CASES: Record<string, N[]> = {
  selfHidden: [CHECK, decoy("decoy", false)],
  parentHidden: [CHECK, { name: "hidden", vis: false, kids: [decoy("decoy")] }],
  ownMeshAndChild: [CHECK, { name: "hidden", vis: false, mesh: "x", kids: [decoy("decoy")] }],
  deepHidden: [CHECK, { name: "hidden", vis: false, kids: [{ name: "n1", kids: [{ name: "n2", kids: [{ name: "n3", kids: [decoy("decoy")] }] }] }] }],
  childTrueUnderHidden: [CHECK, { name: "hidden", vis: false, kids: [decoy("decoy", true)] }],
  siblingStays: [{ name: "group", kids: [decoy("decoy", false), { name: "check", vis: true, mesh: "check" }] }],
  trueChain: [{ name: "a", vis: true, kids: [{ name: "b", vis: true, kids: [{ name: "check", vis: true, mesh: "check" }] }] }, decoy("decoy", false)],
  falseTrueFalseTrue: [CHECK, { name: "p", vis: true, kids: [{ name: "q", vis: false, kids: [decoy("decoy", true)] }] }]
};
const NAMES = Object.keys(CASES);

/* ---- visibility policies (the semantics of a viewer) ---- */
export type Policy = "spec" | "ignores-extension" | "own-node-only" | "child-true-overrides" | "inverts-visible" | "default-hidden" | "skips-empty-nodes";
/** own: the node's `visible` (undefined = no extension); parent: is the parent visible; hasMesh: does the node carry a mesh. */
function visibleBy(policy: Policy, own: boolean | undefined, parent: boolean, hasMesh: boolean): boolean {
  switch (policy) {
    case "spec": return (own ?? true) && parent;
    case "ignores-extension": return true;
    case "own-node-only": return own ?? true;
    case "child-true-overrides": return own ?? parent;
    case "inverts-visible": return (own === undefined ? true : !own) && parent;
    case "default-hidden": return (own ?? false) && parent;
    case "skips-empty-nodes": return ((hasMesh ? own : undefined) ?? true) && parent;
  }
}

/** The names of the nodes (of a case) a viewer with this policy draws a mesh for. */
export function drawn(c: N[], policy: Policy): string[] {
  const out: string[] = [];
  const walk = (n: N, parent: boolean): void => {
    const v = visibleBy(policy, n.vis, parent, n.mesh !== undefined);
    if (v && n.mesh) out.push(n.name);
    (n.kids ?? []).forEach((k) => walk(k, v));
  };
  c.forEach((n) => walk(n, true));
  return out.sort();
}
const effective = (policy: Policy, p: Params): boolean => drawn(CASES[p.case as string], policy).join() !== drawn(CASES[p.case as string], "spec").join();

/** Apply a viewer's visibility semantics to the asset JSON: hidden nodes lose their mesh, every KHR_node_visibility object is removed. */
export function honour(json: GltfJson, policy: Policy): void {
  const root = (json.nodes as GltfJson[]).findIndex((n) => n.name === "vis.root");
  const walk = (i: number, parent: boolean): void => {
    const n = json.nodes[i];
    const own: boolean | undefined = n.extensions?.[EXT]?.visible;
    const v = i === root ? true : visibleBy(policy, own, parent, n.mesh !== undefined);
    if (!v) delete n.mesh;
    if (n.extensions) { delete n.extensions[EXT]; if (!Object.keys(n.extensions).length) delete n.extensions; }
    (n.children ?? []).forEach((k: number) => walk(k, v));
  };
  walk(root, true);
}

/* ---- the asset ---- */
function plate(cell: CellBuilder, kind: "check" | "x"): number {
  const scene = cell.scene;
  const mat = scene.material({ name: kind === "x" ? "x" : ATLAS_TL, image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP });
  return scene.quadMesh(kind === "x" ? "x.decoy" : "check.plate", kind === "x" ? X_SIZE : CHECK_SIZE, kind === "x" ? X_SIZE : CHECK_SIZE, mat, kind === "x" ? X_TL : CHECK_TL);
}

function buildNode(cell: CellBuilder, n: N): number {
  const doc = cell.scene.doc;
  const def: Record<string, unknown> = { name: n.name };
  if (n.mesh) {
    def.mesh = plate(cell, n.mesh);
    def.translation = [0, 0, (n.mesh === "x" ? 3 : 2) * LAYER_DZ];
  }
  if (n.kids?.length) def.children = n.kids.map((k) => buildNode(cell, k));
  if (n.vis !== undefined) def.extensions = { [EXT]: { visible: n.vis } };
  return doc.push("nodes", def);
}

const SPEC: { id: Policy; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_node_visibility: every node is drawn, the decoy X plates cover the check", covers: ["KHR_node_visibility/visible", "KHR_node_visibility/behaviour.hidden-node-not-rendered"] },
  { id: "own-node-only", description: "visible:false hides only the node that carries it, not its children (the spec says: everything below)", covers: ["KHR_node_visibility/behaviour.inherited-by-descendants"] },
  { id: "child-true-overrides", description: "An explicit visible:true on a child shows it although an ancestor is hidden (the spec says: even nodes below with true stay hidden)", covers: ["KHR_node_visibility/behaviour.child-cannot-override-hidden-parent"] },
  { id: "inverts-visible", description: "The boolean is read inverted (true hides, false shows)", covers: ["KHR_node_visibility/visible", "KHR_node_visibility/behaviour.hidden-node-not-rendered"] },
  { id: "default-hidden", description: "A node without the extension is treated as hidden (the default is true)", covers: ["KHR_node_visibility/behaviour.default-visible"] },
  { id: "skips-empty-nodes", description: "The flag is only honoured on nodes that carry a mesh: a hidden pure transform node does not hide its subtree", covers: ["KHR_node_visibility/behaviour.inherited-by-descendants"] }
];
const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id, p) ? { ...p, viewer: s.id } : p),
  rewrite: (json) => honour(json, s.id)
}));

export const nodeVisibilityModule: FeatureModule = registerFeature({
  id: "ext.nodeVisibility",
  group: "KHR_node_visibility",
  summary: "KHR_node_visibility: hidden nodes (and everything below them, even nodes saying visible:true) must not draw their red X decoys over the green check; visible nodes must stay.",
  axes: [{ name: "case", values: NAMES }],
  oracle: "occlude",
  extensionsUsed: [EXT],
  covers: [
    "KHR_node_visibility/visible", "KHR_node_visibility/behaviour.inherited-by-descendants", "KHR_node_visibility/behaviour.child-cannot-override-hidden-parent",
    "KHR_node_visibility/behaviour.default-visible", "KHR_node_visibility/behaviour.hidden-node-not-rendered"
  ],
  coverWhere: {
    "KHR_node_visibility/behaviour.hidden-node-not-rendered": { case: ["selfHidden", "parentHidden", "ownMeshAndChild", "deepHidden", "siblingStays", "trueChain"] },
    "KHR_node_visibility/behaviour.inherited-by-descendants": { case: ["parentHidden", "ownMeshAndChild", "deepHidden", "childTrueUnderHidden", "falseTrueFalseTrue"] },
    "KHR_node_visibility/behaviour.child-cannot-override-hidden-parent": { case: ["childTrueUnderHidden", "falseTrueFalseTrue"] },
    "KHR_node_visibility/behaviour.default-visible": { case: ["selfHidden", "parentHidden", "ownMeshAndChild", "deepHidden", "childTrueUnderHidden", "falseTrueFalseTrue"] }
  },
  coverNotes: {
    "KHR_node_visibility/behaviour.default-visible": "node without the extension must draw (the check plate sits in a node that carries no extension); caught by default-hidden",
    "KHR_node_visibility/visible": "lights (KHR_lights_punctual) hidden by visible:false are covered by the lights module; cameras are not affected by visibility (spec l.26) and cannot be shown by a render"
  },
  mutants,
  build(p, cell) {
    const doc = cell.scene.doc;
    addXPlate(cell); // layer 1: shows when the green check is wrongly hidden
    const tree = CASES[p.case as string];
    const root = doc.push("nodes", { name: "vis.root", children: tree.map((n) => buildNode(cell, n)) });
    cell.addChild(root);
    addCheckMarker(cell);
  }
});
