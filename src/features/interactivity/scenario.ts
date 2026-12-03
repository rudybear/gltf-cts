/**
 * Scenario assets: the behaviour graph is COMPILED from readable TypeScript (interactivity/tests/*.ts, the owner's gltf-interactivity
 * toolchain, see scripts/compile-interactivity.ts) and committed as JSON under ./graphs; this module only reads that JSON.
 *
 * The scene is built around the graph's placeholders. In the TypeScript sources cell k uses:
 *   /nodes/<1000+k>/...  /materials/<1000+k>/...   the green check plate of the cell (its VISIBLE effect target)
 *   /nodes/<2000+k>/...  /materials/<2000+k>/...   an invisible "carrier" node / material holding the cell's input values
 * and a variable named `TestResult_HasPassed_<cell id>`. The graph computes from real glTF properties (pointer/get of the carriers),
 * checks the result itself, and only on success writes the effect: a node translation, a material baseColorFactor (alphaMode MASK plate
 * that is invisible until alpha becomes 1), KHR_node_visibility/visible, or a KHR_texture_transform offset. Anything else leaves the red X.
 */
import { LAYER_DZ, addLabelQuad, type CellBuilder } from "../../cell/cell";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { ATLAS_TL, CHECK_LAYER, CHECK_SIZE, CHECK_TL, NEAREST_CLAMP, SAMPLES_128, X_LAYER, X_SIZE, X_TL, geomImage } from "../geom/common";
import { MAX_CELLS, REST_Z, TILE_H, TILE_W, COLS, gridSize } from "./asset";
import { KNOWN, behavioursOf, droppedCovers, testJson } from "./module";

