/**
 * Pure generator core (browser-safe: no node:* imports, no filesystem).
 * `generateSuite` -> Map<relPath, bytes> is what the CLI writes and the server serves.
 */
import { FORMATS, type Doc, type Format } from "./builder/doc";
import { composeCell, composeSheet, type AssetResult, type CellSpec } from "./cell/sheet";
import {
  FORMAT_DIRS, groupReadme, mainFile, manifestJson, metadataJson, pad, paramText, testDir, testIndexJson,
  type ManifestEntry, type ManifestMutant
} from "./emit";
import { describeValue, type FeatureModule, type Params } from "./features/types";
import { getFeature, listFeatures } from "./features/registry";
import "./features/index";
import { isPublished } from "./publish";
import { matchesWhere, pairwise, parseWhere, QueryError, validateWhere, validPermutations, type Where } from "./permute";

export type Coverage = "full" | "pairwise";
export type Layout = "cells" | "sheet";

export interface Query {
  /** Feature ids; default all. */
  features?: string[];
  where?: Where;
  coverage?: Coverage;
  /**
   * Coverage of the property x writer matrix modules (`matrix.*`) only, overriding `coverage` for them (the CI render uses pairwise on every push and full nightly, while every
   * other module stays full). With pairwise, the cells a `publish: "examples"` module hosts are always kept: the site's goldens and render report need them.
   */
  matrixCoverage?: Coverage;
  formats?: Format[];
  layouts?: Layout[];
  /** Output-tree paths of rendered screenshots (`Positive/<Group>/<Name>/screenshot/*.png`); READMEs link them when present. */
  screenshots?: ReadonlySet<string>;
}

export interface TestPlan {
  feature: FeatureModule;
  params: Params;
  /** 1-based index among ALL valid permutations of the feature: stable regardless of the query. */
  index: number;
  name: string;
}

const numWidth = (m: FeatureModule): number => Math.max(2, String(validPermutations(m).valid.length).length);
const sameParams = (a: Params, b: Params) => Object.keys(a).every((k) => a[k] === b[k]);

export function sheetName(m: FeatureModule): string {
  return `${m.group}_Sheet`;
}

export function resolveFeatures(ids?: string[]): FeatureModule[] {
  if (!ids || ids.length === 0) return listFeatures();
  // `matrix.*`: every feature whose id starts with the prefix
  return ids.flatMap((id) => {
    if (id.endsWith(".*") && !getFeature(id)) {
      const hit = listFeatures().filter((f) => f.id.startsWith(id.slice(0, -1)));
      if (hit.length) return hit;
    }
    const f = getFeature(id);
    if (!f) throw new QueryError(`unknown feature "${id}"`, { features: listFeatures().map((x) => x.id) });
    return [f];
  });
}

/** A pairwise selection plus the permutations a `publish: "examples"` module hosts (in cartesian order). */
function withExamples(f: FeatureModule, picked: Params[], candidates: Params[]): Params[] {
  if (f.publish !== "examples") return picked;
  const keep = candidates.filter((p) => picked.some((q) => sameParams(p, q)) || isPublished({ featureId: f.id, params: p }));
  return keep;
}

/** Resolve the query to concrete tests (no assets built yet). */
export function planTests(q: Query = {}): TestPlan[] {
  const where = q.where ?? {};
  const features = resolveFeatures(q.features);
  const known = new Set(listFeatures().flatMap((f) => f.axes.map((a) => a.name)));
  for (const axis of Object.keys(where))
    if (!features.some((f) => f.axes.some((a) => a.name === axis)))
      throw new QueryError(`unknown axis "${axis}"`, { axes: [...known] });
  const plans: TestPlan[] = [];
  for (const f of features) {
    const mine: Where = Object.fromEntries(Object.entries(where).filter(([a]) => f.axes.some((x) => x.name === a)));
    // a feature lacking one of the queried axes cannot satisfy the filter
    if (Object.keys(mine).length !== Object.keys(where).length) continue;
    validateWhere(f, mine);
    const all = validPermutations(f).valid;
    const w = numWidth(f);
    const restricted = { axes: f.axes, valid: (p: Params) => (matchesWhere(p, mine) ? (f.valid ? f.valid(p) : true) : "filtered by --where") as true | string };
    const cov = f.id.startsWith("matrix.") ? q.matrixCoverage ?? q.coverage : q.coverage;
    const chosen = cov === "pairwise" ? withExamples(f, pairwise(restricted), all.filter((p) => matchesWhere(p, mine))) : all.filter((p) => matchesWhere(p, mine));
    for (const params of chosen) {
      const index = all.findIndex((p) => sameParams(p, params)) + 1;
      plans.push({ feature: f, params, index, name: `${f.group}_${pad(index, w)}` });
    }
  }
  return plans;
}

