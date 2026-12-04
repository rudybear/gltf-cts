/**
 * Spec catalogue generator: walks the official glTF 2.0 JSON schemas (vendored in third_party/gltf-2.0-schema,
 * KhronosGroup/glTF commit in the COMMIT file there) and writes src/coverage/spec-2.0.json.
 *
 *   tsx scripts/gen-spec-catalogue.ts            write the JSON
 *   tsx scripts/gen-spec-catalogue.ts --check    exit 1 if the committed JSON differs from the schemas
 *   --schema-dir DIR                             read another copy of specification/2.0/schema (and DIR/../../../COMMIT is not used)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Area, SpecItem } from "../src/coverage/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_SCHEMA_DIR = path.join(ROOT, "third_party/gltf-2.0-schema");
export const CATALOGUE_PATH = path.join(ROOT, "src/coverage/spec-2.0.json");

const SKIP_FILES = new Set(["glTFProperty", "glTFChildOfRootProperty", "glTFid", "extensions", "extras", "glTF"]);
const SKIP_PROPS = new Set(["name", "extensions", "extras"]);
const MODE_NAMES: Record<number, string> = { 0: "POINTS", 1: "LINES", 2: "LINE_LOOP", 3: "LINE_STRIP", 4: "TRIANGLES", 5: "TRIANGLE_STRIP", 6: "TRIANGLE_FAN" };

function areaOf(id: string): Area {
  const over: Record<string, Area> = {
    "node.skin": "Skins", "node.camera": "Cameras", "node.weights": "Morph targets", "node.mesh": "Meshes & Primitives",
    "mesh.weights": "Morph targets", "mesh.primitive.targets": "Morph targets", "glTF.scene": "Scenes & Nodes",
    "glTF.extensionsUsed": "Extensions/Extras", "glTF.extensionsRequired": "Extensions/Extras", "glTF.asset": "Asset",
    "mesh.primitive.material": "Materials"
  };
  if (over[id]) return over[id];
  if (id.startsWith("mesh.primitive.targets=")) return "Morph targets";
  if (id === "mesh.primitive.attributes=JOINTS_0" || id === "mesh.primitive.attributes=WEIGHTS_0") return "Skins";
  const head = id.split(".")[0];
  switch (head) {
    case "asset": return "Asset";
    case "scene": case "node": return "Scenes & Nodes";
    case "mesh": return "Meshes & Primitives";
    case "accessor": case "buffer": case "bufferView": return "Accessors & Buffers";
    case "material": return id.startsWith("material.textureInfo") ? "Textures/Images/Samplers" : "Materials";
    case "texture": case "image": case "sampler": return "Textures/Images/Samplers";
    case "skin": return "Skins";
    case "animation": return "Animations";
    case "camera": return "Cameras";
    default: return "Extensions/Extras";
  }
}

/** Items the schemas cannot express (attribute semantics are spec prose) or that carry no visible effect. */
const UNTESTABLE: Record<string, string> = {
  "asset.copyright": "metadata only, no rendering effect",
  "asset.generator": "metadata only, no rendering effect",
  "accessor.min": "bounds hint; a renderer need not read it",
  "accessor.max": "bounds hint; a renderer need not read it",
  "glTF.asset": "required bookkeeping object: its only rendering-relevant member is asset.version (see there)",
  "bufferView.target": "optional hint (GPU buffer binding); the spec lets viewers ignore it and every asset must render without it",
  "bufferView.target=34962": "optional hint (ARRAY_BUFFER); see bufferView.target",
  "bufferView.target=34963": "optional hint (ELEMENT_ARRAY_BUFFER); see bufferView.target",
  "accessor.type=MAT2": "no consumer: no core attribute semantic (Specification.adoc l.1664-1680), skin inverseBindMatrices (MAT4) or animation output uses MAT2; it can only carry an application-specific _ATTRIBUTE (l.1650) that a viewer ignores. The padded element size (l.1285-1296) is exercised as a load test by accessor.matrix",
  "accessor.type=MAT3": "no consumer: no core attribute semantic (Specification.adoc l.1664-1680), skin inverseBindMatrices (MAT4) or animation output uses MAT3; it can only carry an application-specific _ATTRIBUTE (l.1650) that a viewer ignores. The padded element size (l.1285-1296) is exercised as a load test by accessor.matrix",
  "glTFProperty.extras": "application-specific data, not visually testable"
};
const ATTRIBUTES = ["POSITION", "NORMAL", "TANGENT", "TEXCOORD_0", "TEXCOORD_1", "COLOR_0", "JOINTS_0", "WEIGHTS_0"];
const TARGET_ATTRIBUTES = ["POSITION", "NORMAL", "TANGENT", "TEXCOORD_0", "COLOR_0"];

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function buildCatalogue(schemaDir: string): { items: SpecItem[]; files: string[] } {
  const files = fs.readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json")).sort();
  const items: SpecItem[] = [];
  const add = (it: Omit<SpecItem, "area"> & { area?: Area }) => {
    const item: SpecItem = { ...it, area: it.area ?? areaOf(it.id) } as SpecItem;
    if (UNTESTABLE[item.id]) {
      item.testable = false;
      item.note = UNTESTABLE[item.id];
    }
    items.push(item);
  };
  const walk = (file: string) => {
    const base = file.replace(".schema.json", "");
    if (SKIP_FILES.has(base) && base !== "glTF") return;
    const s: J = JSON.parse(fs.readFileSync(path.join(schemaDir, file), "utf8"));
    const required = new Set<string>(s.required ?? []);
    for (const [prop, def] of Object.entries<J>(s.properties ?? {})) {
      if (SKIP_PROPS.has(prop)) continue;
      // containers of child objects (glTF.meshes, mesh.primitives, ...) carry no information of their own
      const itemsRef: string | undefined = def.items?.$ref;
      if (def.type === "array" && itemsRef && itemsRef !== "glTFid.schema.json") continue;
      const id = `${base}.${prop}`;
      add({
        id, schema: file, title: def.title ?? prop, kind: "property",
        ...(required.has(prop) ? { required: true as const } : {}),
        ...(def.default !== undefined ? { default: def.default } : {})
      });
      for (const alt of def.anyOf ?? []) {
        if (alt.const === undefined) continue; // "custom" open-ended alternatives
        const name = id === "mesh.primitive.mode" ? MODE_NAMES[alt.const as number] : String(alt.const);
        add({ id: `${id}=${name}`, schema: file, title: `${def.title ?? prop}: ${alt.title ?? name}`, kind: "enum" });
      }
    }
    if (base === "mesh.primitive") {
      for (const a of ATTRIBUTES) add({ id: `mesh.primitive.attributes=${a}`, schema: "spec text (mesh.primitive attributes)", title: `Attribute semantic ${a}`, kind: "enum" });
      for (const a of TARGET_ATTRIBUTES) add({ id: `mesh.primitive.targets=${a}`, schema: "spec text (morph targets)", title: `Morph target attribute ${a}`, kind: "enum" });
    }
  };
  for (const f of files) walk(f);
  items.push(
    { id: "glTFProperty.extensions", area: "Extensions/Extras", schema: "glTFProperty.schema.json", title: "Extensions", kind: "property" },
    { id: "glTFProperty.extras", area: "Extensions/Extras", schema: "glTFProperty.schema.json", title: "Extras", kind: "property", testable: false, note: UNTESTABLE["glTFProperty.extras"] }
  );
  return { items: items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), files };
}

