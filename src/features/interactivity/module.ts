/**
 * Registers the KHR_interactivity grid modules. A module's permutations are its asset "sets" (at most MAX_CELLS cells each); an asset is
 * one cell asset (no sheet): a grid of subtests, see asset.ts.
 */
import { pretty } from "../../builder/bytes";
import type { Doc } from "../../builder/doc";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import catalogue from "../../coverage/ext-catalogue.json";
import { INTERACTIVITY_BEHAVIOURS } from "../../coverage/ext-behaviours-interactivity";
import { KHR_BEHAVIOURS } from "../../coverage/ext-behaviours-khr";
import { MAX_CELLS, buildGrid, gridSize, type CellDef } from "./asset";

export interface GridModuleSpec {
  id: string;
  group: string;
  summary: string;
  /** All cells of the module in display order; chunked into assets of at most MAX_CELLS. */
  cells: () => CellDef[];
  mutants?: (setCells: (p: Params) => CellDef[]) => Mutant[];
  extraExtensions?: string[];
  /** Scripted pointer input (viewport pixels of the `pixelWidth`-wide render of a cell with these world bounds), see RenderRequest.input. */
  input?: (bounds: import("../../oracle/types").Box) => import("../types").InputEvent[];
  /** Fake-clock seconds the graph needs (default: from the cells). */
  duration?: number;
  /** Render staging (see FeatureModule.lighting). */
  lighting?: FeatureModule["lighting"];
  /** Camera tests: render through an asset camera (see FeatureModule.camera). */
  camera?: FeatureModule["camera"];
  /** Post-build edit of the asset (see FeatureModule.finalize). */
  finalize?: FeatureModule["finalize"];
  /** Per coverage id: why no graph rewrite can isolate it (shown in the coverage matrix). */
  coverNotes?: Record<string, string>;
  /**
   * Cell groups with their own render staging: every group is chunked on its own (a set never mixes two groups) and `lighting` of a set is
   * the lighting of its group. When given, `cells` is ignored and `lighting` must not be set.
   */
  groups?: { cells: () => CellDef[]; lighting?: "lit" | "asset" | "env" | "furnace" }[];
}

export const chunk = <T,>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const pad2 = (i: number) => String(i + 1).padStart(2, "0");

/** The corpus-style judge file: every `TestResult_HasPassed_*` bool variable of the graph is a sub-test that must end true. */
export function testJson(doc: Doc, glbName: string, name: string): Uint8Array {
  const vars: { name?: string }[] = doc.json.extensions.KHR_interactivity.graphs[0].variables ?? [];
  const subTests = vars
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => v.name?.startsWith("TestResult_HasPassed_"))
    .map(({ v, i }) => ({
      name: v.name!.slice("TestResult_HasPassed_".length), resultVarName: v.name!, resultVarId: i, resultVarType: "bool", expectedResultValue: [true], successResultVarId: i, successResultVarName: v.name!
    }));
  const ops: string[] = (doc.json.extensions.KHR_interactivity.graphs[0].declarations ?? []).map((d: { op: string }) => d.op);
  return pretty({ glbFileName: glbName, name, tests: [{ name, description: "", usedSchemas: ops, entryPoints: [{ name: "event/onStart", nodeId: 0 }], subTests }] });
}

