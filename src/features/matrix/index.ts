/**
 * The property x writer matrix (docs/plans/property-writer-matrix.md, phase P3): `matrix.<family>` modules.
 *
 * A CELL is one (probe, writer) pair: the probe (src/probes) says how one Object Model property is made visible, the writer (src/writers) how its value gets
 * there (static asset, KHR_animation_pointer STEP / LINEAR / CUBICSPLINE / slerp). Cells of one family with a compatible staging (same lighting and the same shared
 * scenery) and the same writer are packed into SHEETS of up to SHEET_CELLS cells, one asset per sheet (the render cost is per asset); a `solo` probe (a camera,
 * which changes the whole view) is a sheet of its own. A sheet is judged at the capture time of its writer (`times` of the manifest entry; every animation writer shares
 * CAPTURE_TIME, a static sheet is one static render).
 *
 * Axes: `writer` and `sheet` (the 1-based, zero-padded index of the sheet among the sheets of that writer); the cells of a sheet are listed in the manifest entry
 * (`cells`, the probe ids). Validity of a (probe, writer) pair is `writer.valid(probe)`: only valid pairs are packed. P4 adds the trigger / value axes on top.
 *
 * Mutants: every writer's mutants (src/writers) become module mutants named `<writer>-<mutant>` (dots replaced by dashes); a mutant rewrites the asset JSON the way a broken
 * viewer reads it, for the cells it applies to (read from `extras.gltfCts.cells`, which every sheet carries).
 *
 * Publishing: `publish: "examples"`: only the first sheet of every writer of a family is part of the prebuilt site (the rest is rendered by CI and generated on demand).
 */
import { addLabelQuad } from "../../cell/cell";
import type { Doc } from "../../builder/doc";
import { probeById, probeFamilies, type Probe, type ProbeStage } from "../../probes";
import { WRITERS, type CellRecord, type Writer } from "../../writers";
import { CAPTURE_TIME, POINTER_EXT } from "../../writers";
import { dropViewDecor } from "../interactivity/ptr/gates";
import { gridSize, tileCenter, TILE_W } from "../interactivity/asset";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";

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
export function packSheets(probes: Probe[], writer: Writer): Sheet[] {
  const valid = probes.filter((p) => writer.valid(p) === true);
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
   * The decoy of this family renders neither green nor red (its mutants are caught, never "red": rendered evidence, see the reason): the coverage matrix then does not count the
   * family's rewrite mutants as red-showing (`Mutant.notRed`).
   */
  notRed?: string;
}

export const FAMILIES: FamilyDef[] = [
  { id: "matrix.node", group: "Matrix_Node", family: "nodes", title: "node translation / rotation / scale / visibility / morph weights" },
  { id: "matrix.material.core", group: "Matrix_Material_Core", family: "material.core", title: "core material factors, normal scale, occlusion strength, emissive strength" },
  { id: "matrix.textureTransform", group: "Matrix_TextureTransform", family: "material.textureTransform", title: "KHR_texture_transform of the core texture slots" },
  { id: "matrix.material.clearcoat", group: "Matrix_Material_Clearcoat", family: "ext.clearcoat", title: "KHR_materials_clearcoat",
    notRed: "the decoy plates of the peak designs under the coat (clearcoatFactor 0, rough coat, coat textures read at the left texel) render dark orange, the tint plus a weak green rough-base lobe ((143, 89, 0) in the Sample Renderer): not green, but never classified red" },
  { id: "matrix.material.iridescence", group: "Matrix_Material_Iridescence", family: "ext.iridescence", title: "KHR_materials_iridescence" },
  { id: "matrix.material.sheen", group: "Matrix_Material_Sheen", family: "ext.sheen", title: "KHR_materials_sheen" },
  { id: "matrix.material.specular", group: "Matrix_Material_Specular", family: "ext.specular", title: "KHR_materials_specular" },
  { id: "matrix.material.ior", group: "Matrix_Material_Ior", family: "ext.ior", title: "KHR_materials_ior" },
  { id: "matrix.material.anisotropy", group: "Matrix_Material_Anisotropy", family: "ext.anisotropy", title: "KHR_materials_anisotropy" },
  { id: "matrix.material.volume", group: "Matrix_Material_Volume", family: "ext.volume", title: "KHR_materials_transmission and KHR_materials_volume" },
  { id: "matrix.material.diffuseTransmission", group: "Matrix_Material_DiffuseTransmission", family: "ext.diffuseTransmission", title: "KHR_materials_diffuse_transmission" },
  { id: "matrix.material.retroreflection", group: "Matrix_Material_Retroreflection", family: "ext.retroreflection", title: "KHR_materials_retroreflection" },
  { id: "matrix.lights", group: "Matrix_Lights", family: "lights", title: "KHR_lights_punctual color / intensity / range / spot cone angles" },
  { id: "matrix.cameras", group: "Matrix_Cameras", family: "cameras", title: "camera projection properties (judged through the asset's camera)" }
];

