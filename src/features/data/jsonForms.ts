/**
 * JSON-level cases (audit section B1: G01, G02, G03, G04). The glTF JSON of these assets cannot be written by JSON.stringify or is about how a client treats
 * JSON it did not expect, so they use `Doc.textRewrite` (src/features/data/jsonText.ts) and `FeatureModule.rawJson` (the render harness regenerates the raw
 * text after a mutant's rewrite instead of re-serializing parsed JSON).
 *
 * json.integers       G01  Integer properties MAY be written as `4.0`, `4e0`, `0.4e1`, `4E+0` (Specification.adoc l.477: "stored as decimals with a zero fractional part
 *                          or by using exponent notation"). EVERY integer literal of the asset is respelled (count, componentType, byteOffset, byteLength, mesh, indices, mode,
 *                          scene, node indices...). Oracle occlude: a loader that rejects or drops a primitive shows the red X plate.
 * json.duplicateKeys  G02  Property names SHOULD be unique and clients SHOULD let the lexically LATER value win (l.475). A decoy is written FIRST, the real value LAST: on a node
 *                          (`translation`), on a material (`alphaMode` BLEND with alpha 0 first, OPAQUE last) and on the root (`scene`). Red if the first value wins.
 * json.extras         G03  Unknown properties do not invalidate an asset (l.499) and `extras` may be any JSON type (l.3722): on every kind of object, `extras` as a string, number,
 *                          boolean, null, array and object (the object carries decoy keys that are real glTF property names, so a client that merges extras into its host
 *                          breaks), and an unknown plain property. ("all": every host at once; single hosts for the string and unknown-property kinds.)
 * asset.version       G04  A higher minor `version` still loads (l.400-402: "gracefully ignoring any new features they do not understand"), also with an explicit `minVersion` that
 *                          the client supports. "2.10" > "2.9" (numeric comparison of the minor part, l.668-670).
 * asset.minVersion    G04  A `minVersion` above what the client supports MUST NOT load (l.674: "a minimum version that a client implementation MUST support in order to load the
 *                          asset"); the only visible content is the red X plate, oracle mustRefuse. (Not generated: version 3.0, the SHOULD-level major check l.679-681; the validator
 *                          reports UNKNOWN_ASSET_MAJOR_VERSION as an ERROR, and the asset would not be valid glTF 2.x.)
 */
import { addXPlate, X_LAYER, X_SIZE } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { dropCheckPlate, mutant, standardPlate } from "./common";
import { addInertObjects, ALL_HOSTS, hostObject, type AnyHost } from "./hosts";
import { INT_FORMS, insertDuplicateBefore, respellIntegers, undupKeys, firstDuplicateWins, type IntForm } from "./jsonText";

/* eslint-disable @typescript-eslint/no-explicit-any */

/* ------------------------------------------------------------------ json.integers */
export const jsonIntegers: FeatureModule = registerFeature({
  id: "json.integers",
  group: "Json_Integers",
  summary: "Integer properties written as decimals with a zero fraction or with exponents (4.0, 4e0, 0.4e1, 4E+0): the plate shows the check only if every integer is read.",
  axes: [{ name: "form", values: [...INT_FORMS], describe: (v) => ({ decimal: "4.0", exponent: "4e0", "fraction-exponent": "0.4e1", mixed: "all four, cycling" })[v as IntForm] }],
  oracle: "occlude",
  rawJson: true,
  sheet: false,
  covers: ["behaviour.json-integer-forms", "accessor.count", "accessor.componentType", "mesh.primitive.indices", "mesh.primitive.mode"],
  coverWhere: { "accessor.count": "implicit", "accessor.componentType": "implicit", "mesh.primitive.mode": "implicit" },
  coverNotes: {
    "accessor.count": "every integer literal of the asset is respelled; only the indices-ignoring mutant isolates one property, the drop mutant shows that SOME property must be read",
    "behaviour.json-integer-forms": "JavaScript engines parse every spelling to the same number: this cell is aimed at typed-JSON loaders (C++, Java, Rust, C#) that read integers with a strict integer parser"
  },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p: Params, doc) {
    doc.textRewrite = (t) => respellIntegers(t, p.form as IntForm);
  },
  mutants: [
    mutant({
      id: "rejects-float-spelled-integer",
      description: "Loader rejects an integer property spelled with a fraction or an exponent and drops the primitive that uses it",
      effective: () => true,
      rewrite: dropCheckPlate
    }),
    mutant({
      id: "float-spelled-indices-ignored",
      description: "Loader cannot read `indices` spelled as a float, treats the property as absent and draws the vertices in order (one triangle of the plate)",
      effective: () => true,
      rewrite: (j) => { for (const m of j.meshes) if (String(m.name).startsWith("check")) for (const pr of m.primitives) delete pr.indices; }
    })
  ]
});