/** Cross-cutting behaviours (ext-behaviours-interactivity.ts) a cell exercises, by cell id. */
const BEHAVIOUR_RULES: [RegExp, string[]][] = [
  [/^math\/.*#float/, ["float-double-precision", "float-componentwise", "nan-inf-propagation"]],
  [/^math\/.*#float[234]x[234]/, ["matrix-column-major"]],
  [/^math\/(mul|matMul)#float[234]x/, ["matrix-mul-vs-matmul"]],
  [/^math\/round#/, ["round-half-away"]],
  [/^math\/(min|max)#float/, ["negative-zero-ordering"]],
  [/^math\/(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|log|log2|log10|sqrt|cbrt|pow|rad|deg|smoothStep)#/, ["approximate-ops-thresholds"]],
  [/^math\/(normalize|inverse)#/, ["invalid-result-flags"]],
  [/^math\/(add|sub|mul|neg|abs|div|rem|lsl|asr)#int/, ["int-overflow-wraps", "int-32bit-representable"]],
  [/^math\/(div|rem)#int/, ["int-division-by-zero"]],
  [/^math\/(lsl|asr)#int/, ["int-shift-masking"]],
  [/^math\/(clz|ctz|popcnt)#int/, ["int-bit-counting"]],
  [/^type\/floatToInt/, ["float-to-int-wrap"]],
  [/^type\/intToFloat/, ["int-to-float-no-negative-zero"]],
  [/^math\/random/, ["random-stable-between-flows", "output-values-retained"]],
  [/^math\/select#/, ["select-same-type"]],
  [/^math\/switch#/, ["config-int-array-sockets", "config-defaults-fallback", "select-same-type"]],
  [/^flow\/sequence/, ["flow-sequence-order"]],
  [/^flow\/sequence#order/, ["socket-order-utf16"]],
  [/^flow\/(while|for)/, ["flow-loops-self-activate"]],
  [/^flow\/for/, ["flow-for-index-semantics"]],
  [/^flow\/doN/, ["flow-donce-reset"]],
  [/^flow\/multiGate/, ["flow-multigate-modes"]],
  [/^flow\/waitAll/, ["flow-waitall-limits"]],
  [/^flow\/throttle/, ["flow-throttle-time"]],
  [/^flow\/setDelay/, ["flow-delay-schedule"]],
  [/^flow\/cancelDelay/, ["flow-delay-cancel"]],
  [/^flow\/switch/, ["flow-switch-cases"]],
  [/^flow\/branch/, ["flow-branch-evaluates-each-time"]],
  [/^variable\/get/, ["variable-initial-value", "variable-set-multiple", "type-default-values"]],
  [/^variable\/interpolate/, ["variable-interpolate-easing"]],
  [/^event\/onTick/, ["tick-first-values"]],
  [/^event\/onStart#order/, ["event-activation-order-json"]],
  [/^event\/send/, ["custom-event-send-receive"]],
  [/^default output/, ["default-socket-value"]],
  [/^default input/, ["flow-default-socket-in"]],
  [/outside the scene/, ["pointer-scene-independent"]],
  // animation (ptr/animation.ts)
  [/^animation\/start$/, ["animation-done-flow", "animation-state-pointers"]],
  [/^animation\/start speed$/, ["animation-done-flow", "animation-direction-and-speed", "animation-state-pointers"]],
  [/^animation\/start range$/, ["animation-done-flow"]],
  [/^animation\/start reverse$/, ["animation-done-flow", "animation-direction-and-speed"]],
  [/^animation\/start loop, stop$/, ["animation-direction-and-speed", "animation-timeline-mapping", "animation-stop-keeps-values", "animation-state-pointers"]],
  [/^animation\/stopAt$/, ["animation-stopat-scheduling"]],
  [/^animation\/stop$/, ["animation-stop-keeps-values"]],
  [/^animation\/start restart$/, ["animation-restart-no-done"]],
  [/^animation\/start equal times$/, ["animation-done-flow"]],
  [/^animation err flows$/, ["animation-start-arguments", "animation-stopat-nan-err"]],
  [/^animation not autoplayed$/, ["animations-not-autoplay"]],
  [/^KHR_node_visibility/, ["onstart-after-load"]],
  [/^pointer\/interpolate rotation/, ["pointer-interpolate-slerp-quaternion"]],
  [/^activeCamera\//, ["active-camera-nan-when-unavailable"]],
  [/^KHR_animation_pointer /, ["pointer-animated-state-first"]],
  [/^\/nodes\/\{\}\/weights\.length$/, ["pointer-get-weights-array"]],
  [/^\/nodes\/\{\}\/(matrix|globalMatrix)$/, ["pointer-node-global-matrix"]],
  // Object Model (ptr/valid.ts, ptr/own.ts, ptr/struct.ts)
  [/^isValid /, ["pointer-get-isvalid"]],
  [/^template parameters$/, ["pointer-get-isvalid", "pointer-effective-generation"]],
  [/^pointer\/set err for invalid pointers$/, ["pointer-set-errors"]],
  [/^asset\/majorVersion/, ["asset-capability-version"]],
  [/^asset\/extensions\//, ["asset-capability-extensions"]],
  [/^limits\//, ["limits-pointers-min-one"]],
  [/^(delays|events)\/\{\}$/, ["delay-and-event-ref-pointers"]]
];
export const behavioursOf = (id: string): string[] => BEHAVIOUR_RULES.filter(([re]) => re.test(id)).flatMap(([, b]) => b.map((x) => `KHR_interactivity/behaviour.${x}`));

/** Interaction events of KHR_node_selectability / KHR_node_hoverability (onSelect, onHoverIn / onHoverOut) are exercised through KHR_interactivity graphs, so those two extensions' behaviours are claimable here too. */
const NODE_INTERACTION_BEHAVIOURS = KHR_BEHAVIOURS.filter((i) => i.id.startsWith("KHR_node_selectability/") || i.id.startsWith("KHR_node_hoverability/"));
export const KNOWN = new Set([...(catalogue.items as { id: string }[]).map((i) => i.id), ...INTERACTIVITY_BEHAVIOURS.map((i) => i.id), ...NODE_INTERACTION_BEHAVIOURS.map((i) => i.id)]);
/** Cell coverage ids that the catalogue (src/coverage/ext-catalogue.json) does not list: dropped from `covers` (e.g. an `#overload` of an op with a single overload). */
export const droppedCovers = new Set<string>();

/** The cells (with behaviour ids merged into `covers`) of each grid module's sets, by module id (tests/interactivity.test.ts judges mutants per cell). */
export const GRID_CELLS = new Map<string, (p: Params) => CellDef[]>();

export function defineGridModule(s: GridModuleSpec): FeatureModule {
  const withBehaviours = (cs: CellDef[]) => cs.map((c) => ({ ...c, covers: [...c.covers, ...behavioursOf(c.id)].filter((id) => (KNOWN.has(id) ? true : (droppedCovers.add(id), false))) }));
  const groupCells = s.groups ? s.groups.map((g) => withBehaviours(g.cells())) : [withBehaviours(s.cells())];
  const all = groupCells.flat();
  const sets = groupCells.flatMap((g) => chunk(g, MAX_CELLS));
  const setLighting = s.groups ? groupCells.flatMap((g, gi) => chunk(g, MAX_CELLS).map(() => s.groups![gi].lighting)) : [];
  const setCells = (p: Params): CellDef[] => sets[Number(p.set) - 1];
  GRID_CELLS.set(s.id, setCells);
  const covers = [...new Set(all.flatMap((c) => c.covers))];
  const coverWhere: NonNullable<FeatureModule["coverWhere"]> = {};
  for (const id of covers) coverWhere[id] = { set: sets.map((cs, i) => (cs.some((c) => c.covers.includes(id)) ? pad2(i) : "")).filter(Boolean) };
  const m: FeatureModule = {
    id: s.id,
    group: s.group,
    summary: s.summary,
    axes: [{ name: "set", values: sets.map((_, i) => pad2(i)), describe: (v) => `${v}/${pad2(sets.length - 1)}` }],
    oracle: "occlude",
    sheet: false,
    covers,
    coverWhere,
    ...(s.coverNotes ? { coverNotes: s.coverNotes } : {}),
    extensionsUsed: ["KHR_interactivity", ...(s.extraExtensions ?? [])],
    ...(s.groups ? { lighting: (p: Params) => setLighting[Number(p.set) - 1] } : s.lighting ? { lighting: s.lighting } : {}),
    ...(s.camera ? { camera: s.camera } : {}),
    ...(s.finalize ? { finalize: s.finalize } : {}),
    cellSize: (p) => gridSize(setCells(p).length),
    pixelWidth: 1500,
    interactivity: (p, view) => {
      // the duration is only known after building; assets are built once here (cheap enough) to read it
      return { duration: s.duration ?? durationOf(setCells(p)), tickHz: 60, ...(view && s.input ? { input: s.input(view.bounds) } : {}) };
    },
    tags: (p) => [...new Set(setCells(p).flatMap((c) => c.covers.filter((x) => x.startsWith("KHR_interactivity/node:") && !x.includes("#") && !x.includes(".config")).map((x) => x.slice("KHR_interactivity/node:".length))))].sort(),
    extraFiles: (p, name, doc) => ({ [`Positive/${s.group}/${name}/test-Json/${name}.json`]: testJson(doc, `${name}.glb`, name) }),
    build: (p, cell) => {
      buildGrid(cell, setCells(p));
    },
    mutants: s.mutants?.(setCells)
  };
  return registerFeature(m);
}

import { SubCtx } from "./asset";
import { GraphBuilder } from "./graph";
/** Duration of a set: the max cell duration (cells declare it while emitting), plus the settle margin. */
export function durationOf(cells: CellDef[]): number {
  const g = new GraphBuilder();
  let d = 0.1;
  for (const c of cells) {
    const ctx = new SubCtx(g, c.id, () => {});
    // emit into a scratch graph only to learn the duration (cheap: no scene)
    try { c.emit(ctx); } catch { /* duration is declared before any failure */ }
    d = Math.max(d, ctx.duration);
  }
  return Math.round((d + 0.25) * 1000) / 1000;
}