export function catalogueText(schemaDir: string, commit: string): string {
  const { items } = buildCatalogue(schemaDir);
  const doc = {
    _doc: "Generated by scripts/gen-spec-catalogue.ts from the vendored glTF 2.0 JSON schemas; do not edit. `pnpm spec:catalogue` regenerates, `--check` verifies.",
    source: { repo: "https://github.com/KhronosGroup/glTF", commit, path: "specification/2.0/schema" },
    items
  };
  return JSON.stringify(doc, null, 1) + "\n";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2);
  const di = argv.indexOf("--schema-dir");
  const dir = path.resolve(di >= 0 ? argv[di + 1] : DEFAULT_SCHEMA_DIR);
  const commitFile = path.join(DEFAULT_SCHEMA_DIR, "COMMIT");
  const commit = fs.readFileSync(commitFile, "utf8").trim();
  const text = catalogueText(dir, commit);
  if (argv.includes("--check")) {
    const have = fs.existsSync(CATALOGUE_PATH) ? fs.readFileSync(CATALOGUE_PATH, "utf8") : "";
    if (have !== text) {
      console.error("src/coverage/spec-2.0.json is stale: run `pnpm spec:catalogue`");
      process.exit(1);
    }
    console.log("src/coverage/spec-2.0.json is up to date");
  } else {
    fs.writeFileSync(CATALOGUE_PATH, text);
    console.log(`wrote ${path.relative(ROOT, CATALOGUE_PATH)}: ${JSON.parse(text).items.length} items`);
  }
}