export function cellSpec(plan: TestPlan): CellSpec {
  const { feature: f, params } = plan;
  return {
    name: f.axes.map((a) => `${a.name}=${describeValue(a, params[a.name])}`).join(","),
    labelLines: [plan.name, ...f.axes.map((a) => `${a.name}=${describeValue(a, params[a.name])}`)],
    ...(f.cellSize ? { size: f.cellSize(params) } : {}),
    build: (cell) => f.build(params, cell),
    ...(f.finalize ? { finalize: (doc: Doc) => f.finalize!(params, doc) } : {})
  };
}
const sceneSpec = (f: FeatureModule) => ({ minVersion: f.minVersion, extensionsUsed: f.extensionsUsed, extensionsRequired: f.extensionsRequired });

export function buildCellAsset(plan: TestPlan): AssetResult {
  return composeCell(cellSpec(plan), sceneSpec(plan.feature));
}
export function buildSheetAsset(f: FeatureModule, plans: TestPlan[]): AssetResult {
  return composeSheet(`${f.group}: ${plans.length} tests`, plans.map(cellSpec), sceneSpec(f));
}

function mutantsFor(f: FeatureModule, params: Params): ManifestMutant[] {
  return (f.mutants ?? [])
    .filter((m) => !m.appliesTo || m.appliesTo(params))
    .map((m) => ({ id: m.id, description: m.description, viewer: m.mutate(params) }))
    .filter((m) => !sameParams(m.viewer, params));
}

export interface Rendered {
  entry: ManifestEntry;
  /** Files relative to the output root. */
  files: Map<string, Uint8Array>;
}

function renderAsset(
  f: FeatureModule, name: string, layout: "cell" | "sheet", params: Params, asset: AssetResult, formats: Format[],
  extra: Partial<ManifestEntry>, emit = true
): Rendered {
  const files = new Map<string, Uint8Array>();
  const entryFiles: ManifestEntry["files"] = {};
  for (const fmt of formats) {
    if (emit) for (const [rel, bytes] of asset.doc.finish(fmt, name)) files.set(`${testDir(f.group, name)}/${fmt}/${rel}`, bytes);
    entryFiles[fmt] = mainFile(f.group, name, fmt);
  }
  const metaRel = `${testDir(f.group, name)}/metadata.json`;
  if (emit && layout === "cell" && f.extraFiles)
    for (const [rel, bytes] of Object.entries(f.extraFiles(params, name, asset.doc))) files.set(rel, bytes);
  if (emit)
    files.set(
      metaRel,
      metadataJson({
        name,
        group: f.group,
        summary: layout === "sheet" ? `${f.summary} Sheet containing every selected permutation.` : `${f.summary} ${paramText(params)}.`
      })
    );
  return {
    files,
    entry: {
      name, group: f.group, featureId: f.id, layout, params, oracle: f.oracle, bounds: asset.bounds, markers: asset.markers,
      ...(layout === "cell" && f.cellNames ? { cells: f.cellNames(params) } : {}),
      ...(layout === "cell" && f.times ? { times: f.times(params) } : {}),
      ...(layout === "cell" && f.variant ? { variant: f.variant(params) } : {}),
      ...(layout === "cell" ? ((i) => (i ? { interactivity: i } : {}))(f.interactivity?.(params, { bounds: asset.bounds })) : {}),
      ...(layout === "cell" && f.pixelWidth ? { pixelWidth: f.pixelWidth } : {}),
      ...(layout === "cell" && f.tags ? { tags: f.tags(params) } : {}),
      mutants: layout === "cell" ? mutantsFor(f, params) : [], files: entryFiles, metadata: metaRel, ...extra
    }
  };
}

