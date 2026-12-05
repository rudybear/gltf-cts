/**
 * The property x writer matrix (docs/plans/property-writer-matrix.md, phase P3): `matrix.<family>` modules.
 *
 * A CELL is one (probe, writer) pair: the probe (src/probes) says how one Object Model property is made visible, the writer (src/writers) how its value gets
 * there (static asset, KHR_animation_pointer STEP / LINEAR / CUBICSPLINE / slerp). Cells of one family with a compatible staging (same lighting and the same shared
 * scenery) and the same writer are packed into SHEETS of up to SHEET_CELLS cells, one asset per sheet (the render cost is per asset); a `solo` probe (a camera,
 * which changes the whole view) is a sheet of its own. A sheet is judged at the capture time of its writer (`times` of the manifest entry; every animation writer shares
 * CAPTURE_TIME, a static sheet is one static render).
 *
 * Axes: `writer`, `trigger`, `value` and `sheet` (the 1-based, zero-padded index of the sheet among the sheets of that (writer, trigger, value)); the cells of a sheet are listed
 * in the manifest entry (`cells`, the probe ids). Validity of a (probe, writer, trigger, value) is `writer.valid(probe, axes)`: only valid combinations are packed. The static and
 * animation writers have trigger `none` and value `typical` only; the interactivity writers (ia.*) run one behaviour graph per sheet (src/writers/iaSheet.ts), judged after
 * `interactivity.duration` seconds of the harness's fake clock (a select-trigger sheet comes with the scripted clicks on its buttons).
 *
 * Mutants: every writer's mutants (src/writers) become module mutants named `<writer>-<mutant>` (dots replaced by dashes); a mutant rewrites the asset JSON the way a broken
 * viewer reads it, for the cells it applies to (read from `extras.gltfCts.cells`, which every sheet carries).
 *
 * Publishing: `publish: "examples"`: only the first sheet of every writer of a family is part of the prebuilt site (the rest is rendered by CI and generated on demand).
 */
import { addLabelQuad } from "../../cell/cell";
import type { Doc } from "../../builder/doc";
import { invalidTargets, probeById, probeFamilies, type Probe, type ProbeStage } from "../../probes";
import { BUTTON, NO_AXES, TRIGGERS, VALUE_CLASSES, WRITERS, targetOf, type CellRecord, type Writer, type WriterAxes } from "../../writers";
import { CAPTURE_TIME, POINTER_EXT } from "../../writers";
import { fitCamera, imageSize, projectPoint } from "../../oracle/frontview";
import { dropViewDecor } from "../interactivity/ptr/gates";
import { gridSize, tileCenter, TILE_W } from "../interactivity/asset";
import { registerFeature, replaceFeature } from "../registry";
import type { FeatureModule, InputEvent, Mutant, Params } from "../types";

export const SHEET_CELLS = 30;
/**
 * Probes that carry their own light (KHR_lights_punctual probes) per sheet. An engine may limit the number of lights that shade one material (the spec does not require more):
 * Babylon.js PBRMaterial lights a mesh with at most `maxSimultaneousLights` = 4 lights, and its harness page keeps two zero-intensity lights of its own (hemispheric ambient,
 * directional sun) in the scene, so only the first two asset lights shine in a sheet (measured: with five light probes in one sheet exactly the first two plates are lit,
 * in any order; with the harness lights disabled the first four are). The sheets stay inside that limit instead of reporting four cells of a sheet as engine failures.
 */
export const LIGHT_PROBES_PER_SHEET = 2;
// A probe with a bent shading normal (`Probe.normal`, retroreflection) is a sheet of its own: its lobe only peaks when the view vector is along the headlight, and the Sample
// Renderer builds the view vector from the camera POSITION for the orthographic harness camera, so the outer columns of a grid are seen from up to ~17 degrees off (measured:
// with the lobe roughness 0.5 the plate of a single-cell sheet is uniformly green, in a three-plate sheet the outer plates are not).
const pad2 = (i: number) => String(i + 1).padStart(2, "0");
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

export interface Sheet {
  probes: Probe[];
  lighting: Probe["lighting"];
}

