/**
 * The interactivity oracle: a grid of subtests, each a red-X / green-check plate pair.
 *
 * Every subtest cell (`CellDef`) has a red X plate at the tile centre and a green check plate whose REST position lies BEHIND the
 * backplate (z = -0.05), hidden. The graph computes the subtest's pass boolean itself; only when it is true does it move the
 * check over the X with `pointer/set` on `/nodes/{i}/translation` (a core Object Model pointer every implementation supports).
 * So "graph not run", "graph rejected", "unsupported node" and "wrong result" all leave the red X visible. The same pass value is
 * recorded in a `TestResult_HasPassed_<id>` bool variable (the Khronos corpus judge protocol), plus one `TestResult_Row_<id>#<k>`
 * variable per checked value row for diagnostics.
 *
 * Flow of the graph: node 0 `event/onStart` -> node 1 `flow/sequence` (zero-padded two-digit output ids, so the order is the cell
 * order) -> one chain per cell: [cell flow ...] -> `variable/set` (rows) -> `flow/branch`(pass) --true--> `pointer/set` (move the
 * check) -> `variable/set` (HasPassed = true). Cells that need time (onTick, delays, ...) own their entry event node instead.
 */
import { LAYER_DZ, addLabelQuad, type CellBuilder } from "../../cell/cell";
import { GraphBuilder, extensionOf, type Src } from "./graph";
import { addXPlate, ATLAS_TL, CHECK_LAYER, CHECK_SIZE, CHECK_TL, SAMPLES_128, geomImage } from "../geom/common";
import type { RGBAImage } from "../../raster/image";

export const TILE_W = 1.25;
export const TILE_H = 1.55;
export const COLS = 6;
export const REST_Z = -0.05;
export const PASS_Z = CHECK_LAYER * LAYER_DZ;
export const MAX_CELLS = 24;

/** What a cell's emit function sees. */
export class SubCtx {
  /** First flow node of this cell's chain (wired to the start sequence unless the cell owns its entry). */
  entry = -1;
  tails: { node: number; socket: string }[] = [];
  /** The cell owns its entry (event/onTick, event/receive ...): it is not wired to the start sequence. */
  ownEntry = false;
  /** Seconds the graph needs to run before the cell can be judged (assets run for the max over their cells). */
  duration = 0;
  rows: Src[] = [];
  done = false;
  constructor(
    readonly g: GraphBuilder,
    readonly id: string,
    private readonly finishCell: (c: SubCtx, pass: Src, rows: Src[]) => void
  ) {}

  /** Append a flow node to the cell's chain (links every open tail to its `in`). Returns the node. */
  step(node: number, inSocket = "in", outSocket: string | null = "out"): number {
    if (this.entry < 0 && !this.ownEntry) this.entry = node;
    for (const t of this.tails) this.g.link(t.node, t.socket, node, inSocket);
    this.tails = outSocket ? [{ node, socket: outSocket }] : [];
    return node;
  }
  /** Start the chain from an event node the cell owns (its `out` is the open tail). */
  startAt(node: number, outSocket = "out"): number {
    this.ownEntry = true;
    this.entry = node;
    this.tails = [{ node, socket: outSocket }];
    return node;
  }
  /** Leave the chain open on several sockets at once (e.g. both branches of a flow/branch rejoin at the check). */
  setTails(tails: { node: number; socket: string }[]): void {
    this.tails = tails;
  }
  /** Declare the cell's result. `rows` are the individual checks (their AND must equal `pass`; recorded for diagnostics). */
  finish(pass: Src, rows: Src[] = [pass]): void {
    if (this.done) throw new Error(`cell ${this.id} finished twice`);
    this.done = true;
    this.finishCell(this, pass, rows);
  }
}

export interface CellDef {
  /** Unique within the asset: `math/add#int`. Names the HasPassed variable and the marker. */
  id: string;
  /** Up to three short lines on the tile label. */
  label: string[];
  /** Coverage ids this cell exercises (see coverage.ts naming). */
  covers: string[];
  /** Spec reference (section / line numbers) shown in the docs. */
  spec: string;
  /** Build the cell: pure value cells compute `pass` and call ctx.finish; flow cells add steps first. */
  emit(ctx: SubCtx): void;
  /** Cells that need time declare their duration through ctx.duration; nothing else is needed here. */
  weak?: string;
}

export interface TestJsonSub {
  name: string;
  resultVarName: string;
  resultVarId: number;
  resultVarType: "bool";
  expectedResultValue: boolean[];
  successResultVarId: number;
  successResultVarName: string;
}
export interface AssetInfo {
  cells: { id: string; label: string[]; marker: string; checkNode: number; passVar: number; rowVars: number[] }[];
  duration: number;
  usedOps: string[];
}

export interface GridLayout {
  size: [number, number];
  centers: [number, number][];
}