const supported = (f: FeatureModule, plans: Params[], formats: Format[]): Format[] =>
  formats.filter((fmt) => !plans.some((p) => f.unsupportedFormats?.(p).includes(fmt)));

const lightingOf = (f: FeatureModule, p: Params): "lit" | "asset" | "env" | "furnace" | undefined => (typeof f.lighting === "function" ? f.lighting(p) : f.lighting);
const lightingExtra = (f: FeatureModule, ps: Params[]): Partial<ManifestEntry> => {
  const first = ps.length ? lightingOf(f, ps[0]) : undefined;
  return {
    ...(first && ps.every((p) => lightingOf(f, p) === first) ? { lighting: first } : {}),
    ...(f.container ? { container: f.container } : {}),
    ...(f.external ? { external: f.external } : {}),
    ...(f.rawJson ? { rawJson: true } : {}),
    ...(f.extensionsUsed?.length ? { extensionsUsed: [...f.extensionsUsed] } : {}),
    ...(f.extensionsRequired?.length ? { extensionsRequired: [...f.extensionsRequired] } : {})
  };
};

export function renderTest(plan: TestPlan, formats: Format[] = FORMATS, emit = true): Rendered {
  const cam = plan.feature.camera?.(plan.params);
  return renderAsset(plan.feature, plan.name, "cell", plan.params, buildCellAsset(plan), supported(plan.feature, [plan.params], formats), { ...(cam ? { assetCamera: cam.assetCamera, viewport: cam.viewport } : {}), ...lightingExtra(plan.feature, [plan.params]) }, emit);
}
export function renderSheet(f: FeatureModule, plans: TestPlan[], formats: Format[] = FORMATS, emit = true): Rendered {
  return renderAsset(f, sheetName(f), "sheet", {}, buildSheetAsset(f, plans), supported(f, plans.map((p) => p.params), formats), { cells: plans.map((p) => cellSpec(p).name), ...lightingExtra(f, plans.map((p) => p.params)) }, emit);
}

export interface Suite {
  files: Map<string, Uint8Array>;
  tests: ManifestEntry[];
}

/** Everything the query asks for, as relPath -> bytes (including READMEs, manifest.json, test-index.json). */
export function generateSuite(q: Query = {}): Suite {
  return suite(q, true);
}

/** Manifest entries only (markers, params, file paths) without encoding any asset bytes. */
export function manifestFor(q: Query = {}): ManifestEntry[] {
  return suite(q, false).tests;
}

export const FORMAT_ALIASES: Record<string, Format> = {
  glb: "glTF-Binary", "glTF-Binary": "glTF-Binary", gltf: "glTF", glTF: "glTF", embedded: "glTF-Embedded", "glTF-Embedded": "glTF-Embedded"
};
export function parseFormats(list: string | undefined): Format[] | undefined {
  if (!list) return undefined;
  return list.split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    const f = FORMAT_ALIASES[s];
    if (!f) throw new QueryError(`unknown format "${s}"`, { formats: Object.keys(FORMAT_ALIASES) });
    return f;
  });
}
export function parseLayouts(list: string | undefined): Layout[] | undefined {
  if (!list) return undefined;
  return list.split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    if (s !== "cells" && s !== "sheet") throw new QueryError(`unknown layout "${s}"`, { layouts: ["cells", "sheet"] });
    return s;
  });
}

/** Build a Query from URL-style parameters (feature, where, coverage, format, layout); used by the CLI and the server. */
export function queryFromParams(get: (k: string) => string[]): Query {
  const cov = get("coverage")[0];
  if (cov && cov !== "full" && cov !== "pairwise") throw new QueryError(`unknown coverage "${cov}"`, { coverage: ["full", "pairwise"] });
  const features = get("feature").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
  return {
    features: features.length ? features : undefined,
    where: parseWhere(get("where")),
    coverage: cov as Coverage | undefined,
    formats: parseFormats(get("format").join(",") || undefined),
    layouts: parseLayouts(get("layout").join(",") || undefined)
  };
}