/* ------------------------------------------------------------------ json.duplicateKeys */
/** A second scene that shows only the red X plate (through its own root node: the plate node itself is a child of the cell node). */
const decoyScene = (j: GltfJson): number => {
  const x = j.nodes.find((n: any) => n.name === "x.plate");
  const root = j.nodes.push({ name: "decoy.x", mesh: x.mesh }) - 1;
  return j.scenes.push({ name: "decoy scene", nodes: [root] }) - 1;
};
export const jsonDuplicateKeys: FeatureModule = registerFeature({
  id: "json.duplicateKeys",
  group: "Json_DuplicateKeys",
  summary: "Duplicate JSON property names: clients SHOULD let the later value win (SHOULD). A decoy is written first on a node translation, a material alphaMode and the root scene index.",
  axes: [{ name: "host", values: ["node", "material", "root"] }],
  oracle: "occlude",
  rawJson: true,
  sheet: false,
  covers: ["behaviour.json-duplicate-keys-last-wins"],
  coverNotes: { "behaviour.json-duplicate-keys-last-wins": "SHOULD-level (l.475: property names SHOULD be unique, clients SHOULD override lexically preceding values); an engine that lets the first value win, or rejects the file, is reported as a finding" },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p: Params, doc) {
    const j = doc.json;
    if (p.host === "node") {
      const n = j.nodes.find((x: any) => x.name === "check.plate");
      n.translation = [0, 0, 0];
      insertDuplicateBefore(n, "translation", [5, 0, 0.02]);
    } else if (p.host === "material") {
      const m = j.materials.find((x: any) => x.name === "geom_atlas_bl");
      m.pbrMetallicRoughness = { ...m.pbrMetallicRoughness, baseColorFactor: [1, 1, 1, 0] };
      m.alphaMode = "OPAQUE";
      insertDuplicateBefore(m, "alphaMode", "BLEND");
    } else {
      decoyScene(j);
      j.scene = 0;
      insertDuplicateBefore(j, "scene", 1);
    }
    doc.textRewrite = undupKeys;
  },
  mutants: [
    mutant({
      id: "first-duplicate-wins",
      description: "Parser keeps the FIRST of two equal keys instead of the last (the decoy value is used)",
      effective: () => true,
      rewrite: firstDuplicateWins
    }),
    mutant({
      id: "rejects-duplicate-keys",
      description: "Strict parser refuses a document with duplicate keys: the plate is not drawn",
      effective: () => true,
      rewrite: (j) => { firstDuplicateWins(j); dropCheckPlate(j); }
    })
  ]
});

/* ------------------------------------------------------------------ json.extras */
const KINDS = ["extras-string", "extras-number", "extras-boolean", "extras-null", "extras-array", "extras-object", "unknown-property"] as const;
type Kind = (typeof KINDS)[number];
/** Real glTF property names as extras keys: a client that merges `extras` into its host object breaks (the root / node / material would move or hide the plate). */
const OBJECT_EXTRAS = { translation: [5, 0, 0.02], scale: [0, 0, 0], scene: 1, alphaMode: "BLEND", mesh: 0, nested: { deeper: [1, { x: null }] } };
const VALUE: Record<Kind, unknown> = {
  "extras-string": "CTS extras: a plain string",
  "extras-number": 42.5,
  "extras-boolean": true,
  "extras-null": null,
  "extras-array": [1, "two", [3], { four: 4 }, null],
  "extras-object": OBJECT_EXTRAS,
  "unknown-property": { nested: [1, 2, { three: 3 }] }
};
const KEY = (k: Kind) => (k === "unknown-property" ? "CTS_unknown_property" : "extras");
export const jsonExtras: FeatureModule = registerFeature({
  id: "json.extras",
  group: "Json_Extras",
  summary: "Unknown properties and `extras` of every JSON type (string, number, boolean, null, array, object with decoy glTF key names) on every kind of glTF object: the asset still loads and the plate shows the check.",
  axes: [
    { name: "kind", values: [...KINDS] },
    { name: "host", values: ["all", ...ALL_HOSTS] }
  ],
  valid: (p) => (p.host === "all" || p.kind === "extras-string" || p.kind === "unknown-property" ? true : "single hosts are only combined with the string and unknown-property kinds"),
  oracle: "occlude",
  sheet: false,
  covers: ["glTFProperty.extras", "behaviour.unknown-properties-ignored"],
  coverWhere: { "glTFProperty.extras": { kind: ["extras-string", "extras-number", "extras-boolean", "extras-null", "extras-array", "extras-object"] }, "behaviour.unknown-properties-ignored": { kind: ["unknown-property"] } },
  coverNotes: {
    "glTFProperty.extras": "the mutants model a client that refuses the asset (drops the plate) or, for the object kind, merges the extras into the host object; extras that merely fail to parse inside an engine's userData copy would not be visible",
    "behaviour.unknown-properties-ignored": "the validator reports UNEXPECTED_PROPERTY warnings for these assets (accepted in src/validate.ts: Specification.adoc l.499 says such properties do not make an asset invalid)"
  },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p: Params, doc) {
    const j = doc.json;
    addInertObjects(doc);
    if (p.kind === "extras-object") decoyScene(j);
    const hosts: readonly AnyHost[] = p.host === "all" ? ALL_HOSTS : [p.host as AnyHost];
    for (const h of hosts) hostObject(doc, h)[KEY(p.kind as Kind)] = structuredClone(VALUE[p.kind as Kind]);
  },
  mutants: [
    mutant({
      id: "rejects-unexpected-data",
      description: "Loader refuses the asset (or the object) because of an unexpected property / an extras value that is not an object",
      effective: () => true,
      rewrite: dropCheckPlate
    }),
    mutant({
      id: "merges-extras-into-host",
      description: "Loader copies the properties of an `extras` object onto its host object (translation, scale, scene, alphaMode, mesh become real properties)",
      effective: (p) => p.kind === "extras-object",
      rewrite: (j) => {
        const visit = (o: any): void => {
          if (!o || typeof o !== "object") return;
          if (Array.isArray(o)) return o.forEach(visit);
          if (o.extras && typeof o.extras === "object" && !Array.isArray(o.extras)) Object.assign(o, structuredClone(o.extras));
          for (const v of Object.values(o)) visit(v);
        };
        visit(j);
      }
    })
  ]
});

