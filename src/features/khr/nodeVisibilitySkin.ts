/**
 * KHR_node_visibility and skins (ext.nodeVisibilitySkin, gap-audit row G41): `visible` applies to the node that carries it and to its CHILDREN
 * (README l.24, l.26, l.32); a skinned mesh is drawn by its OWN node, which is not a child of its joints. So hiding a joint (or the skeleton root) hides what
 * is attached below it, and does NOT hide the skinned mesh that the joint merely drives. Derived from l.24 (a node's content and its subtree), the README
 * has no sentence about skins; the cells assert exactly that consequence and nothing about how a viewer treats joints internally.
 *
 *   hidden-joint          the only joint has visible:false; a decoy red X plate attached below it (a child of the joint) must NOT draw, the visible
 *                         skinned check plate that the joint drives must stay
 *   hidden-skeleton-root  the skeleton root above the joint has visible:false (joint and decoy below it): the same
 *   hidden-skinned-node   the joints are visible; a SECOND skinned node (a decoy red X plate sharing the skin) has visible:false and must not draw,
 *                         the visible skinned check plate with the same joints must stay
 * Mutants are JSON rewrites (the viewer's reading, `honourVisibility` removes the mesh of every hidden node): hidden-joint-hides-driven-skin,
 * visible-ignored, visible-ignored-on-skinned-nodes.
 */
import { LAYER_DZ, type CellBuilder } from "../../cell/cell";
import { clean, invert, mul, transformPoint, translation, type Mat4 } from "../../oracle/mat4";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_SIZE, CHECK_TL, corners, cornerUvs, mutant, X_SIZE, X_TL } from "../geom/common";
import { addSkin } from "../geom/skinCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";

export const EXT = "KHR_node_visibility";
const CASES = ["hidden-joint", "hidden-skeleton-root", "hidden-skinned-node"];
const caseOf = (p: Params) => String(p.case);
const qz = (deg: number): [number, number, number, number] => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
const SKEL = { t: [0.1, -0.05, 0] as [number, number, number] };
const J_BIND = { t: [0.2, 0.1, 0] as [number, number, number] };
const J_POSE = { t: [0.25, 0.14, 0] as [number, number, number], r: qz(20) };

/** Apply the spec's visibility to the asset JSON: hidden nodes (and everything below) lose their mesh, every extension object is removed. */
export function honourVisibility(json: GltfJson): void {
  const walk = (i: number, parent: boolean): void => {
    const n = json.nodes[i];
    const own: boolean | undefined = n.extensions?.[EXT]?.visible;
    const v = parent && (own ?? true);
    if (!v) delete n.mesh;
    if (n.extensions) { delete n.extensions[EXT]; if (!Object.keys(n.extensions).length) delete n.extensions; }
    (n.children ?? []).forEach((k: number) => walk(k, v));
  };
  for (const r of json.scenes[json.scene ?? 0].nodes) walk(r, true);
}

function skinnedPlate(cell: CellBuilder, name: string, N: Mat4, atlasWin: typeof CHECK_TL, atlasTile: string, size: number, z: number): number {
  const doc = cell.scene.doc;
  const target = corners(size, z, size).map((c) => [c[0] + cell.origin[0], c[1] + cell.origin[1], c[2]]);
  const local = target.map((c) => transformPoint(invert(N), c).map((x) => Math.fround(clean(x))));
  const b = bounds(local);
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(local.flat(), b.min, b.max),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(atlasWin).flat()),
    JOINTS_0: doc.addAccessor({ bufferView: doc.addView(u8(new Array(16).fill(0)), { target: 34962 }), componentType: CT.u8, count: 4, type: "VEC4" }),
    WEIGHTS_0: doc.addFloats(Array.from({ length: 4 }, () => [1, 0, 0, 0]).flat(), "VEC4")
  };
  return doc.push("meshes", { name, primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, atlasTile), mode: 4 }] });
}

