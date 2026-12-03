/**
 * Extension catalogue generator. Reads a clone of KhronosGroup/glTF (NOT vendored: the KHR extension schemas and
 * specs are under the proprietary Khronos Specification Copyright) and writes the DERIVED catalogue
 * src/coverage/ext-catalogue.json: ids, areas, kinds, required/default, extension status, short schema titles, and for
 * KHR_interactivity the node / overload / configuration / socket inventory and the Object Model pointer templates.
 * No descriptions or spec prose are copied.
 *
 *   tsx scripts/gen-ext-catalogue.ts                  regenerate from the default clone (env GLTF_REPO or the path below)
 *   tsx scripts/gen-ext-catalogue.ts --schemas DIR    DIR = root of a KhronosGroup/glTF clone
 *   tsx scripts/gen-ext-catalogue.ts --check          without a clone: JSON is well-formed and self-consistent;
 *                                                     with one: also fail if it drifted from the schemas
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtStatus, SpecItem } from "../src/coverage/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EXT_CATALOGUE_PATH = path.join(ROOT, "src/coverage/ext-catalogue.json");
export const DEFAULT_GLTF_REPO = process.env.GLTF_REPO ?? "/tmp/claude-1000/-home-rudybear-sources-gltf-interactivity/b317d124-a06f-4c7b-9db2-6fe85691754c/scratchpad/khr/gltf";
export const REPO_URL = "https://github.com/KhronosGroup/glTF";
const EXT_DIR = "extensions/2.0/Khronos";
const INTERACTIVITY = "KHR_interactivity";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Broad category of an extension (item `area`). */
const EXT_AREA: Record<string, string> = {
  KHR_animation_pointer: "Animation",
  KHR_draco_mesh_compression: "Compression & quantization", KHR_meshopt_compression: "Compression & quantization", KHR_mesh_quantization: "Compression & quantization",
  KHR_gaussian_splatting: "Gaussian splatting", KHR_lights_punctual: "Lights",
  KHR_node_hoverability: "Nodes", KHR_node_selectability: "Nodes", KHR_node_visibility: "Nodes",
  KHR_texture_basisu: "Textures", KHR_texture_transform: "Textures", KHR_xmp_json_ld: "Metadata", [INTERACTIVITY]: "Interactivity"
};
const areaOfExt = (id: string): string => EXT_AREA[id] ?? "Materials";

export interface ExtRecord {
  id: string;
  status: ExtStatus;
  area: string;
  /** README.md or Specification.adoc, relative to the clone root. */
  spec: string;
  /** Where the status was read: the registry list / table, or the extension's own README. */
  statusSource: "registry" | "extension README";
  /** glTF objects the extension attaches to, from its schema file names (glTF, node, material, textureInfo, ...). */
  attachesTo: string[];
  schemas: string[];
}

export interface NodeTable {
  /** Overload keys this table defines (float, float2, ..., int, bool, ...); absent for a node with a single concrete signature. */
  overloads?: string[];
  config: string[];
  flowIn: string[];
  flowOut: string[];
  valueIn: string[];
  valueOut: string[];
  line: number;
}
export interface NodeRecord {
  op: string;
  category: string;
  title: string;
  line: number;
  tables: NodeTable[];
}

export interface ExtCatalogue {
  _doc: string;
  source: { repo: string; commit: string; path: string; inputsHash: string; inputFiles: number };
  extensions: ExtRecord[];
  interactivity: { spec: string; nodes: NodeRecord[] };
  items: SpecItem[];
}

const read = (p: string) => fs.readFileSync(p, "utf8");
const lineOf = (text: string, idx: number) => text.slice(0, idx).split("\n").length;