/** Plate size of the whole grid for `n` cells (the CellBuilder backplate). */
export function gridSize(n: number, cols = COLS): [number, number] {
  const rows = Math.ceil(n / cols);
  return [Math.min(n, cols) * TILE_W + 0.1, rows * TILE_H + 0.1];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** World XY of the centre of the red-X / green-check plates of tile `i` in a grid of `n` cells (cell origin at 0, 0). */
export function tileCenter(i: number, n: number, cols = COLS): [number, number] {
  const [W, H] = gridSize(n, cols);
  const col = i % cols;
  const row = Math.floor(i / cols);
  return [r4(-W / 2 + 0.05 + TILE_W * (col + 0.5)), r4(H / 2 - 0.05 - TILE_H * row - 0.05 - 0.5)];
}

/**
 * Build the cells and the graph into a CellBuilder created with `size = gridSize(cells.length)`.
 * Returns what the headless judge and the test-Json need.
 */
export function buildGrid(cell: CellBuilder, cells: CellDef[]): AssetInfo {
  if (cells.length > MAX_CELLS) throw new Error(`at most ${MAX_CELLS} cells per asset (start sequence ids are two digits)`);
  const g = new GraphBuilder();
  const doc = cell.scene.doc;
  const float3 = () => g.type("float3");
  // the Khronos Sample Renderer needs a `ref` entry in `types` as soon as a node outputs a reference (flow/setDelay lastDelay); unused types are valid
  g.type("ref");
  const onStart = g.node("event/onStart");
  const seq = g.node("flow/sequence");
  g.link(onStart, "out", seq);
  const info: AssetInfo = { cells: [], duration: 0.1, usedOps: [] };
  const startOutputs: { socket: string; node: number }[] = [];

  cells.forEach((def, i) => {
    const [cx, cy] = tileCenter(i, cells.length);
    // red X (always visible) and the green check (hidden behind the backplate until the graph moves it)
    addXPlate(cell);
    // addXPlate puts the plate at the cell centre: move it to the tile
    const xNode = doc.json.nodes.length - 1;
    doc.json.nodes[xNode].translation = [cx, cy, LAYER_DZ];
    doc.json.nodes[xNode].name = `x.${def.id}`;
    const checkNode = cell.addQuad({
      name: `check.${def.id}`,
      center: [cx, cy],
      size: [CHECK_SIZE, CHECK_SIZE],
      layer: CHECK_LAYER,
      material: { name: "check", image: { name: ATLAS_TL, image: atlasImage() }, sampler: { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 } },
      uv: CHECK_TL
    });
    doc.json.nodes[checkNode].translation = [cx, cy, REST_Z];
    const lbl = addLabelQuad(cell.scene, `label.${def.id}`, def.label, TILE_W - 0.1, 0.42, { scale: 2 });
    doc.json.nodes[lbl.node].translation = [cx, r4(cy - 0.5 - 0.04 - lbl.h / 2), 0.001];
    cell.addChild(lbl.node);
    const markerId = `c${String(i).padStart(2, "0")}`;
    cell.addMarker({
      id: markerId,
      oracle: "occlude",
      box: cell.boxOf([cx, cy], [CHECK_SIZE, CHECK_SIZE], CHECK_LAYER),
      expected: "green",
      samplePoints: SAMPLES_128,
      sim: { cell: def.id, pointer: `/nodes/${checkNode}/translation` }
    });

    const passPos: number[] = [cx, cy, PASS_Z];
    const passVar = g.variable("bool", false, `TestResult_HasPassed_${def.id}`);
    const rowVars: number[] = [];
    const ctx = new SubCtx(g, def.id, (c, pass, rows) => {
      const rowSock: Record<string, Src> = {};
      rows.forEach((r, k) => {
        const v = g.variable("bool", false, `TestResult_Row_${def.id}#${k}`);
        rowVars.push(v);
        rowSock[String(v)] = r;
      });
      let first = -1;
      if (rowVars.length) {
        first = g.node("variable/set", { config: { variables: rowVars }, values: rowSock });
        c.step(first);
      }
      const branch = g.node("flow/branch", { values: { condition: pass } });
      c.step(branch);
      const set = g.node("pointer/set", { config: { pointer: `/nodes/${checkNode}/translation`, type: float3() }, values: { value: g.lit("float3", passPos) } });
      g.link(branch, "true", set);
      const mark = g.node("variable/set", { config: { variables: [passVar] }, values: { [String(passVar)]: g.b(true) } });
      g.link(set, "out", mark);
    });
    def.emit(ctx);
    if (!ctx.done) throw new Error(`cell ${def.id} did not finish`);
    if (!ctx.ownEntry) startOutputs.push({ socket: String(startOutputs.length).padStart(2, "0"), node: ctx.entry });
    info.duration = Math.max(info.duration, ctx.duration);
    info.cells.push({ id: def.id, label: def.label, marker: markerId, checkNode, passVar, rowVars });
  });
  for (const s of startOutputs) g.link(seq, s.socket, s.node);
  doc.json.extensions = { ...(doc.json.extensions ?? {}), KHR_interactivity: extensionOf(g) };
  info.usedOps = g.decls.map((d) => d.op).sort();
  info.duration = Math.round((info.duration + 0.25) * 1000) / 1000;
  return info;
}

function atlasImage(): RGBAImage {
  return geomImage(ATLAS_TL)!;
}
