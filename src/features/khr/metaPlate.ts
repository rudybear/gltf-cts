/**
 * Shared staging for extensions that must NOT change how a model renders (KHR_node_selectability, KHR_node_hoverability, KHR_xmp_json_ld).
 * The cell is the usual z-stack of the geometric family: a red X plate, hidden by a green check plate ("check.plate" mesh on node "check.plate").
 * The extension payload goes on the host objects; a correct viewer ignores what it cannot or need not act on, so the check stays visible and the
 * X stays hidden. A viewer that refuses the asset (nothing drawn), or that reads the payload as a visibility switch, shows no check / the X.
 */
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, normalsZ } from "../geom/common";
import type { CellBuilder } from "../../cell/cell";
import type { GltfJson } from "../types";

/** The X plate plus the check plate (and its marker). Returns the node index of the check plate. */
export function buildCheckPlate(cell: CellBuilder): number {
  const doc = cell.scene.doc;
  addXPlate(cell);
  const pts = corners();
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pts.flat(), ...(Object.values(bounds(pts)) as [number[], number[]])),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_BL).flat()),
    NORMAL: normalsZ(doc, 4)
  };
  const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
  const node = cell.scene.node({ name: "check.plate", mesh });
  cell.addChild(node);
  addCheckMarker(cell);
  return node;
}

export const nodeIndex = (j: GltfJson, name: string): number => j.nodes.findIndex((n: any) => n.name === name); // eslint-disable-line @typescript-eslint/no-explicit-any

/** Replace node `child` in its parent's children by a new empty node `name` that has `child` as its only child; returns the new node index. */
export function wrapNode(j: GltfJson, child: number, name: string): number {
  const parent = j.nodes.findIndex((n: any) => (n.children ?? []).includes(child)); // eslint-disable-line @typescript-eslint/no-explicit-any
  const idx = j.nodes.push({ name, children: [child] }) - 1;
  if (parent >= 0) j.nodes[parent].children = j.nodes[parent].children.map((c: number) => (c === child ? idx : c));
  else for (const s of j.scenes ?? []) s.nodes = (s.nodes ?? []).map((c: number) => (c === child ? idx : c));
  return idx;
}

/** Remove the mesh of node `i` (a viewer that hides it) and, with `subtree`, of every descendant. */
export function hideNode(j: GltfJson, i: number, subtree: boolean): void {
  delete j.nodes[i].mesh;
  if (subtree) for (const c of j.nodes[i].children ?? []) hideNode(j, c, true);
}