/** Deterministic packing of the valid probes of one writer: groups by (lighting, shared scenery), in family order, chunks of SHEET_CELLS; a solo probe alone. */
export function packSheets(probes: Probe[], writer: Writer, axes?: WriterAxes): Sheet[] {
  const valid = probes.filter((p) => writer.valid(p, axes) === true);
  const sceneryIds = new Map<unknown, number>();
  const key = (p: Probe): string => (p.solo ? `solo:${p.id}` : `${p.lighting}|${p.scenery ? (sceneryIds.has(p.scenery) ? sceneryIds : sceneryIds.set(p.scenery, sceneryIds.size)).get(p.scenery) : "-"}`);
  const groups = new Map<string, Probe[]>();
  for (const p of valid) groups.set(key(p), [...(groups.get(key(p)) ?? []), p]);
  return [...groups.values()].flatMap((g) => {
    const per = g.some((p) => p.light) ? LIGHT_PROBES_PER_SHEET : g.some((p) => p.normal) ? 1 : SHEET_CELLS;
    return Array.from({ length: Math.ceil(g.length / per) }, (_, i) => ({ probes: g.slice(i * per, (i + 1) * per), lighting: g[0].lighting }));
  });
}

export interface FamilyDef {
  /** Feature id, `matrix.material.clearcoat`. */
  id: string;
  group: string;
  /** Family key of src/probes (`ext.clearcoat`). */
  family: string;
  title: string;
  /**
   * The interactivity writers run EVERY trigger / value class of the writer here (the trigger and the value class do not depend on the property, so the other families
   * run each ia.* writer with its first trigger and the typical value only: an interactivity sheet costs about ten static renders).
   */
  fullAxes?: true;
}

export const FAMILIES: FamilyDef[] = [
  { id: "matrix.node", group: "Matrix_Node", family: "nodes", title: "node translation / rotation / scale / visibility / morph weights", fullAxes: true },
  { id: "matrix.material.core", group: "Matrix_Material_Core", family: "material.core", title: "core material factors, normal scale, occlusion strength, emissive strength", fullAxes: true },
  { id: "matrix.textureTransform", group: "Matrix_TextureTransform", family: "material.textureTransform", title: "KHR_texture_transform of the core texture slots" },
  { id: "matrix.material.clearcoat", group: "Matrix_Material_Clearcoat", family: "ext.clearcoat", title: "KHR_materials_clearcoat" },
  { id: "matrix.material.iridescence", group: "Matrix_Material_Iridescence", family: "ext.iridescence", title: "KHR_materials_iridescence" },
  { id: "matrix.material.sheen", group: "Matrix_Material_Sheen", family: "ext.sheen", title: "KHR_materials_sheen" },
  { id: "matrix.material.specular", group: "Matrix_Material_Specular", family: "ext.specular", title: "KHR_materials_specular" },
  { id: "matrix.material.ior", group: "Matrix_Material_Ior", family: "ext.ior", title: "KHR_materials_ior" },
  { id: "matrix.material.anisotropy", group: "Matrix_Material_Anisotropy", family: "ext.anisotropy", title: "KHR_materials_anisotropy" },
  { id: "matrix.material.volume", group: "Matrix_Material_Volume", family: "ext.volume", title: "KHR_materials_transmission and KHR_materials_volume" },
  { id: "matrix.material.diffuseTransmission", group: "Matrix_Material_DiffuseTransmission", family: "ext.diffuseTransmission", title: "KHR_materials_diffuse_transmission" },
  { id: "matrix.material.retroreflection", group: "Matrix_Material_Retroreflection", family: "ext.retroreflection", title: "KHR_materials_retroreflection" },
  { id: "matrix.lights", group: "Matrix_Lights", family: "lights", title: "KHR_lights_punctual color / intensity / range / spot cone angles" },
  { id: "matrix.cameras", group: "Matrix_Cameras", family: "cameras", title: "camera projection properties (judged through the asset's camera)" },
  { id: "matrix.invalid", group: "Matrix_Invalid", family: "invalid", title: "pointer/set writes that must be rejected: read-only properties, out-of-range and negative indices", fullAxes: true }
];

/** Every sheet of a module, by `writer|trigger|value` (only the combinations that have at least one valid probe in the family). */
export type SheetPlan = Map<string, Sheet[]>;
export const planKey = (writer: string, trigger: string, value: string): string => `${writer}|${trigger}|${value}`;

