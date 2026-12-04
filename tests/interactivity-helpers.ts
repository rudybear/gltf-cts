import { registerObjectModelTemplates } from "@gltfi/kernel";
import { InteractivityRuntime } from "@gltfi/runtime";
import { validateExtension } from "@gltfi/verify";
import { buildCellAsset, planTests, type Params } from "../src";
import { listFeatures } from "../src/features/registry";
import type { FeatureModule } from "../src";
import type { InputEvent } from "../src/features/types";
import { fitCamera, imageSize } from "../src/oracle/frontview";
import type { Box } from "../src/oracle/types";
import { planInput } from "../harness/steps";
import { OBJECT_MODEL } from "../src/probes/objectModel";

/**
 * The reference interpreter's built-in Object Model table (@gltfi/kernel) is ObjectModel.adoc: it lacks the KHR_texture_transform pointers of the textureInfo properties that
 * only the extension READMEs declare (KHR_materials_diffuse_transmission, KHR_materials_retroreflection), although ObjectModel.adoc l.295 says the extension applies to every
 * textureInfo. They are in our Object Model table (src/probes/objectModel.ts, `via: "README"`) and registered here through the kernel's extension mechanism.
 */
const README_ROWS = OBJECT_MODEL.filter((e) => e.via === "README").map((e) => ({ template: e.tmpl, type: e.type as never, access: e.readOnly ? "ro" as const : "rw" as const, extension: e.family }));
for (const ext of new Set(README_ROWS.map((r) => r.extension))) registerObjectModelTemplates(README_ROWS.filter((r) => r.extension === ext), { extension: ext }); // @gltfi/verify's validateGraphPointers
// @gltfi/runtime bundles its own kernel: its gate takes the rows through the `objectModelExtensions` option (see runHeadless)

export interface HeadlessResult {
  /** Pointer -> last value written by the graph (e.g. /nodes/5/translation). */
  writes: Map<string, number[] | boolean[] | number | boolean>;
  vars: Map<string, unknown>;
  byIndex: unknown[];
}

interface Hit { node: number; x: number; y: number; z: number }

/**
 * A CPU stand-in for the renderers' pointer picking, for assets of axis-aligned quads facing the front camera: the nodes with a mesh (translation and scale
 * only) whose POSITION accessor box contains world point (x, y), nearest (largest z) first, skipping nodes that are not eligible for `kind`
 * (KHR_node_selectability / KHR_node_hoverability false on the node or an ancestor, KHR_node_visibility false likewise).
 */
export function pickQuads(json: Record<string, any>, x: number, y: number, kind: "selectable" | "hoverable", live?: Map<string, unknown>): Hit | undefined { // eslint-disable-line @typescript-eslint/no-explicit-any
  const hits: Hit[] = [];
  const visit = (i: number, tx: number, ty: number, tz: number, sx: number, sy: number, ok: boolean) => {
    const n = json.nodes[i];
    const t = n.translation ?? [0, 0, 0];
    const s = n.scale ?? [1, 1, 1];
    const [wx, wy, wz] = [tx + sx * t[0], ty + sy * t[1], tz + t[2]];
    const e = n.extensions ?? {};
    const flag = (ext: string, prop: string, authored: unknown): unknown => live?.get(`/nodes/${i}/extensions/${ext}/${prop}`) ?? authored;
    const eligible = ok && (kind === "selectable" ? flag("KHR_node_selectability", "selectable", e.KHR_node_selectability?.selectable) !== false : flag("KHR_node_hoverability", "hoverable", e.KHR_node_hoverability?.hoverable) !== false) && flag("KHR_node_visibility", "visible", e.KHR_node_visibility?.visible) !== false;
    if (eligible && n.mesh !== undefined)
      for (const prim of json.meshes[n.mesh].primitives) {
        const a = json.accessors[prim.attributes.POSITION];
        const [x0, x1] = [wx + sx * s[0] * a.min[0], wx + sx * s[0] * a.max[0]].sort((p, q) => p - q);
        const [y0, y1] = [wy + sy * s[1] * a.min[1], wy + sy * s[1] * a.max[1]].sort((p, q) => p - q);
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) hits.push({ node: i, x, y, z: wz + s[2] * a.max[2] });
      }
    for (const c of n.children ?? []) visit(c, wx, wy, wz, sx * s[0], sy * s[1], eligible);
  };
  for (const r of json.scenes[json.scene ?? 0].nodes) visit(r, 0, 0, 0, 1, 1, true);
  return hits.sort((a, b) => b.z - a.z)[0];
}

/** Scripted pointer input for the headless run: the events, the view (world bounds, render width) that maps their viewport pixels to the asset's XY plane. */
export interface HeadlessInput { events: InputEvent[]; bounds: Box; pixelWidth: number }

/**
 * Run a KHR_interactivity asset's graph with the reference interpreter (@gltfi/runtime): start, then 60 Hz ticks up to `duration`. Scripted pointer input
 * (harness/steps.ts `planInput`: after the same frame step as in the renderers) goes through the runtime's selection / hover API after `pickQuads`:
 * `move` hovers the first hoverable hit (-1 on a miss, like the three.js adapter's Picker), `down` selects the first selectable hit, `click` = move + down + up.
 */