// ---------------------------------------------------------------- registry (status)
export function parseRegistry(readme: string): { ratified: string[]; rc: string[] } {
  const ratified = [...readme.matchAll(/^\* \[(KHR_[A-Za-z0-9_]+)\]\(/gm)].map((m) => m[1]);
  const rc = [...readme.matchAll(/^\|\s*(KHR_[A-Za-z0-9_]+)\s*\|\s*Release Candidate\s*\|/gm)].map((m) => m[1]);
  return { ratified, rc };
}

// ---------------------------------------------------------------- JSON schema walker
const SKIP_PROPS = new Set(["name", "extensions", "extras"]);
/** `material.KHR_x.schema.json` and friends are the extension's payload object: ids carry no file prefix. */
const PAYLOAD = /^(glTF|node|material|mesh\.primitive|texture|textureInfo|buffer|bufferView|animation\.channel\.target)\.KHR_[A-Za-z0-9_]+\.schema\.json$|^KHR_[A-Za-z0-9_]+\.schema\.json$/;

export function schemaItems(ext: string, dir: string, status: ExtStatus): { items: SpecItem[]; attachesTo: string[]; files: string[] } {
  const area = areaOfExt(ext);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".schema.json")).sort() : [];
  const items: SpecItem[] = [];
  const attachesTo: string[] = [];
  for (const file of files) {
    const s: J = JSON.parse(read(path.join(dir, file)));
    const payload = PAYLOAD.test(file);
    if (payload) attachesTo.push(file.replace(/\.KHR_.*$/, "").replace(/^KHR_.*$/, "glTF"));
    const prefix = payload ? "" : file.replace(".schema.json", "");
    const walk = (node: J, pre: string): void => {
      const required = new Set<string>(node.required ?? []);
      for (const [prop, def] of Object.entries<J>(node.properties ?? {})) {
        if (SKIP_PROPS.has(prop)) continue;
        const id = `${pre}${pre ? "." : ""}${prop}`;
        let itemsDef: J | undefined = def.items;
        if (itemsDef?.$ref?.startsWith("#/definitions/")) itemsDef = s.definitions?.[itemsDef.$ref.slice("#/definitions/".length)];
        const inlineObject = def.type === "array" && itemsDef && !itemsDef.$ref && (itemsDef.properties || itemsDef.type === "object" || itemsDef.allOf) ? itemsDef : undefined;
        const refArray = def.type === "array" && itemsDef?.$ref && itemsDef.$ref !== "glTFid.schema.json";
        if (refArray) continue; // container of child objects: their own schema carries the information
        const base: SpecItem = {
          id: `${ext}/${id}`, extension: ext, extStatus: status, area, schema: file, title: def.title ?? prop, kind: "property",
          ...(required.has(prop) ? { required: true as const } : {}), ...(def.default !== undefined ? { default: def.default } : {})
        };
        if (inlineObject && inlineObject.properties) {
          items.push({ ...base, testable: false, note: "container of inline objects; see its members" });
          walk(inlineObject, id);
          continue;
        }
        items.push(base);
        const alts: unknown[] = [];
        for (const alt of [...(def.anyOf ?? []), ...(def.oneOf ?? [])]) {
          if (alt.const !== undefined) alts.push(alt.const);
          else if (Array.isArray(alt.enum) && alt.enum.length === 1) alts.push(alt.enum[0]);
        }
        if (Array.isArray(def.enum)) alts.push(...def.enum);
        for (const v of alts) items.push({ id: `${ext}/${id}=${String(v)}`, extension: ext, extStatus: status, area, schema: file, title: `${prop}: ${String(v)}`, kind: "enum" });
        if (def.type === "object" && def.properties) walk(def, id);
      }
    };
    walk(s, prefix);
  }
  return { items, attachesTo: [...new Set(attachesTo)].sort(), files };
}

