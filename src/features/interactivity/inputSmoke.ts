/**
 * `interactivity.input.smoke`: a self-test of the render harness's scripted pointer input (RenderRequest.input, harness/steps.ts), not a conformance
 * suite for selection. The module's `interactivity.input` clicks / moves over the red X plates; a cell turns green only when the selection or hover
 * event reached its `event/onSelect` / `event/onHoverIn` / `event/onHoverOut` node (KHR_node_selectability / KHR_node_hoverability READMEs,
 * "Interaction with KHR_interactivity"). The target of a cell is its own red X plate (a quad node with both extensions, explicitly selectable and
 * hoverable); the green check plate is made unselectable and unhoverable so that, once it covers the X, it does not take the pointer.
 *
 * Pointer script (viewport pixels = the render's pixels, projected from the manifest bounds): hover tile 1 at 0.10 s, hover tile 2 at 0.20 s and leave
 * it for the backplate gap above the plate at 0.30 s, click tile 0 at 0.40 s (the click is a move + down + up, so the select cells also see a hover-out).
 */
import { registerFeature } from "../registry";
import type { FeatureModule, InputEvent } from "../types";
import { fitCamera, imageSize, projectPoint } from "../../oracle/frontview";
import { LAYER_DZ } from "../../cell/cell";
import { X_LAYER } from "../geom/common";
import { buildGrid, gridSize, tileCenter, type CellDef, type SubCtx } from "./asset";
import { matches, floatMatches } from "./check";
import { testJson } from "./module";
import type { Doc } from "../../builder/doc";
import type { Box } from "../../oracle/types";

export const PIXEL_WIDTH = 800;
const CELLS = ["select", "hoverIn", "hoverOut", "select.controllerIndex", "select.point"] as const;
type Id = (typeof CELLS)[number];
const n = CELLS.length;
const xz = X_LAYER * LAYER_DZ;

/** The red X node of a cell (buildGrid has just created it when the cell's `emit` runs). */
function xNodeOf(doc: Doc, id: string): number {
  const i = (doc.json.nodes as { name?: string }[]).findIndex((x) => x.name === `x.${id}`);
  if (i < 0) throw new Error(`no node x.${id}`);
  return i;
}

function defs(doc: Doc): CellDef[] {
  const label = (id: Id): string[] => ["input", id];
  const mk = (id: Id, op: string, spec: string, body: (c: SubCtx, ev: number, x: number) => void): CellDef => ({
    id, label: label(id), covers: ["KHR_node_selectability/selectable", "KHR_node_hoverability/hoverable"], spec,
    emit(c) {
      const x = xNodeOf(doc, id);
      const node = doc.json.nodes[x] as { extensions?: Record<string, unknown> };
      node.extensions = { KHR_node_selectability: { selectable: true }, KHR_node_hoverability: { hoverable: true } };
      const check = (doc.json.nodes as { name?: string; extensions?: Record<string, unknown> }[]).find((m) => m.name === `check.${id}`)!;
      check.extensions = { KHR_node_selectability: { selectable: false }, KHR_node_hoverability: { hoverable: false } };
      const ev = c.g.node(op, { config: { nodeIndex: x } });
      c.startAt(ev);
      body(c, ev, x);
    }
  });
  return [
    mk("select", "event/onSelect", "KHR_node_selectability README (event/onSelect)", (c) => c.finish(c.g.b(true))),
    mk("hoverIn", "event/onHoverIn", "KHR_node_hoverability README (event/onHoverIn)", (c) => c.finish(c.g.b(true))),
    mk("hoverOut", "event/onHoverOut", "KHR_node_hoverability README (event/onHoverOut)", (c) => c.finish(c.g.b(true))),
    // controllerIndex MUST be 0 in a single-controller system (selectability README, "Interaction with KHR_interactivity")
    mk("select.controllerIndex", "event/onSelect", "KHR_node_selectability README (controllerIndex)", (c, ev) => c.finish(matches(c.g, "int", c.g.out(ev, "controllerIndex"), 0))),
    // selectionPoint: the intersection of the selection ray with the plate in global space (the click is at the tile centre; the X plate is at z = X_LAYER * LAYER_DZ)
    mk("select.point", "event/onSelect", "KHR_node_selectability README (selectionPoint)", (c, ev) => {
      const [cx, cy] = tileCenter(CELLS.indexOf("select.point"), n);
      const p = c.g.node("math/extract3", { values: { a: c.g.out(ev, "selectionPoint") } });
      c.finish(c.g.and([floatMatches(c.g, c.g.out(p, "0"), cx, { rel: 0, absFloor: 0.02 }), floatMatches(c.g, c.g.out(p, "1"), cy, { rel: 0, absFloor: 0.02 }), floatMatches(c.g, c.g.out(p, "2"), xz, { rel: 0, absFloor: 0.004 })]));
    })
  ];
}

/** The pointer script, in viewport pixels of the `PIXEL_WIDTH`-wide render of a cell whose world bounds are `bounds`. */
export function inputScript(bounds: Box): InputEvent[] {
  const cam = fitCamera(bounds);
  const size = imageSize(cam, PIXEL_WIDTH);
  const px = ([x, y]: [number, number]): { x: number; y: number } => {
    const [u, v] = projectPoint(cam, size, x, y);
    return { x: Math.round(u), y: Math.round(v) };
  };
  const at = (id: Id): [number, number] => tileCenter(CELLS.indexOf(id), n);
  const gap = (id: Id): [number, number] => [at(id)[0], at(id)[1] + 0.47]; // backplate between the plate (top at +0.40) and the tile edge
  return [
    { t: 0.1, kind: "move", ...px(at("hoverIn")) },
    { t: 0.2, kind: "move", ...px(at("hoverOut")) },
    { t: 0.3, kind: "move", ...px(gap("hoverOut")) },
    { t: 0.4, kind: "click", ...px(at("select")) },
    { t: 0.5, kind: "click", ...px(at("select.controllerIndex")) },
    { t: 0.6, kind: "click", ...px(at("select.point")) }
  ];
}

const m: FeatureModule = {
  id: "interactivity.input.smoke",
  group: "Interactivity_Input_Smoke",
  summary: "Harness self-test for scripted pointer input: a click on a selectable quad reaches event/onSelect (controllerIndex 0, selectionPoint on the plate), a pointer move onto a hoverable quad reaches event/onHoverIn, and off it event/onHoverOut.",
  axes: [{ name: "set", values: ["01"] }],
  oracle: "occlude",
  sheet: false,
  covers: ["KHR_node_selectability/selectable", "KHR_node_hoverability/hoverable"],
  coverNotes: { "KHR_node_selectability/selectable": "harness self-test fixture: selection of a default-selectable node, not a conformance test of the property", "KHR_node_hoverability/hoverable": "harness self-test fixture: hover of a default-hoverable node, not a conformance test of the property" },
  extensionsUsed: ["KHR_interactivity", "KHR_node_selectability", "KHR_node_hoverability"],
  cellSize: () => gridSize(n),
  pixelWidth: PIXEL_WIDTH,
  interactivity: (_p, view) => ({ duration: 0.9, tickHz: 60, ...(view ? { input: inputScript(view.bounds) } : {}) }),
  tags: () => ["event/onHoverIn", "event/onHoverOut", "event/onSelect"],
  extraFiles: (_p, name, doc) => ({ [`Positive/Interactivity_Input_Smoke/${name}/test-Json/${name}.json`]: testJson(doc, `${name}.glb`, name) }),
  build: (_p, cell) => {
    buildGrid(cell, defs(cell.scene.doc));
  }
};
registerFeature(m);
