import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GLTF_REPO, EXT_CATALOGUE_PATH, extCatalogueText, parseInteractivity, parsePointers, parseRegistry, selfCheck, type ExtCatalogue
} from "../scripts/gen-ext-catalogue";
import {
  EXTENSIONS, EXT_BEHAVIOURS, SECTIONS, buildCoverage, catalogue, coverageMarkdown, coverageProblems, filterReport, sectionOf, SceneBuilder, type FeatureModule
} from "../src";

const cat = JSON.parse(fs.readFileSync(EXT_CATALOGUE_PATH, "utf8")) as ExtCatalogue;
const ids = new Set(catalogue().map((i) => i.id));
const I = "KHR_interactivity";
const fake = (over: Partial<FeatureModule>): FeatureModule => ({ id: "fake", group: "Fake", summary: "", axes: [], oracle: "occlude", build: () => {}, ...over }) as FeatureModule;

describe("extension catalogue (derived, committed, schema-free)", () => {
  it("is well-formed and self-consistent without the Khronos schemas", () => {
    expect(selfCheck(cat)).toEqual([]);
    expect(cat.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(cat.source.inputsHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("does not drift from the schemas when a glTF clone is available", () => {
    if (!fs.existsSync(path.join(DEFAULT_GLTF_REPO, "extensions/README.md"))) return; // CI: no clone, the self-check above is the gate
    const commit = cat.source.commit;
    expect(fs.readFileSync(EXT_CATALOGUE_PATH, "utf8"), "run `pnpm ext:catalogue`").toBe(extCatalogueText(DEFAULT_GLTF_REPO, commit));
  });
  it("lists every ratified and release-candidate KHR extension with its status", () => {
    expect(EXTENSIONS.length).toBe(27);
    const status = Object.fromEntries(EXTENSIONS.map((e) => [e.id, e.status]));
    expect(EXTENSIONS.filter((e) => e.status === "rc").map((e) => e.id).sort()).toEqual(["KHR_materials_diffuse_transmission", "KHR_meshopt_compression"]);
    for (const id of ["KHR_texture_transform", "KHR_lights_punctual", "KHR_materials_clearcoat", "KHR_mesh_quantization", "KHR_interactivity", "KHR_gaussian_splatting"]) expect(status[id], id).toBe("ratified");
    expect(sectionOf({ extension: I })).toBe("interactivity");
    expect(sectionOf({ extension: "KHR_meshopt_compression" })).toBe("rc");
  });
  it("uses the fixed id scheme", () => {
    for (const id of [
      "KHR_texture_transform/offset", "KHR_texture_transform/texCoord", "KHR_materials_clearcoat/clearcoatFactor", "KHR_lights_punctual/light.spot.outerConeAngle",
      "KHR_lights_punctual/light.type=spot", "KHR_materials_variants/mappings.variants", "KHR_materials_volume/attenuationDistance", "KHR_node_visibility/visible",
    ]) expect(ids.has(id), id).toBe(true);
    for (const e of EXTENSIONS) expect(ids.has(`${e.id}/behaviour.${(EXT_BEHAVIOURS.find((b) => b.extension === e.id)!.id.split("behaviour.")[1])}`), e.id).toBe(true);
  });
  it("has behaviours for every extension, with unique ids and README / spec citations", () => {
    const seen = new Set<string>();
    for (const b of EXT_BEHAVIOURS) {
      expect(seen.has(b.id), b.id).toBe(false);
      seen.add(b.id);
      expect(b.id).toMatch(/^KHR_[a-z0-9_]+\/behaviour\.[a-z0-9-]+$/);
      expect(b.extension).toBe(b.id.split("/")[0]);
      expect(b.schema, b.id).toMatch(/^spec: .*l\.\d|^spec: .*\d/);
      expect(EXTENSIONS.some((e) => e.id === b.extension), b.id).toBe(true);
    }
    for (const e of EXTENSIONS) expect(EXT_BEHAVIOURS.filter((b) => b.extension === e.id).length, e.id).toBeGreaterThan(2);
    expect(EXT_BEHAVIOURS.filter((b) => b.extension === I).length).toBeGreaterThanOrEqual(90);
  });
});

describe("KHR_interactivity catalogue", () => {
  const nodes = cat.interactivity.nodes;
  const node = (op: string) => nodes.find((n) => n.op === op)!;
  const items = cat.items.filter((i) => i.extension === I);
  const count = (kind: string) => items.filter((i) => i.kind === kind).length;
  it("enumerates every node type of the specification", () => {
    expect(nodes.length).toBe(135);
    expect(nodes.reduce((n, x) => n + x.tables.length, 0)).toBe(159); // operation tables in the spec (type overloads are separate tables)
    expect(count("node")).toBe(135);
    for (const d of ["math", "flow", "event", "variable", "pointer", "animation", "debug", "type", "ref"]) expect(nodes.some((n) => n.op.startsWith(`${d}/`)), d).toBe(true);
    for (const op of ["math/add", "math/sinh", "math/matDecompose", "math/rgbToOkLCh", "flow/multiGate", "flow/waitAll", "event/onTick", "event/stopPropagation", "variable/interpolate", "pointer/interpolate", "animation/stopAt", "debug/log", "ref/eq", "type/floatToInt"])
      expect(node(op), op).toBeTruthy();
  });
  it("derives overloads for the polymorphic nodes", () => {
    expect(count("overload")).toBe(303);
    const over = (op: string) => items.filter((i) => i.kind === "overload" && i.id.startsWith(`${I}/node:${op}#`)).map((i) => i.id.split("#")[1]).sort();
    expect(over("math/add")).toEqual(["float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "int"].sort());
    expect(over("math/sin")).toEqual(["float", "float2", "float3", "float4"].sort());
    expect(over("math/eq")).toEqual(["float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "int", "bool"].sort());
    expect(over("math/not")).toEqual(["int", "bool"].sort());
    expect(over("math/transform")).toEqual(["float2", "float3", "float4"].sort());
    expect(over("math/matMul")).toEqual(["float2x2", "float3x3", "float4x4"].sort());
    expect(over("math/select")).toEqual(["bool", "int", "float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "ref"].sort());
    expect(over("flow/for")).toEqual([].sort());
    expect(ids.has(`${I}/node:math/add#float3`)).toBe(true);
  });
  it("records configurations, flow and value sockets", () => {
    expect(ids.has(`${I}/node:flow/for.config:initialIndex`)).toBe(true);
    expect(ids.has(`${I}/node:pointer/get.config:pointer`)).toBe(true);
    expect(ids.has(`${I}/node:math/switch.config:cases`)).toBe(true);
    expect(count("config")).toBe(21);
    const f = node("flow/for").tables[0];
    expect(f).toMatchObject({ config: ["int initialIndex"], flowIn: ["in"], flowOut: ["loopBody", "completed"], valueIn: ["int startIndex", "int endIndex"], valueOut: ["int index"] });
    expect(node("pointer/get").tables[0].valueOut).toEqual(["T value", "bool isValid"]);
    expect(node("animation/start").tables[0].flowOut).toEqual(["out", "err", "done"]);
    expect(node("event/onTick").tables[0].valueOut).toEqual(["float timeSinceStart", "float timeSinceLastTick", "ref event"]);
    expect(node("math/E").tables[0].valueOut).toEqual(["float value"]);
  });
  it("lists the Object Model pointer templates a graph can address", () => {
    const ptr = (t: string) => items.find((i) => i.id === `${I}/pointer:${t}`);
    expect(count("pointer")).toBe(164);
    expect(ptr("/nodes/{}/translation")?.meta).toMatchObject({ valueType: "float3", access: "rw", origin: "core" });
    expect(ptr("/nodes/{}/globalMatrix")?.meta).toMatchObject({ access: "ro", valueType: "float4x4" });
    expect(ptr("/extensions/KHR_lights_punctual/lights/{}/spot/innerConeAngle")?.meta).toMatchObject({ origin: "KHR_lights_punctual", access: "rw" });
    expect(ptr("/materials/{}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/rotation")).toBeTruthy();
    expect(ptr("/extensions/KHR_interactivity/asset/extensions/<EXTENSION_NAME>/enabled")?.meta).toMatchObject({ valueType: "bool", access: "ro" });
    expect(ptr("/animations/{}/extensions/KHR_interactivity/virtualPlayhead")).toBeTruthy();
    expect(ptr("/extensions/KHR_interactivity/limits/maxActiveDelays")).toBeTruthy();
  });
});

describe("parsers on synthetic input", () => {
  it("reads the registry", () => {
    const r = parseRegistry("* [KHR_a](x)\n* [EXT_b](y)\n| KHR_c | Release Candidate | [Spec](z) |\n| KHR_d | Review Draft | [PR](p) |\n");
    expect(r).toEqual({ ratified: ["KHR_a"], rc: ["KHR_c"] });
  });
  it("parses an operation table with polymorphic sockets", () => {
    const adoc = ["= Functional Specification", "=== Math", "==== Arithmetic Operations", "===== Addition", "", "[cols=\"1h,1,2\"]", "|===", "| Operation | `math/add` | Addition", ".2+| Input value sockets", "d| `floatN a` or +", "   `floatNxN a` | First", "d| `floatN b` | Second", "| Output value sockets", "| `floatN value` | Sum", "|===", "== Extending glTF Object Model"].join("\n");
    const [n] = parseInteractivity(adoc);
    expect(n.op).toBe("math/add");
    expect(n.tables[0].valueIn).toEqual(["floatN a", "floatNxN a", "floatN b"]);
    expect(n.tables[0].overloads).toEqual(["float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4"]);
  });
  it("parses pointer tables and their access", () => {
    const adoc = ["= Core Pointers", "| Pointer | Type", "| `/a/{}/b` | `float` |", "| Pointer | Type | Comment", "| `/a.length` | `int` | n |", "= Extension Pointers", "== KHR_x", "| Pointer | Type", "| `/m/{}/e/KHR_x/f` | `float2` |", "== EXT_y", "| Pointer | Type", "| `/z` | `bool` |"].join("\n");
    expect(parsePointers(adoc, "objectModel").map((p) => [p.template, p.access, p.origin])).toEqual([["/a/{}/b", "rw", "core"], ["/a.length", "ro", "core"], ["/m/{}/e/KHR_x/f", "rw", "KHR_x"], ["/z", "rw", "EXT_y"]]);
  });
});

describe("coverage engine with extensions", () => {
  it("rejects unknown extension ids and extension modules that do not declare the extension", () => {
    expect(coverageProblems([fake({ covers: ["KHR_texture_transform/nope"], extensionsUsed: ["KHR_texture_transform"] })]).join()).toMatch(/unknown id "KHR_texture_transform\/nope"/);
    expect(coverageProblems([fake({ covers: ["KHR_texture_transform/offset"] })]).join()).toMatch(/does not list KHR_texture_transform in extensionsUsed/);
    expect(coverageProblems([fake({ covers: ["KHR_texture_transform/offset"], extensionsUsed: ["KHR_texture_transform"] })])).toEqual([]);
    expect(coverageProblems([fake({ covers: ["KHR_texture_transform/offset"], extensionsUsed: ["KHR_texture_transform"], extensionsRequired: ["KHR_lights_punctual"] })]).join()).toMatch(/extensionsRequired "KHR_lights_punctual"/);
    expect(coverageProblems([fake({ covers: ["accessor.type"], extensionsUsed: ["KHR_not_a_real_extension"] })]).join()).toMatch(/not a ratified/);
  });
  it("merges core and extensions: items carry extension and status, summaries are per extension", () => {
    const r = buildCoverage();
    expect(r.extensions.length).toBe(27);
    expect(new Set(r.items.map((i) => i.section))).toEqual(new Set(SECTIONS));
    for (const i of r.items) expect(i.extension).toBeTruthy();
    const e = r.extensions.find((x) => x.id === "KHR_texture_transform")!;
    expect(e.status).toBe("ratified");
    expect(e.items).toBe(r.items.filter((i) => i.extension === "KHR_texture_transform").length);
    expect(e.byStatus.covered).toBeGreaterThan(0); // every testable KHR_texture_transform item is covered since ext.textureTransformSlots (it was the one with a gap)
    const sum = SECTIONS.reduce((n, s) => n + r.bySection[s].items, 0);
    expect(sum).toBe(r.items.length);
    expect(r.items.find((i) => i.id === `${I}/node:math/add`)!.children?.length).toBeGreaterThanOrEqual(8); // overloads are children of the node
  });
  it("filters by extension and renders markdown for it", () => {
    const f = filterReport(buildCoverage(), "KHR_lights_punctual");
    expect(f.items.every((i) => i.extension === "KHR_lights_punctual")).toBe(true);
    expect(coverageMarkdown(f)).toContain("KHR_lights_punctual/light.type=spot");
    expect(() => filterReport(buildCoverage(), "KHR_nope")).toThrow(/no coverage items/);
    expect(filterReport(buildCoverage(), "core").items.length).toBeGreaterThan(150);
  });
  it("generated assets list extensionsUsed, and extensionsRequired where the module says so", () => {
    const j = new SceneBuilder({ extensionsUsed: ["KHR_texture_transform"], extensionsRequired: ["KHR_mesh_quantization"] }).doc.json;
    expect(j.extensionsUsed).toEqual(["KHR_texture_transform", "KHR_mesh_quantization"]);
    expect(j.extensionsRequired).toEqual(["KHR_mesh_quantization"]);
    expect(new SceneBuilder().doc.json.extensionsRequired).toBeUndefined();
  });
});