const wid = (w: Writer) => w.id.replace(/\./g, "-");
const mutantId = (w: Writer, m: { id: string }) => `${wid(w)}-${m.id}`;

/** The extension names a sheet's asset really uses (probe `uses` + the writer's), recorded at build time for `finalize`. */
const usedBy = new WeakMap<Doc, string[]>();

/** The probes of a family (the rows of its grid). */
export const familyProbes = (def: FamilyDef): Probe[] => (def.family === "invalid" ? invalidTargets() : probeFamilies()[def.family]);

/** What `defineFamily` planned, by feature id: the coverage grid (src/coverage/pairs.ts) and the render report read the sheet plan of every family. */
export interface FamilyPlan {
  def: FamilyDef;
  probes: Probe[];
  plan: SheetPlan;
  writers: Writer[];
}
const PLANS = new Map<string, FamilyPlan>();
export const familyPlan = (id: string): FamilyPlan | undefined => PLANS.get(id);

/**
 * `custom`: an on-demand module (not registered) over a chosen subset of the family's probes with EVERY valid trigger / value class of every writer, whatever the
 * family's `fullAxes` says (the page's matrix picker, see generate.ts; the prebuilt suite and the CI render never use it).
 */
function defineFamily(def: FamilyDef, custom?: { probes: Probe[] }): FeatureModule {
  const fullAxes = def.fullAxes || widened;
  const probes = custom?.probes ?? familyProbes(def);
  const plan: SheetPlan = new Map();
  for (const w of WRITERS) for (const trigger of w.triggers) for (const value of w.values) {
    if (!custom && !fullAxes && (trigger !== w.triggers[0] || value !== "typical")) continue;
    const sheets = packSheets(probes, w, { trigger, value });
    if (sheets.length) plan.set(planKey(w.id, trigger, value), sheets);
  }
  const writers = WRITERS.filter((w) => [...plan.keys()].some((k) => k.startsWith(`${w.id}|`)));
  const maxSheets = Math.max(...[...plan.values()].map((s) => s.length));
  const keyOf = (p: Params): string => planKey(String(p.writer), String(p.trigger), String(p.value));
  const sheetOf = (p: Params): Sheet => plan.get(keyOf(p))![Number(p.sheet) - 1];
  const writerOf = (p: Params): Writer => writers.find((w) => w.id === p.writer)!;
  const axesOf = (p: Params): WriterAxes => ({ trigger: p.trigger as WriterAxes["trigger"], value: p.value as WriterAxes["value"] });
  const solo = probes.some((p) => p.solo);
  const extUsed = [...new Set([POINTER_EXT, ...writers.flatMap((w) => w.extensions), ...probes.flatMap((p) => p.uses)])].sort();
  const anim = writers.filter((w) => w.time !== undefined).map((w) => w.id);

  const mutants: Mutant[] = writers.flatMap((w) =>
    w.mutants.map((m): Mutant => {
      const fake = (pr: Probe, p: Params): CellRecord => ({ probe: pr.id, pointer: pr.tmpl, V: pr.V, W: pr.W, sig: pr.sig, trigger: String(p.trigger), value: String(p.value) });
      return {
        id: mutantId(w, m),
        description: `${w.id}: ${m.description}`,
        ...(m.covers ? { covers: m.covers } : {}),
        ...(m.notRed ? { notRed: true } : {}),
        mutate: (p) => ({ ...p, writer: `${p.writer}/${m.id}` }),
        appliesTo: (p) => p.writer === w.id && !!plan.get(keyOf(p))?.[Number(p.sheet) - 1] && sheetOf(p).probes.some((pr) => m.applies(pr, fake(pr, p))),
        rewrite(json, p) {
          const cells = (json.extras?.gltfCts?.cells as CellRecord[]).filter((c) => m.applies(probeById(c.probe)!, c));
          m.rewrite(json, cells);
        }
      };
    })
  );

  const module: FeatureModule = {
    id: def.id,
    group: def.group,
    summary: `Property x writer matrix, ${def.title}: every probe of the family (a decoy-W / target-V self-verifying plate, see src/probes) written by every writer that can drive it (${writers.map((w) => w.id).join(", ")}), packed into sheets of up to ${SHEET_CELLS} cells. Animation writers are judged at t = ${CAPTURE_TIME} s, interactivity writers after their graph ran (trigger and value class are axes); a correct engine shows every plate green.`,
    axes: [
      { name: "writer", values: writers.map((w) => w.id), describe: (v) => writers.find((w) => w.id === v)?.label ?? String(v) },
      { name: "trigger", values: TRIGGERS.filter((t) => writers.some((w) => w.triggers.includes(t))), describe: (v) => (v === "none" ? "no trigger (no graph)" : `trigger ${v}`) },
      { name: "value", values: VALUE_CLASSES.filter((v) => writers.some((w) => w.values.includes(v) && [...plan.keys()].some((k) => k.startsWith(`${w.id}|`) && k.endsWith(`|${v}`)))), describe: (v) => `${v} value` },
      { name: "sheet", values: Array.from({ length: maxSheets }, (_, i) => pad2(i)), describe: (v) => `sheet ${v}` }
    ],
    valid: (p) => (plan.get(keyOf(p))?.[Number(p.sheet) - 1] ? true : `${p.writer} / ${p.trigger} / ${p.value} has no sheet ${p.sheet} in ${def.id}`),
    oracle: "reveal",
    sheet: false,
    publish: "examples",
    examples: writers.flatMap((w) => {
      const keys = [...plan.keys()].filter((k) => k.startsWith(`${w.id}|`));
      const k = keys.find((x) => x === planKey(w.id, w.triggers[0], "typical")) ?? keys[0];
      const [, trigger, value] = k.split("|");
      return [{ writer: w.id, trigger, value, sheet: "01" }];
    }),
    // coverage: what the animation writers exercise (the mutants below break it); extensionsUsed lists the family's extensions (the assets list what they use, see finalize)
    covers: [`${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`],
    coverWhere: Object.fromEntries([`${POINTER_EXT}/pointer`, `${POINTER_EXT}/behaviour.unsupported-channels-ignored`, `${POINTER_EXT}/behaviour.pointer-path-no-node`].map((id) => [id, { writer: anim }])),
    extensionsUsed: extUsed,
    lighting: (p) => sheetOf(p).lighting,
    cellSize: (p) => gridSize(sheetOf(p).probes.length),
    pixelWidth: solo ? undefined : 1500,
    ...(solo ? { camera: () => ({ assetCamera: 0, viewport: probes[0].view! }) } : {}),
    finalize: (_p: Params, doc: Doc) => {
      // the module lists the family's extensions for the coverage page; an asset lists only what it uses (a static sheet does not use KHR_animation_pointer)
      doc.json.extensionsUsed = usedBy.get(doc);
      if (!doc.json.extensionsUsed?.length) delete doc.json.extensionsUsed;
      if (solo) dropViewDecor(doc);
    },
    times: (p) => (writerOf(p).time === undefined ? [] : [writerOf(p).time!]),
    interactivity: (p, view) => {
      const w = writerOf(p);
      if (!w.timing) return undefined;
      const sheet = sheetOf(p);
      const t = w.timing(axesOf(p), sheet.probes.length);
      return { duration: t.duration, tickHz: 60, ...(t.clicks && view ? { input: clickScript(view.bounds, t.clicks, sheet.probes.length) } : {}) };
    },
    cellNames: (p) => sheetOf(p).probes.map((pr) => pr.id),
    build(p, cell) {
      const w = writerOf(p);
      const sheet = sheetOf(p);
      const axes = axesOf(p);
      const doc = cell.scene.doc;
      const n = sheet.probes.length;
      const used = new Set<string>(w.extensions);
      const records: CellRecord[] = [];
      sheet.probes.forEach((probe, i) => {
        const center = tileCenter(i, n);
        const stage: ProbeStage = {
          cell, doc, scene: cell.scene, center, index: i,
          addNode: (json, inScene = true) => { const idx = doc.push("nodes", json) as number; if (inScene) cell.addChild(idx); return idx; },
          uses: (...e) => e.forEach((x) => used.add(x))
        };
        const staged = w.build(stage, probe, axes);
        records.push({ index: i, trigger: axes.trigger, value: axes.value, probe: probe.id, pointer: staged.pointer, V: targetOf(probe, axes), W: probe.W, sig: probe.sig });
        const lbl = addLabelQuad(cell.scene, `label.${i}`, probe.label, TILE_W - 0.1, 0.42, { scale: 2 });
        doc.json.nodes[lbl.node].translation = [center[0], r4(center[1] - 0.5 - 0.04 - lbl.h / 2), 0.001];
        cell.addChild(lbl.node);
        staged.markers.forEach((m, k) =>
          cell.addMarker({
            id: `c${String(i).padStart(2, "0")}${k ? String.fromCharCode(97 + k) : ""}`, oracle: "reveal", box: m.box ?? staged.plate, expected: "green", samplePoints: m.samplePoints ?? staged.sample,
            ...(m.screenBox ? { screenBox: m.screenBox } : {}), ...(m.forbidRed ? { forbidRed: true as const } : {})
          })
        );
      });
      w.endSheet?.(doc, axes);
      doc.json.extras = { ...(doc.json.extras ?? {}), gltfCts: { writer: w.id, trigger: axes.trigger, value: axes.value, time: w.time ?? null, cells: records } };
      usedBy.set(doc, [...used].sort());
    },
    mutants
  };
  if (custom) return module;
  PLANS.set(def.id, { def, probes, plan, writers });
  return widened ? replaceFeature(module) : registerFeature(module);
}