/* ------------------------------------------------------------------ asset.version / asset.minVersion */
export const assetVersion: FeatureModule = registerFeature({
  id: "asset.version",
  group: "Asset_Version",
  summary: "A higher minor version (2.9, 2.10) still loads, with or without a supported minVersion: unknown features are ignored (forward compatibility).",
  axes: [
    { name: "version", values: ["2.9", "2.10"] },
    { name: "minVersion", values: ["absent", "2.0"] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: ["asset.version", "asset.minVersion", "behaviour.version-forward-compat"],
  coverWhere: { "asset.minVersion": { minVersion: ["2.0"] } },
  coverNotes: { "behaviour.version-forward-compat": "a client that supports a version MUST load assets of every later minor version of the same major (Specification.adoc l.400-402); '2.10' is later than '2.9' (numeric minor comparison)" },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p: Params, doc) {
    doc.json.asset.version = p.version;
    if (p.minVersion !== "absent") doc.json.asset.minVersion = p.minVersion;
  },
  mutants: [
    mutant({
      id: "rejects-higher-minor-version",
      description: "Client refuses an asset whose version is not exactly the one it implements (2.0): the plate is not drawn",
      effective: () => true,
      rewrite: dropCheckPlate
    })
  ]
});

const REFUSE_CASES: Record<string, { version: string; minVersion?: string }> = {
  min2_9: { version: "2.9", minVersion: "2.9" },
  min2_10: { version: "2.10", minVersion: "2.10" }
};
export const assetMinVersion: FeatureModule = registerFeature({
  id: "asset.minVersion",
  group: "Asset_MinVersion",
  summary: "An asset whose minVersion (2.9, 2.10) is above what the client supports must not load (MUST). Only a red X is visible: a correct viewer shows an error or nothing.",
  axes: [{ name: "case", values: Object.keys(REFUSE_CASES), describe: (v) => ({ min2_9: "version 2.9, minVersion 2.9", min2_10: "version 2.10, minVersion 2.10" })[v as string]! }],
  oracle: "mustRefuse",
  sheet: false,
  covers: ["asset.minVersion", "asset.version", "behaviour.version-min-refused"],
  coverNotes: {
    "behaviour.version-min-refused": "minVersion above the client's version: MUST (l.674). A version 3.0 asset (the SHOULD-level major check, l.679-681) is not generated: it is not a valid 2.x asset and the validator reports UNKNOWN_ASSET_MAJOR_VERSION as an error. The harness cannot tell a deliberate refusal from an unrelated load error; the mutant (version 2.0) proves the X is what a non-refusing viewer shows",
    "asset.minVersion": "mustRefuse: passes when loading fails or nothing is drawn"
  },
  build(p, cell) {
    addXPlate(cell);
    cell.addMarker({ id: "must-not-render", oracle: "mustRefuse", box: cell.boxOf([0, 0], [X_SIZE, X_SIZE], X_LAYER), expected: "green" });
    void p;
  },
  finalize(p: Params, doc) {
    const c = REFUSE_CASES[p.case as string];
    doc.json.asset.version = c.version;
    if (c.minVersion) doc.json.asset.minVersion = c.minVersion;
  },
  mutants: [
    mutant({
      id: "ignores-minVersion",
      description: "Viewer ignores minVersion and the version check and loads the asset anyway, drawing the red X",
      effective: () => true,
      rewrite: (j) => { delete j.asset.minVersion; j.asset.version = "2.0"; }
    })
  ],
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map(() => [viewer.viewer ? "red" : "green"] as Colour[]);
  }
});