export type Effect = "translation" | "material" | "visibility" | "texTransform";
export interface ScenarioCell {
  id: string;
  label: string[];
  covers: string[];
  spec: string;
  effect: Effect;
  /** Values of the invisible carrier node (/nodes/2000+k) and material (/materials/2000+k). */
  carrier?: {
    translation?: number[];
    scale?: number[];
    rotation?: number[];
    nodeExtensions?: Record<string, unknown>;
    camera?: { yfov: number };
    /** Leave the carrier node / material outside the default scene (spec l.3868: pointers also work for nodes outside the current scene). Default: inside, hidden behind the backplate. */
    outsideScene?: boolean;
    material?: Record<string, unknown>;
  };
  weak?: string;
  /** Seconds the graph needs (delays, ticks). */
  duration?: number;
}
export interface ScenarioSpec {
  id: string;
  group: string;
  summary: string;
  graph: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  cells: ScenarioCell[];
  extraExtensions?: string[];
  mutants?: (cells: ScenarioCell[]) => Mutant[];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function buildScenario(cell: CellBuilder, graph: Record<string, any>, cells: ScenarioCell[]): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (cells.length > MAX_CELLS) throw new Error("too many cells");
  const scene = cell.scene;
  const doc = scene.doc;
  const [W, H] = gridSize(cells.length);
  const map = new Map<string, number>(); // "nodes/1003" -> index
  const checkSample = { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 };
  void NEAREST_CLAMP;
  const used = new Set<string>();
  cells.forEach((c, k) => {
    const col = k % COLS, row = Math.floor(k / COLS);
    const cx = r4(-W / 2 + 0.05 + TILE_W * (col + 0.5));
    const cy = r4(H / 2 - 0.05 - TILE_H * row - 0.05 - 0.5);
    // red X
    const xMat = scene.material({ name: "x", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: checkSample });
    const xMesh = scene.quadMesh("x.plate", X_SIZE, X_SIZE, xMat, X_TL);
    const xNode = scene.node({ name: `x.${c.id}`, mesh: xMesh, translation: [0, 0, X_LAYER * LAYER_DZ] });
    // green check (effect target)
    const alphaPlate = c.effect === "material";
    const mat = scene.material({ name: `check.${k}`, baseColorFactor: alphaPlate ? [1, 1, 1, 0] : undefined, image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: checkSample });
    const matJson = doc.json.materials[mat];
    if (alphaPlate) { matJson.alphaMode = "MASK"; matJson.alphaCutoff = 0.5; }
    if (c.effect === "texTransform") {
      matJson.pbrMetallicRoughness.baseColorTexture.extensions = { KHR_texture_transform: { offset: [0.5, 0] } };
      used.add("KHR_texture_transform");
    }
    const uv = CHECK_TL;
    const mesh = scene.quadMesh(`check.${k}`, CHECK_SIZE, CHECK_SIZE, mat, uv);
    const z = CHECK_LAYER * LAYER_DZ;
    const checkNode = scene.node({ name: `check.${c.id}`, mesh, translation: c.effect === "translation" ? [0, 0, REST_Z] : [0, 0, z] });
    if (c.effect === "visibility") { doc.json.nodes[checkNode].extensions = { KHR_node_visibility: { visible: false } }; used.add("KHR_node_visibility"); }
    const lbl = addLabelQuad(scene, `label.${c.id}`, c.label, TILE_W - 0.1, 0.42, { scale: 2 });
    doc.json.nodes[lbl.node].translation = [0, r4(-0.5 - 0.04 - lbl.h / 2), 0.001];
    const children = [xNode, checkNode, lbl.node];
    const inScene = !c.carrier?.outsideScene;
    map.set(`nodes/${1000 + k}`, checkNode);
    map.set(`materials/${1000 + k}`, mat);
    // carriers
    if (c.carrier && (c.carrier.translation || c.carrier.scale || c.carrier.rotation || c.carrier.nodeExtensions)) {
      const cn: Record<string, unknown> = { name: `in.${c.id}` };
      if (c.carrier.translation) cn.translation = c.carrier.translation;
      if (c.carrier.rotation) cn.rotation = c.carrier.rotation;
      if (c.carrier.scale) cn.scale = c.carrier.scale;
      if (c.carrier.nodeExtensions) { cn.extensions = c.carrier.nodeExtensions; for (const e of Object.keys(c.carrier.nodeExtensions)) used.add(e); }
      const idx = doc.push("nodes", cn);
      if (inScene) children.push(idx);
      map.set(`nodes/${2000 + k}`, idx);
    }
    if (c.carrier?.camera) {
      const cam = doc.push("cameras", { type: "perspective", perspective: { yfov: c.carrier.camera.yfov, znear: 0.1, zfar: 10 } });
      map.set(`cameras/${2000 + k}`, cam);
      if (inScene) children.push(doc.push("nodes", { name: `cam.${c.id}`, camera: cam }));
    }
    if (c.carrier?.material) {
      const m = JSON.parse(JSON.stringify(c.carrier.material));
      for (const e of Object.keys(m.extensions ?? {})) used.add(e);
      const mi = doc.push("materials", { name: `in.${c.id}`, ...m });
      map.set(`materials/${2000 + k}`, mi);
      if (inScene) {
        // a tiny quad behind the backplate uses the material, so engines instantiate it
        const q = scene.quadMesh(`in.${k}`, 0.01, 0.01, mi);
        children.push(scene.node({ name: `in.mesh.${c.id}`, mesh: q, translation: [0, 0, -0.2] }));
      }
    }
    const group = scene.node({ name: `cell.${c.id}`, translation: [cx, cy, 0], children });
    cell.addChild(group);
    const sz = (SZ: number) => SZ;
    void sz;
    cell.addMarker({
      id: `c${String(k).padStart(2, "0")}`, oracle: "occlude",
      box: cell.boxOf([cx, cy], [CHECK_SIZE, CHECK_SIZE], CHECK_LAYER), expected: "green", samplePoints: SAMPLES_128,
      sim: { cell: c.id, pointer: pointerOf(c, checkNode, mat) }
    });
  });
  const text = JSON.stringify(graph).replace(/\/(nodes|materials|cameras)\/(\d{4})(?=[/"])/g, (m0, kind, n) => {
    const idx = map.get(`${kind}/${n}`);
    if (idx === undefined) throw new Error(`placeholder ${m0} has no scene object`);
    return `/${kind}/${idx}`;
  });
  const g = JSON.parse(text);
  // The transpiler omits the default sockets ("value" of a value reference, "in" of a flow target: spec l.5309, l.5398). Both are valid, but some
  // engines do not apply the defaults (see docs/interactivity.md); write them explicitly here and test the omitted forms in interactivity.defaults.
  for (const n of g.nodes ?? []) {
    for (const v of Object.values<any>(n.values ?? {})) if (v.node !== undefined && v.socket === undefined) v.socket = "value"; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const f of Object.values<any>(n.flows ?? {})) if (f.socket === undefined) f.socket = "in"; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  doc.json.extensions = { ...(doc.json.extensions ?? {}), KHR_interactivity: { graphs: [g] } };
  const eu = new Set<string>(doc.json.extensionsUsed ?? []);
  for (const e of used) eu.add(e);
  doc.json.extensionsUsed = [...eu];
}

function pointerOf(c: ScenarioCell, node: number, mat: number): string {
  switch (c.effect) {
    case "translation": return `/nodes/${node}/translation`;
    case "material": return `/materials/${mat}/pbrMetallicRoughness/baseColorFactor`;
    case "visibility": return `/nodes/${node}/extensions/KHR_node_visibility/visible`;
    case "texTransform": return `/materials/${mat}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/offset`;
  }
}

export function defineScenarioModule(s: ScenarioSpec): FeatureModule {
  const cells = s.cells.map((c) => ({ ...c, covers: [...c.covers, ...behavioursOf(c.id)].filter((id) => (KNOWN.has(id) ? true : (droppedCovers.add(id), false))) }));
  const covers = [...new Set(cells.flatMap((c) => c.covers))];
  const dur = Math.round((Math.max(0.1, ...cells.map((c) => c.duration ?? 0)) + 0.25) * 1000) / 1000;
  const ext = ["KHR_interactivity", ...(s.extraExtensions ?? [])];
  const m: FeatureModule = {
    id: s.id, group: s.group, summary: s.summary,
    axes: [{ name: "set", values: ["01"] }],
    oracle: "occlude", sheet: false, covers, extensionsUsed: ext,
    cellSize: () => gridSize(cells.length),
    pixelWidth: 1500,
    interactivity: () => ({ duration: dur, tickHz: 60 }),
    tags: () => [...new Set((s.graph.declarations as { op: string }[]).map((d) => d.op))].sort(),
    extraFiles: (p, name, doc) => ({ [`Positive/${s.group}/${name}/test-Json/${name}.json`]: testJson(doc, `${name}.glb`, name) }),
    build: (_p: Params, cell) => buildScenario(cell, s.graph, cells),
    mutants: s.mutants?.(cells)
  };
  return registerFeature(m);
}
void TILE_H;