export function runHeadless(json: Record<string, any>, duration: number, hz = 60, input?: HeadlessInput, bin?: Uint8Array, strict = false): HeadlessResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  // validate:false so that a node the interpreter rejects (see KNOWN_DEVIATIONS) only fails its own cell, not the whole asset
  const ext = json.extensions.KHR_interactivity;
  // strict (the interactivity.graph assets): the whole extension is validated first (spec "Validation": an invalid default graph rejects it) and nothing runs when it is rejected
  if (strict && !(validateExtension(ext) as { ok: boolean }).ok) return { writes: new Map(), vars: new Map(), byIndex: [] };
  const rt = new InteractivityRuntime(ext.graphs[ext.graph ?? 0], json, bin ?? null, { validate: false, objectModelExtensions: README_ROWS });
  const writes: HeadlessResult["writes"] = new Map();
  rt.bindAdapter({ applyPointer: (p, v) => writes.set(p, v) });
  rt.start();
  const steps = Math.ceil(duration * hz);
  const todo = input ? planInput({ duration, tickHz: hz }, input.events) : [];
  const cam = input ? fitCamera(input.bounds) : undefined;
  const size = input ? imageSize(cam!, input.pixelWidth) : undefined;
  const pointer = (e: InputEvent) => ({ x: cam!.cx + ((e.x - size!.width / 2) / (size!.width / 2)) * cam!.halfW, y: cam!.cy - ((e.y - size!.height / 2) / (size!.height / 2)) * cam!.halfH });
  const deliver = (e: InputEvent) => {
    const p = pointer(e);
    if (e.kind === "move" || e.kind === "click") {
      const h = pickQuads(json, p.x, p.y, "hoverable", writes);
      rt.setHover(h ? h.node : -1, h ? [h.x, h.y, h.z] : [NaN, NaN, NaN]);
    }
    if (e.kind === "down" || e.kind === "click") {
      const h = pickQuads(json, p.x, p.y, "selectable", writes);
      if (h) rt.setSelection(h.node, [h.x, h.y, h.z], [h.x, h.y, 10]);
    }
  };
  let next = 0;
  for (let k = 0; k <= steps; k++) {
    while (next < todo.length && todo[next].afterStep === k) deliver(todo[next++].event);
    if (k < steps) rt.tick(1 / hz);
  }
  const vars = new Map<string, unknown>();
  const byIndex: unknown[] = [];
  (json.extensions.KHR_interactivity.graphs[json.extensions.KHR_interactivity.graph ?? 0].variables ?? []).forEach((v: { name?: string }, i: number) => {
    byIndex.push((rt.getVariableByIndex(i) as { data: unknown[] }).data);
    if (v.name) vars.set(v.name, byIndex[i]);
  });
  return { writes, vars, byIndex };
}

export const interactivityFeatures = (): FeatureModule[] => listFeatures().filter((f) => f.id.startsWith("interactivity."));

export interface CellOutcome { cell: string; marker: string; moved: boolean; passVar: boolean; rows: boolean[] }
/** Judge one generated asset: which cells ended green (check moved over the X AND HasPassed true). */
export function judgeAsset(f: FeatureModule, params: Params, mutate?: (json: any) => void): { outcomes: CellOutcome[]; json: any } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers, bounds } = buildCellAsset(plan);
  const json = structuredClone(doc.json);
  // the runtime reads animation accessors itself: give it the binary buffer
  const bin = doc.bin();
  mutate?.(json);
  const spec = f.interactivity!(params, { bounds });
  const strict = markers.some((m) => (m.sim as { strict?: boolean; refuse?: boolean } | undefined)?.strict || (m.sim as { refuse?: boolean } | undefined)?.refuse);
  const res = runHeadless(json, spec.duration, spec.tickHz ?? 60, spec.input?.length ? { events: spec.input, bounds, pixelWidth: f.pixelWidth ?? 400 } : undefined, bin, strict);
  const outcomes = markers.filter((m) => m.sim).map((m) => {
    const { cell, pointer, value, refuse } = m.sim as { cell: string; pointer: string; value?: unknown; refuse?: boolean };
    const w = res.writes.get(pointer);
    // the written value must be the one that reveals the check: translation z in front of the backplate, alpha 1, visible, offset (0,0)
    const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)) : a === b);
    const moved = value !== undefined ? w !== undefined && same(w, value) : w !== undefined && (pointer.endsWith("/translation") ? (w as number[])[2] > 0.015 : pointer.endsWith("baseColorFactor") ? (w as number[])[3] === 1 : pointer.endsWith("/visible") ? w === true : (w as number[])[0] === 0);
    // refusal cells (interactivity.graph): the graph must NOT run, so the plate is never written and there is no HasPassed variable
    if (refuse) return { cell, marker: m.id, moved: w === undefined, passVar: true, rows: [] };
    const passVar = (m.sim as { strict?: boolean }).strict ? true : (res.vars.get(`TestResult_HasPassed_${cell}`) as boolean[] | undefined)?.[0] === true;
    const rows: boolean[] = [];
    for (let k = 0; ; k++) {
      const v = res.vars.get(`TestResult_Row_${cell}#${k}`) as boolean[] | undefined;
      if (!v) break;
      rows.push(v[0] === true);
    }
    return { cell, marker: m.id, moved, passVar, rows };
  });
  return { outcomes, json };
}
