/**
 * Reference picking for KHR_node_selectability / KHR_node_hoverability (browser-safe). The extensions only define a per-node flag (default true; false on a
 * node covers its whole subtree, even children saying true: selectability README l.46-52, hoverability l.188-194) and that a ray terminates at the first
 * flagged-true object (l.42 / l.184). The reaction is host-defined, so this is HARNESS-PROVIDED reference behaviour: the nearest triangle under (x, y) of the
 * CPU scene evaluator among the nodes whose flag is not switched off by themselves or an ancestor.
 */
import { evaluate, visibleAt } from "./sceneEval";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Names of the nodes switched off (effective flag false) for `ext`/`prop` in the default scene. */
export function switchedOff(json: any, ext: string, prop: string): Set<string> {
  const off = new Set<string>();
  const visit = (i: number, inherited: boolean) => {
    const n = json.nodes[i];
    const flagOff = inherited || n.extensions?.[ext]?.[prop] === false;
    if (flagOff) off.add(n.name ?? `node ${i}`);
    for (const c of n.children ?? []) visit(c, flagOff);
  };
  for (const r of json.scenes[json.scene ?? 0].nodes ?? []) visit(r, false);
  return off;
}

/** Node name of the first object under (x, y) (world XY, camera looking down -Z) whose flag is on, or null. */
export function expectedPick(json: any, x: number, y: number, ext: string, prop: string): string | null {
  const off = switchedOff(json, ext, prop);
  const { tris } = evaluate(json);
  const hit = visibleAt(tris.filter((t) => !off.has(t.node)), x, y);
  return hit ? hit.tri.node : null;
}
