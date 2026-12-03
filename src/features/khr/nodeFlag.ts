/**
 * Common implementation of KHR_node_selectability (ext.nodeSelectability) and KHR_node_hoverability (ext.nodeHoverability): both extensions
 * define ONE boolean on a node (default true) and no visual effect whatsoever, so they are tested with the same design. See the two modules for
 * the spec citations.
 *
 * Observable behaviour is limited to "the extension is accepted and does not change the picture", plus the hierarchy rule that is only
 * visible through a mutant (a viewer that maps the flag to visibility): the check plate sits at `self` (extension object on the node that carries the
 * mesh) and/or below `ancestor` (an empty wrapper node, optionally two levels up) with every combination of absent object / `{}` / true / false.
 * `with` adds the sibling extension (the other flag, false) on the same nodes, because the specs require one object-testing condition for both.
 */
import { registerFeature } from "../registry";
import { mutant } from "../geom/common";
import { buildCheckPlate, hideNode, nodeIndex, wrapNode } from "./metaPlate";
import type { FeatureModule, GltfJson, Params } from "../types";

export interface FlagSpec {
  id: string;
  group: string;
  ext: string; // KHR_node_selectability
  prop: string; // selectable
  other: { ext: string; prop: string };
  noun: string; // selection / hover
  specLines: string;
}

const payload = (kind: string, prop: string): Record<string, unknown> | undefined => (kind === "none" ? undefined : kind === "absent" ? {} : { [prop]: kind === "true" });

export function flagModule(s: FlagSpec): FeatureModule {
  const covers = [`${s.ext}/${s.prop}`, `${s.ext}/behaviour.no-visual-effect`, `${s.ext}/behaviour.hierarchy-inheritance`, `${s.ext}/behaviour.default-true`];
  /** Nodes whose own extension value (after the default rule) makes them unselectable/unhoverable, and whether an ancestor does. */
  const flagged = (j: GltfJson, i: number, want: (v: any) => boolean) => want(j.nodes[i].extensions?.[s.ext]); // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Rewrite of a viewer that maps the flag to visibility: `hides(node ext)` nodes lose their mesh (`subtree`: and all descendants). */
  const rewriter = (want: (v: any) => boolean, subtree: boolean) => (j: GltfJson) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let i = 0; i < j.nodes.length; i++) if (flagged(j, i, want)) hideNode(j, i, subtree);
  };
  const isFalse = (v: any) => v !== undefined && v[s.prop] === false; // eslint-disable-line @typescript-eslint/no-explicit-any
  const isAbsent = (v: any) => v !== undefined && !(s.prop in v); // eslint-disable-line @typescript-eslint/no-explicit-any
  const anyOn = (p: Params, kind: string) => p.self === kind || p.ancestor === kind;
  return registerFeature({
    id: s.id,
    group: s.group,
    summary: `${s.ext}: a node's \`${s.prop}\` flag (true / false / absent, on the node and on ancestors) only concerns ${s.noun} and must not change the picture: the plate shows the check, never the red X. Weak by nature (oracle: loads and is ignored); the picking behaviour itself is exercised by the harness pointer proof of concept.`,
    axes: [
      { name: "self", values: ["none", "absent", "true", "false"], describe: (v) => (v === "none" ? "no extension on the mesh node" : v === "absent" ? "extension object without the property (default true)" : `${s.prop}: ${v}`) },
      { name: "ancestor", values: ["none", "absent", "true", "false"], describe: (v) => (v === "none" ? "no extension above" : v === "absent" ? "ancestor extension object without the property" : `ancestor ${s.prop}: ${v}`) },
      { name: "depth", values: [1, 2], describe: (v) => (v === 1 ? "ancestor is the parent" : "ancestor is the grandparent (empty node between)") },
      { name: "with", values: ["none", "other-false"], describe: (v) => (v === "none" ? "only this extension" : `${s.other.ext} (${s.other.prop}: false) on the same nodes`) }
    ],
    valid(p) {
      if (p.self === "none" && p.ancestor === "none") return "no extension object at all";
      if (p.ancestor === "none" && p.depth !== 1) return "depth only matters with an ancestor";
      return true;
    },
    oracle: "occlude",
    sheet: false,
    covers,
    coverWhere: {
      [`${s.ext}/${s.prop}`]: [{ self: ["true", "false"] }, { ancestor: ["true", "false"] }],
      [`${s.ext}/behaviour.hierarchy-inheritance`]: { ancestor: ["false"] },
      [`${s.ext}/behaviour.default-true`]: [{ self: ["absent"] }, { ancestor: ["absent"] }],
      [`${s.ext}/behaviour.no-visual-effect`]: "implicit"
    },
    coverNotes: {
      [`${s.ext}/${s.prop}`]: `only "the property is accepted and has no rendering effect" is testable here (the ${s.noun} action itself is host-defined, spec "${s.specLines}"); a viewer that maps it to visibility is caught by the hides-* mutants`,
      [`${s.ext}/behaviour.hierarchy-inheritance`]: `the inherited false is only visible through the mutant that hides the whole subtree; a viewer that fails to inherit shows the same picture (not observable without a ${s.noun} action)`,
      [`${s.ext}/behaviour.default-true`]: "an extension object without the property must read as true: observable only through the mutant that reads it as false and hides the node",
      [`${s.ext}/behaviour.no-visual-effect`]: "every asset contains it; mutants: drops-asset and the hides-* family"
    },
    extensionsUsed: [s.ext],
    build(_p, cell) {
      buildCheckPlate(cell);
    },
    finalize(p, doc) {
      const j = doc.json;
      const used = new Set<string>([s.ext]);
      const put = (i: number, kind: string) => {
        const v = payload(kind, s.prop);
        if (!v) return;
        j.nodes[i].extensions = { [s.ext]: v };
        if (p.with === "other-false") { j.nodes[i].extensions[s.other.ext] = { [s.other.prop]: false }; used.add(s.other.ext); }
      };
      const check = nodeIndex(j, "check.plate");
      put(check, p.self as string);
      if (p.ancestor !== "none") {
        let top = wrapNode(j, check, "group");
        if (p.depth === 2) top = wrapNode(j, top, "group.outer");
        put(top, p.ancestor as string);
      }
      j.extensionsUsed = [...new Set([...(j.extensionsUsed ?? []), ...used])];
    },
    mutants: [
      mutant({
        id: "hides-unflagged-node",
        description: `Viewer treats \`${s.prop}: false\` as invisibility: the node's own mesh is not drawn (the extension only concerns ${s.noun})`,
        effective: (p) => p.self === "false",
        rewrite: rewriter(isFalse, false)
      }),
      mutant({
        id: "hides-flagged-subtree",
        description: `Viewer maps \`${s.prop}: false\` on a node to invisibility of the node and of its whole subtree (the inheritance rule applied to rendering)`,
        effective: (p) => anyOn(p, "false"),
        rewrite: rewriter(isFalse, true)
      }),
      mutant({
        id: "absent-reads-false",
        description: `Viewer reads a missing \`${s.prop}\` as false (wrong default) and hides such nodes with their subtree`,
        effective: (p) => anyOn(p, "absent"),
        rewrite: rewriter(isAbsent, true)
      }),
      mutant({
        id: "rejects-asset",
        description: `Viewer refuses (or drops the scene of) an asset whose extensionsUsed lists ${s.ext}: nothing is drawn`,
        effective: () => true,
        rewrite: (j) => { j.scenes[j.scene ?? 0].nodes = []; }
      })
    ]
  });
}