function build(p: Params, cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const c = caseOf(p);
  addXPlate(cell);
  const kit = addSkin(cell, { skel: SKEL, joints: [J_POSE], bind: [J_BIND], skeletonSet: true });
  const N = kit.N[0];
  const vis = (node: number, v: boolean) => ((doc.json.nodes[node].extensions ??= {})[EXT] = { visible: v });
  const jointNode = kit.joints[0];
  if (c === "hidden-joint") vis(jointNode, false);
  if (c === "hidden-skeleton-root") vis(kit.skel, false);
  // the visible skinned check plate
  const check = skinnedPlate(cell, "check.plate", N, CHECK_TL, ATLAS_TL, CHECK_SIZE, 2 * LAYER_DZ);
  cell.addRoot(doc.push("nodes", { name: "check.skinned", mesh: check, skin: kit.skin }));
  if (c === "hidden-skinned-node") {
    const decoy = skinnedPlate(cell, "x.decoy", N, X_TL, ATLAS_TL, X_SIZE + 0.06, 3 * LAYER_DZ);
    const n = doc.push("nodes", { name: "x.skinned", mesh: decoy, skin: kit.skin });
    vis(n, false);
    cell.addRoot(n);
  } else {
    // a decoy attached BELOW the joint (a child): a matrix that cancels the joint's world transform places it over the check, in front of it
    const mesh = cell.scene.quadMesh("x.decoy", X_SIZE + 0.06, X_SIZE + 0.06, atlasMaterial(cell, ATLAS_TL), X_TL);
    const worldJ = kit.world[0];
    const m = mul(invert(worldJ), translation([cell.origin[0], cell.origin[1], 3 * LAYER_DZ]));
    const id = doc.push("nodes", { name: "x.attached", mesh, matrix: m.map(clean) });
    (doc.json.nodes[jointNode].children ??= []).push(id);
  }
  addCheckMarker(cell);
}

const is = (...cs: string[]) => (p: Params) => cs.includes(caseOf(p));
const IDS = ["KHR_node_visibility/visible", "KHR_node_visibility/behaviour.hidden-joint-keeps-driven-skin"];
const baked = (id: string, description: string, effective: (p: Params) => boolean, rewrite: (j: GltfJson) => void) =>
  ({ ...mutant({ id, description, effective, rewrite: (j, p) => { if (effective(p)) rewrite(j); honourVisibility(j); } }), covers: IDS });

export const nodeVisibilitySkin: FeatureModule = registerFeature({
  id: "ext.nodeVisibilitySkin",
  group: "KHR_node_visibility_Skin",
  summary: "KHR_node_visibility on skins: a hidden joint or skeleton root hides what is attached below it but not the skinned mesh it drives; a hidden skinned mesh node does not draw.",
  axes: [{ name: "case", values: CASES }],
  oracle: "occlude",
  extensionsUsed: [EXT],
  covers: ["KHR_node_visibility/visible", "KHR_node_visibility/behaviour.hidden-joint-keeps-driven-skin", "node.skin", "skin.joints"],
  coverWhere: {
    "KHR_node_visibility/behaviour.hidden-joint-keeps-driven-skin": { case: ["hidden-joint", "hidden-skeleton-root"] },
    "skin.joints": { case: ["hidden-joint", "hidden-skeleton-root", "hidden-skinned-node"] }
  },
  coverNotes: { "KHR_node_visibility/behaviour.hidden-joint-keeps-driven-skin": "derived from README l.24 (visible covers the node and its children); the README has no sentence about skins" },
  build,
  mutants: [
    baked("hidden-joint-hides-driven-skin", "Viewer hides the skinned mesh driven by a hidden joint (or hidden skeleton root)", is("hidden-joint", "hidden-skeleton-root"), (j) => delete j.nodes.find((n: GltfJson) => n.name === "check.skinned").mesh),
    baked("visible-ignored-on-joints", "Viewer ignores visible on joints and skeleton roots: the decoy attached below them draws", is("hidden-joint", "hidden-skeleton-root"), (j) => j.nodes.forEach((n: GltfJson) => n.name?.startsWith("skin.") && delete n.extensions)),
    baked("visible-ignored-on-skinned-nodes", "Viewer ignores visible on skinned mesh nodes: the decoy skinned plate draws", is("hidden-skinned-node"), (j) => j.nodes.forEach((n: GltfJson) => n.skin !== undefined && delete n.extensions))
  ]
});