let widened = false;
/**
 * The nightly run: re-plan EVERY matrix module with every valid trigger / value class of every writer (the prebuilt modules run the interactivity writers' first trigger and the
 * typical value only outside the `fullAxes` families, to bound the render cost of every push). Test names and `sheet` numbers change (they index the permutations); call it
 * before anything reads the registry, in the process that renders (`pnpm render --matrix-axes all`) and the one that merges its reports (`pnpm render:merge --matrix-axes all`).
 */
export function widenMatrixAxes(): void {
  if (widened) return;
  widened = true;
  for (const def of FAMILIES) defineFamily(def);
}

export interface MatrixSelection {
  /** Probe ids of the family (the rows of its grid). */
  probes: string[];
  writer: string;
  trigger: string;
  value: string;
}

/** An unregistered module over the selected probes of a family and ONE (writer, trigger, value): the cells it can drive, packed into sheets exactly like the prebuilt modules (`sheet` axis). Throws with the reason when no selected probe is valid. */
export function customMatrixModule(familyId: string, sel: MatrixSelection): FeatureModule {
  const def = FAMILIES.find((f) => f.id === familyId);
  if (!def) throw new Error(`unknown matrix family "${familyId}" (${FAMILIES.map((f) => f.id).join(", ")})`);
  const all = familyProbes(def);
  const chosen = sel.probes.map((id) => all.find((p) => p.id === id) ?? (() => { throw new Error(`unknown probe "${id}" in ${familyId}`); })());
  const w = WRITERS.find((x) => x.id === sel.writer);
  if (!w) throw new Error(`unknown writer "${sel.writer}" (${WRITERS.map((x) => x.id).join(", ")})`);
  const axes = { trigger: sel.trigger as WriterAxes["trigger"], value: sel.value as WriterAxes["value"] };
  if (!w.triggers.includes(axes.trigger) || !w.values.includes(axes.value)) throw new Error(`${w.id} supports trigger ${w.triggers.join("/")} and value ${w.values.join("/")}, not ${sel.trigger} / ${sel.value}`);
  const valid = chosen.filter((p) => w.valid(p, axes) === true);
  if (!valid.length) throw new Error(`${w.id} (${sel.trigger}, ${sel.value}) can drive none of the selected probes: ${chosen.map((p) => `${p.id}: ${w.valid(p, axes)}`).join("; ")}`);
  return defineFamily(def, { probes: valid });
}

/** The scripted clicks of a select-trigger sheet: viewport pixels (the `pixelWidth` render of an asset with these bounds) of every clicked cell's button. */
function clickScript(bounds: import("../../oracle/types").Box, clicks: { t: number; cell: number }[], n: number): InputEvent[] {
  const cam = fitCamera(bounds);
  const size = imageSize(cam, 1500);
  return clicks.map(({ t, cell }): InputEvent => {
    const [cx, cy] = tileCenter(cell, n);
    const [u, v] = projectPoint(cam, size, cx + BUTTON.dx, cy + BUTTON.dy);
    return { t, kind: "click", x: Math.round(u), y: Math.round(v) };
  });
}

export const matrixModules: FeatureModule[] = FAMILIES.map((def) => defineFamily(def));