/** Every sheet of a module, by writer id (only writers that have at least one valid probe in the family). */
export type SheetPlan = Map<string, Sheet[]>;

const wid = (w: Writer) => w.id.replace(/\./g, "-");
const mutantId = (w: Writer, m: { id: string }) => `${wid(w)}-${m.id}`;

/** The extension names a sheet's asset really uses (probe `uses` + the writer's), recorded at build time for `finalize`. */
const usedBy = new WeakMap<Doc, string[]>();

function defineFamily(def: FamilyDef): FeatureModule {
  const probes = probeFamilies()[def.family];
  const plan: SheetPlan = new Map(WRITERS.map((w) => [w.id, packSheets(probes, w)] as [string, Sheet[]]).filter(([, s]) => s.length));
  const writers = WRITERS.filter((w) => plan.has(w.id));
  const maxSheets = Math.max(...[...plan.values()].map((s) => s.length));
  const sheetOf = (p: Params): Sheet => plan.get(String(p.writer))![Number(p.sheet) - 1];
  const writerOf = (p: Params): Writer => writers.find((w) => w.id === p.writer)!;
  const solo = probes.some((p) => p.solo);
  const extUsed = [...new Set([POINTER_EXT, ...probes.flatMap((p) => p.uses)])].sort();
  const anim = writers.filter((w) => w.time !== undefined).map((w) => w.id);

  const mutants: Mutant[] = writers.flatMap((w) =>
    w.mutants.map((m): Mutant => {
      const fake = (pr: Probe): CellRecord => ({ probe: pr.id, pointer: pr.tmpl, V: pr.V, W: pr.W, sig: pr.sig });
      return {
        id: mutantId(w, m),
        description: `${w.id}: ${m.description}`,
        ...(m.covers ? { covers: m.covers } : {}),
        ...(m.notRed || def.notRed ? { notRed: true } : {}),
        mutate: (p) => ({ ...p, writer: `${p.writer}/${m.id}` }),
        appliesTo: (p) => p.writer === w.id && sheetOf(p).probes.some((pr) => m.applies(pr, fake(pr))),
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
    summary: `Property x writer matrix, ${def.title}: every probe of the family (a decoy-W / target-V self-verifying plate, see src/probes) written by every writer that can drive it (${writers.map((w) => w.id).join(", ")}), packed into sheets of up to ${SHEET_CELLS} cells. Animation writers are judged at t = ${CAPTURE_TIME} s; a correct engine shows every plate green.`,
    axes: [
      { name: "writer", values: writers.map((w) => w.id), describe: (v) => writers.find((w) => w.id === v)?.label ?? String(v) },
      { name: "sheet", values: Array.from({ length: maxSheets }, (_, i) => pad2(i)), describe: (v) => `sheet ${v}` }
    ],
    valid: (p) => (plan.get(String(p.writer))?.[Number(p.sheet) - 1] ? true : `${p.writer} has no sheet ${p.sheet} in ${def.id}`),
    oracle: "reveal",
    sheet: false,
    publish: "examples",
    examples: writers.map((w) => ({ writer: w.id, sheet: "01" })),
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
    cellNames: (p) => sheetOf(p).probes.map((pr) => pr.id),
    build(p, cell) {
      const w = writerOf(p);
      const sheet = sheetOf(p);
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
        const staged = w.build(stage, probe);
        records.push({ probe: probe.id, pointer: staged.pointer, V: probe.V, W: probe.W, sig: probe.sig });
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
      doc.json.extras = { ...(doc.json.extras ?? {}), gltfCts: { writer: w.id, time: w.time ?? null, cells: records } };
      usedBy.set(doc, [...used].sort());
    },
    mutants
  };
  return registerFeature(module);
}

export const matrixModules: FeatureModule[] = FAMILIES.map(defineFamily);