function suite(q: Query, emit: boolean): Suite {
  const formats = (q.formats?.length ? q.formats : FORMATS).slice().sort((a, b) => FORMAT_DIRS.indexOf(a) - FORMAT_DIRS.indexOf(b));
  const layouts = q.layouts?.length ? q.layouts : (["cells", "sheet"] as Layout[]);
  const plans = planTests(q);
  const files = new Map<string, Uint8Array>();
  const tests: ManifestEntry[] = [];
  const groups = [...new Set(plans.map((p) => p.feature))];
  for (const f of groups) {
    const mine = plans.filter((p) => p.feature === f);
    const rows: ManifestEntry[] = [];
    if (layouts.includes("cells"))
      for (const plan of mine) {
        const r = renderTest(plan, formats, emit);
        for (const [k, v] of r.files) files.set(k, v);
        rows.push(r.entry);
      }
    if (layouts.includes("sheet") && f.sheet !== false) {
      const r = renderSheet(f, mine, formats, emit);
      for (const [k, v] of r.files) files.set(k, v);
      rows.push(r.entry);
    }
    if (emit) files.set(`Positive/${f.group}/README.md`, groupReadme(f.group, f.summary, f.axes.map((a) => a.name), rows, q.screenshots));
    tests.push(...rows);
  }
  if (emit) {
    files.set("manifest.json", manifestJson(tests));
    files.set("test-index.json", testIndexJson(tests));
  }
  return { files, tests };
}

export interface OneResult {
  name: string;
  /** Path of the asset relative to the output root. */
  path: string;
  bytes: Uint8Array;
  /** All files of this test (all given formats), relative to the output root. */
  files: Map<string, Uint8Array>;
  entry: ManifestEntry;
}

/** One permutation by explicit parameters in one format. Throws QueryError (with the constraint reason) when invalid. */
export function generateOne(featureId: string, params: Params, format: Format = "glTF-Binary"): OneResult {
  const f = resolveFeatures([featureId])[0];
  const where: Where = {};
  for (const a of f.axes) {
    if (!(a.name in params)) throw new QueryError(`missing parameter "${a.name}"`, { axes: f.axes.map((x) => ({ name: x.name, values: x.values.map(String) })) });
    where[a.name] = [String(params[a.name])];
  }
  for (const k of Object.keys(params))
    if (!f.axes.some((a) => a.name === k)) throw new QueryError(`unknown axis "${k}" for feature ${f.id}`, { axes: f.axes.map((a) => a.name) });
  validateWhere(f, where);
  const full: Params = {};
  for (const a of f.axes) full[a.name] = a.values.find((v) => String(v) === where[a.name][0])!;
  const ok = f.valid ? f.valid(full) : true;
  if (ok !== true) throw new QueryError("invalid parameter combination", { reason: ok });
  const plan = planTests({ features: [featureId], where, coverage: "full" })[0];
  if (f.unsupportedFormats?.(full).includes(format)) throw new QueryError(`format ${format} cannot carry this permutation`, { unsupported: f.unsupportedFormats(full) });
  const r = renderTest(plan, [format]);
  const path = mainFile(f.group, plan.name, format);
  return { name: plan.name, path, bytes: r.files.get(path)!, files: r.files, entry: r.entry };
}

/** Counts shown by `list` and /api/features. */
export function describeFeature(f: FeatureModule) {
  const { valid, rejected } = validPermutations(f);
  return {
    id: f.id,
    group: f.group,
    summary: f.summary,
    oracle: f.oracle,
    minVersion: f.minVersion ?? "2.0",
    axes: f.axes.map((a) => ({ name: a.name, values: a.values.map(String) })),
    counts: { cartesian: valid.length + rejected.length, full: valid.length, pairwise: pairwise(f).length },
    mutants: (f.mutants ?? []).map((m) => ({ id: m.id, description: m.description }))
  };
}