// ---------------------------------------------------------------- KHR_interactivity specification.adoc
const VALUE_TYPES = ["bool", "int", "float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "ref"];
const FLOAT_N = ["float", "float2", "float3", "float4"];
const FLOAT_NXN = ["float2x2", "float3x3", "float4x4"];
/** Ops whose `T` is a free choice among the value types (a type overload per value type). */
const GENERIC_OPS = new Set(["math/select", "math/switch"]);
const SECTION_LABELS = ["Configuration", "Input flow sockets", "Input value sockets", "Output flow sockets", "Output value sockets"] as const;
type SectionLabel = (typeof SECTION_LABELS)[number];

const MATH_AREAS: Record<string, string> = {
  Constants: "Math: constants", "Arithmetic Operations": "Math: arithmetic", "Comparison Operations": "Math: comparison", "Special Operations": "Math: special",
  "Angle and Trigonometry Operations": "Math: trigonometry", "Hyperbolic Operations": "Math: hyperbolic", "Exponential Operations": "Math: exponential",
  "Vector Operations": "Math: vector", "Matrix Operations": "Math: matrix", "Quaternion Operations": "Math: quaternion", "Swizzle Operations": "Math: swizzle",
  "Integer Arithmetic Operations": "Math: integer", "Integer Comparison Operations": "Math: integer", "Integer Bitwise Operations": "Math: integer",
  "Boolean Arithmetic Operations": "Math: boolean", "Color Model Conversion Operations": "Math: color"
};
const DOMAIN_AREA: Record<string, string> = { flow: "Flow", variable: "Variables", pointer: "Pointers", animation: "Animation", event: "Events", debug: "Debug", type: "Type conversion", ref: "References" };

function tableToNode(lines: string[], startLine: number): { op: string; table: NodeTable } | undefined {
  // join continuation lines
  const rows: string[] = [];
  for (const raw of lines) {
    if (/^\s*(\.\d+\+)?[a-z]{0,2}\|/.test(raw) && !/^\s+\|/.test(raw)) rows.push(raw.trim());
    else if (rows.length) rows[rows.length - 1] += ` ${raw.trim()}`;
  }
  let op = "";
  let section: SectionLabel | undefined;
  const t: NodeTable = { config: [], flowIn: [], flowOut: [], valueIn: [], valueOut: [], line: startLine };
  for (const row of rows) {
    const body = row.replace(/^(\.\d+\+)?[a-z]{0,2}\|\s*/, "");
    const cells = body.split(/\s*\|\s*/).map((c) => c.trim());
    const c0 = cells[0].replace(/\s*\|$/, "");
    if (c0 === "Operation") { op = (cells[1] ?? "").replace(/`/g, ""); continue; }
    let entry: string | undefined = cells[0];
    if ((SECTION_LABELS as readonly string[]).includes(c0)) { section = c0 as SectionLabel; entry = cells[1]; }
    if (!section || entry === undefined) continue;
    const ticks = [...entry.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
    for (const tick of ticks) {
      switch (section) {
        case "Configuration": t.config.push(tick); break;
        case "Input flow sockets": t.flowIn.push(tick); break;
        case "Output flow sockets": t.flowOut.push(tick); break;
        case "Input value sockets": t.valueIn.push(tick); break;
        case "Output value sockets": t.valueOut.push(tick); break;
      }
    }
  }
  return op ? { op, table: t } : undefined;
}

const typeOf = (sock: string) => sock.split(/\s+/)[0];
function instantiations(t: NodeTable, op: string): string[] | undefined {
  const types = [...t.valueIn, ...t.valueOut].map(typeOf);
  const n = types.includes("floatN"), nxn = types.includes("floatNxN");
  if (n || nxn) return [...(n ? FLOAT_N : []), ...(nxn ? FLOAT_NXN : [])];
  if (GENERIC_OPS.has(op) && types.includes("T")) return VALUE_TYPES;
  return undefined;
}

export function parseInteractivity(adoc: string): NodeRecord[] {
  const lines = adoc.split("\n");
  const nodes = new Map<string, NodeRecord>();
  let h3 = "", h4 = "", h5 = "";
  const from = Math.max(0, lines.findIndex((l) => /^= Functional Specification/.test(l)));
  const to = lines.findIndex((l) => /^== Extending glTF Object Model/.test(l));
  for (let i = from; i < (to < 0 ? lines.length : to); i++) {
    const l = lines[i];
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^=== (.+)/))) { h3 = m[1].trim(); h4 = ""; h5 = ""; }
    else if ((m = l.match(/^==== (.+)/))) { h4 = m[1].trim(); h5 = ""; }
    else if ((m = l.match(/^===== (.+)/))) h5 = m[1].trim();
    if (l.trim() !== "|===" || !/^\[cols=/.test(lines[i - 1] ?? "")) continue;
    // collect table body to the closing fence
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== "|===") j++;
    const parsed = tableToNode(lines.slice(i + 1, j), i + 2);
    if (parsed) {
      const { op, table } = parsed;
      let rec = nodes.get(op);
      if (!rec) {
        const domain = op.split("/")[0];
        const category = domain === "math" ? (MATH_AREAS[h4] ?? "Math: other") : (DOMAIN_AREA[domain] ?? domain);
        nodes.set(op, (rec = { op, category, title: h5 || op, line: i + 2, tables: [] }));
      }
      rec.tables.push(table);
    }
    i = j;
  }
  // overload keys
  for (const rec of nodes.values()) {
    const multi = rec.tables.length > 1;
    const seen = new Set<string>();
    for (const t of rec.tables) {
      let keys = instantiations(t, rec.op);
      if (!keys && multi) keys = [typeOf(t.valueIn[0] ?? t.valueOut[0] ?? "")].filter(Boolean);
      if (keys) {
        for (const k of keys) if (seen.has(k)) throw new Error(`${rec.op}: duplicate overload ${k}`);
        keys.forEach((k) => seen.add(k));
        t.overloads = keys;
      }
    }
  }
  return [...nodes.values()];
}

// ---------------------------------------------------------------- Object Model pointer templates
export interface PointerRow { template: string; type: string; access: "rw" | "ro"; origin: string; line: number }
const ROW = /^\|\s*`(\/[^`]*)`\s*\|\s*`([^`]+)`/;
export function parsePointers(adoc: string, mode: "objectModel" | "interactivity"): PointerRow[] {
  const out: PointerRow[] = [];
  const lines = adoc.split("\n");
  let origin = mode === "interactivity" ? INTERACTIVITY : "core";
  let access: "rw" | "ro" = "rw";
  let start = 0;
  if (mode === "interactivity") start = lines.findIndex((l) => /^== Extending glTF Object Model/.test(l));
  for (let i = Math.max(0, start); i < lines.length; i++) {
    const l = lines[i];
    if (mode === "objectModel") {
      if (/^= Extension Pointers/.test(l)) origin = "";
      const h = l.match(/^== (\S+)\s*$/);
      if (h && origin !== "core") origin = h[1];
    }
    if (/^\| Pointer\b/.test(l)) access = mode === "interactivity" || /Comment/.test(l) ? "ro" : "rw";
    const m = l.match(ROW);
    if (m) out.push({ template: m[1], type: m[2], access, origin: origin || "core", line: i + 1 });
  }
  return out;
}

// ---------------------------------------------------------------- assemble
function gitCommit(dir: string): string {
  try { return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return "unknown"; }
}

function inputFiles(repo: string, exts: string[]): string[] {
  const files = ["extensions/README.md", "specification/2.0/ObjectModel.adoc"];
  for (const e of exts) {
    const d = path.join(EXT_DIR, e);
    for (const spec of ["README.md", "Specification.adoc"]) if (fs.existsSync(path.join(repo, d, spec))) files.push(`${d}/${spec}`);
    const sd = path.join(repo, d, "schema");
    if (fs.existsSync(sd)) for (const f of fs.readdirSync(sd).sort()) if (fs.statSync(path.join(sd, f)).isFile()) files.push(`${d}/schema/${f}`);
  }
  return files;
}

const pointerArea = (origin: string) => (origin === "core" ? "Pointers: core" : origin === INTERACTIVITY ? "Pointers: KHR_interactivity" : "Pointers: extensions");

export function buildExtCatalogue(repo: string, commit = gitCommit(repo)): ExtCatalogue {
  const registry = parseRegistry(read(path.join(repo, "extensions/README.md")));
  const dirs = fs.readdirSync(path.join(repo, EXT_DIR)).filter((d) => d.startsWith("KHR_")).sort();
  const extensions: ExtRecord[] = [];
  const items: SpecItem[] = [];
  for (const id of dirs) {
    const specFile = fs.existsSync(path.join(repo, EXT_DIR, id, "README.md")) ? "README.md" : "Specification.adoc";
    const specPath = `${EXT_DIR}/${id}/${specFile}`;
    let status: ExtStatus | undefined;
    let statusSource: ExtRecord["statusSource"] = "registry";
    if (registry.ratified.includes(id)) status = "ratified";
    else if (registry.rc.includes(id)) status = "rc";
    else {
      statusSource = "extension README";
      const m = read(path.join(repo, specPath)).match(/^## Status\s+([^\n]+)/m);
      if (m && /Ratified/i.test(m[1])) status = "ratified";
      else if (m && /Release Candidate/i.test(m[1])) status = "rc";
    }
    if (!status) continue; // draft / review: out of scope
    const { items: its, attachesTo, files } = schemaItems(id, path.join(repo, EXT_DIR, id, "schema"), status);
    items.push(...its);
    extensions.push({ id, status, area: areaOfExt(id), spec: specPath, statusSource, attachesTo, schemas: files });
  }

  // KHR_interactivity: nodes, overloads, configurations, pointers
  const iAdoc = read(path.join(repo, EXT_DIR, INTERACTIVITY, "Specification.adoc"));
  const nodes = parseInteractivity(iAdoc);
  const mk = (it: Partial<SpecItem> & Pick<SpecItem, "id" | "area" | "title" | "kind" | "schema">): SpecItem => ({ extension: INTERACTIVITY, extStatus: "ratified", ...it });
  const specRef = (line: number) => `spec: Specification.adoc l.${line}`;
  for (const n of nodes) {
    const nodeId = `${INTERACTIVITY}/node:${n.op}`;
    items.push(mk({ id: nodeId, area: n.category, title: n.title, kind: "node", schema: specRef(n.line), meta: { op: n.op, category: n.category },
      ...(n.op === "debug/log" ? { testable: false as const, note: "the message goes to an implementation-defined sink, so a render cannot show it" } : {}) }));
    for (const t of n.tables) for (const k of t.overloads ?? [])
      items.push(mk({ id: `${nodeId}#${k}`, area: n.category, title: `${n.op} on ${k}`, kind: "overload", schema: specRef(t.line), meta: { op: n.op, type: k } }));
    const cfg = new Map<string, string>();
    for (const t of n.tables) for (const c of t.config) cfg.set(c.split(/\s+/)[1] ?? c, c.split(/\s+/)[0]);
    for (const [name, type] of cfg)
      items.push(mk({ id: `${nodeId}.config:${name}`, area: n.category, title: `${n.op} configuration ${name} (${type})`, kind: "config", schema: specRef(n.line), meta: { op: n.op, type } }));
  }
  const pointers = [
    ...parsePointers(read(path.join(repo, "specification/2.0/ObjectModel.adoc")), "objectModel").filter((p) => p.origin === "core" || p.origin.startsWith("KHR_")),
    ...parsePointers(iAdoc, "interactivity")
  ];
  const seenPtr = new Set<string>();
  for (const p of pointers) {
    const id = `${INTERACTIVITY}/pointer:${p.template}`;
    if (seenPtr.has(id)) continue;
    seenPtr.add(id);
    const file = p.origin === INTERACTIVITY ? "Specification.adoc" : "ObjectModel.adoc";
    items.push(mk({
      id, area: pointerArea(p.origin), title: `${p.template} (${p.type}, ${p.access === "rw" ? "mutable" : "read-only"}${p.origin === "core" ? "" : `, ${p.origin}`})`,
      kind: "pointer", schema: `spec: ${file} l.${p.line}`, meta: { template: p.template, valueType: p.type, access: p.access, origin: p.origin }
    }));
  }
  extensions.find((e) => e.id === INTERACTIVITY)!.attachesTo = ["glTF"];

  const inputs = inputFiles(repo, dirs);
  const h = createHash("sha256");
  for (const f of inputs) h.update(f).update("\0").update(read(path.join(repo, f))).update("\0");
  items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    _doc: "Generated by scripts/gen-ext-catalogue.ts from a clone of KhronosGroup/glTF (not vendored: Khronos Specification Copyright). Ids, kinds and short names only; no spec prose. `pnpm ext:catalogue` regenerates, `--check` verifies.",
    source: { repo: REPO_URL, commit, path: EXT_DIR, inputsHash: h.digest("hex"), inputFiles: inputs.length },
    extensions, interactivity: { spec: `${EXT_DIR}/${INTERACTIVITY}/Specification.adoc`, nodes }, items
  };
}

export const extCatalogueText = (repo: string, commit?: string): string => JSON.stringify(buildExtCatalogue(repo, commit), null, 1) + "\n";

/** Well-formedness and self-consistency of a (committed) catalogue; needs no schemas. Returns problems. */
export function selfCheck(c: ExtCatalogue): string[] {
  const bad: string[] = [];
  const ids = new Set<string>();
  const exts = new Set(c.extensions.map((e) => e.id));
  if (!/^[0-9a-f]{40}$/.test(c.source.commit)) bad.push(`source.commit is not a git sha: ${c.source.commit}`);
  if (!/^[0-9a-f]{64}$/.test(c.source.inputsHash)) bad.push("source.inputsHash is not a sha256");
  for (const e of c.extensions) if (e.status !== "ratified" && e.status !== "rc") bad.push(`${e.id}: bad status ${e.status}`);
  for (const it of c.items) {
    if (ids.has(it.id)) bad.push(`duplicate id ${it.id}`);
    ids.add(it.id);
    const [ext, rest] = [it.id.slice(0, it.id.indexOf("/")), it.id.slice(it.id.indexOf("/") + 1)];
    if (!exts.has(ext) || it.extension !== ext) bad.push(`${it.id}: extension ${it.extension} / id prefix ${ext} not in the extension list`);
    if (!rest) bad.push(`${it.id}: empty path`);
    if (!it.area || !it.title || !it.kind) bad.push(`${it.id}: missing area / title / kind`);
    if (it.kind === "enum" && !ids.has(it.id.slice(0, it.id.indexOf("=")))) { /* sorted order: parent id sorts before "=" children */ }
  }
  for (const it of c.items) {
    if (it.kind === "enum" && !ids.has(it.id.slice(0, it.id.indexOf("=")))) bad.push(`${it.id}: enum without its property`);
    if (it.kind === "overload" && !ids.has(it.id.slice(0, it.id.indexOf("#")))) bad.push(`${it.id}: overload without its node`);
    if (it.kind === "config" && !ids.has(it.id.slice(0, it.id.indexOf(".config:")))) bad.push(`${it.id}: config without its node`);
  }
  const ops = new Set(c.interactivity.nodes.map((n) => n.op));
  if (ops.size !== c.interactivity.nodes.length) bad.push("duplicate node op");
  for (const n of c.interactivity.nodes) if (!ids.has(`${INTERACTIVITY}/node:${n.op}`)) bad.push(`node ${n.op} has no item`);
  return bad;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2);
  const si = argv.indexOf("--schemas");
  const repo = path.resolve(si >= 0 ? argv[si + 1] : DEFAULT_GLTF_REPO);
  const have = fs.existsSync(EXT_CATALOGUE_PATH) ? read(EXT_CATALOGUE_PATH) : "";
  const haveRepo = fs.existsSync(path.join(repo, "extensions/README.md"));
  if (argv.includes("--check")) {
    const problems = have ? selfCheck(JSON.parse(have) as ExtCatalogue) : ["src/coverage/ext-catalogue.json is missing"];
    if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
    if (!haveRepo) console.log("src/coverage/ext-catalogue.json is well-formed and self-consistent (no glTF clone available: drift not checked)");
    else if (extCatalogueText(repo) !== have) { console.error("src/coverage/ext-catalogue.json drifted from the schemas: run `pnpm ext:catalogue`"); process.exit(1); }
    else console.log("src/coverage/ext-catalogue.json is up to date with the schemas");
  } else {
    if (!haveRepo) { console.error(`no glTF clone at ${repo}; pass --schemas DIR`); process.exit(1); }
    const text = extCatalogueText(repo);
    fs.writeFileSync(EXT_CATALOGUE_PATH, text);
    const c = JSON.parse(text) as ExtCatalogue;
    console.log(`wrote ${path.relative(ROOT, EXT_CATALOGUE_PATH)}: ${c.extensions.length} extensions, ${c.items.length} items, ${c.interactivity.nodes.length} interactivity nodes`);
  }
}
