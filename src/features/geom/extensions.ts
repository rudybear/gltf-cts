/**
 * Extensions_Unknown (ext.unknown) and Extensions_Required (ext.required): how a viewer treats extensions it does not know.
 * Specification.adoc l.3640-3700 ("Specifying Extensions"): any glTF object MAY carry `extensions`; every extension used MUST be listed in
 * `extensionsUsed`; those required to load or render MUST be listed in `extensionsRequired` (a subset of `extensionsUsed`). The spec does not say
 * in so many words what a viewer does with an UNKNOWN extension; the established behaviour (and the meaning of "required to load") is: an unknown
 * extension that is only "used" is ignored, an unknown "required" one makes the asset unloadable. Both are tested; the notes say so.
 *
 * ext.unknown   An unknown, NOT required extension is listed in `extensionsUsed` and carries a payload on one object (host). The payload spells out
 *               what a viewer would do if it "applied" the extension: { override: { ... } } is the set of JSON properties that would replace the
 *               host's own and break the test (a decoy scene, a translation that moves the plate away, an emptied primitive list, the red X texture, ...).
 *               A correct viewer ignores it and shows the ✓. The mutant rewrite applies the override, which a viewer that interprets the unknown extension
 *               would effectively do, and shows the red X. `names` = 1 or 3 unknown extensions (distinct names, all listed).
 *               The glTF-Validator reports UNSUPPORTED_EXTENSION as INFO for the unknown names (allowlisted in tests/validator.test.ts).
 * ext.required  The asset is VALID, lists an unknown extension in `extensionsUsed` AND `extensionsRequired`, and its only visible content is the red X plate. A
 *               viewer MUST NOT show it: the correct outcome is an error (or nothing). Oracle kind `mustRefuse` (src/oracle/types.ts): the render harness passes
 *               it when loading throws or the X is not drawn, and fails it when the X is rendered. carrier = where the unknown extension also appears
 *               (nowhere, a material, a node): a viewer might only check the objects it parses.
 *               The mutant is the viewer that ignores extensionsRequired: it renders the plate, so the X shows.
 */
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, bounds, CHECK_BL, corners, cornerUvs, mutant, normalsZ, X_SIZE, X_LAYER } from "./common";
import { geomImage } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import type { Colour, MarkerMeta } from "../../oracle/types";
import type { CellBuilder } from "../../cell/cell";

const HOSTS = ["root", "scene", "node", "mesh", "primitive", "material", "texture"] as const;
type Host = (typeof HOSTS)[number];
const NAMES = ["CTS_unknown_alpha", "CTS_unknown_beta", "CTS_unknown_gamma"];

/** Overrides that break the cell if a viewer applied them; ids are resolved in finalize. */
function overrideFor(host: Host, j: GltfJson): Record<string, unknown> {
  const decoyNode = j.nodes.findIndex((n: any) => n.name === "decoy"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const xMat = j.materials.findIndex((m: any) => m.name === "decoy-red"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const xTex = j.materials.find((m: any) => m.name === "x").pbrMetallicRoughness.baseColorTexture; // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (host) {
    case "root": return { scene: 1 };
    case "scene": return { nodes: [decoyNode] };
    case "node": return { translation: [5, 0, 0.02] };
    case "mesh": return { primitives: [] };
    case "primitive": return { material: xMat };
    case "material": return { pbrMetallicRoughness: { baseColorTexture: { index: xTex.index } } };
    case "texture": return { source: j.textures[xTex.index].source };
  }
}
const hostObject = (host: Host, j: GltfJson): Record<string, any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (host) {
    case "root": return j;
    case "scene": return j.scenes[0];
    case "node": return j.nodes.find((n: any) => n.name === "check.plate"); // eslint-disable-line @typescript-eslint/no-explicit-any
    case "mesh": return j.meshes.find((m: any) => m.name === "check.plate"); // eslint-disable-line @typescript-eslint/no-explicit-any
    case "primitive": return j.meshes.find((m: any) => m.name === "check.plate").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    case "material": return j.materials.find((m: any) => m.name === "geom_atlas_bl"); // eslint-disable-line @typescript-eslint/no-explicit-any
    case "texture": return j.textures[j.materials.find((m: any) => m.name === "geom_atlas_bl").pbrMetallicRoughness.baseColorTexture.index]; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
};

function deepMerge(into: any, from: any): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === "object" && !Array.isArray(v) && into[k] && typeof into[k] === "object") deepMerge(into[k], v);
    else into[k] = structuredClone(v);
  }
}

function buildPlate(cell: CellBuilder, withCheck: boolean): void {
  const doc = cell.scene.doc;
  addXPlate(cell);
  // decoys the overrides point at: a red material and (unreferenced) a red node
  const red = doc.push("materials", { name: "decoy-red", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor: 1 } });
  if (!withCheck) return;
  const pts = corners();
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pts.flat(), ...(Object.values(bounds(pts)) as [number[], number[]])),
    TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_BL).flat()),
    NORMAL: normalsZ(doc, 4)
  };
  const indices = doc.addIndices16([0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: "check.plate", primitives: [{ attributes, indices, material: atlasMaterial(cell, ATLAS_BL), mode: 4 }] });
  cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
  const decoyMesh = doc.push("meshes", { name: "decoy", primitives: [{ attributes, indices, material: red, mode: 4 }] });
  doc.push("nodes", { name: "decoy", mesh: decoyMesh, translation: [0, 0, 0.03] }); // not in any scene unless an extension is applied
  addCheckMarker(cell);
}

const extName = (i: number) => NAMES[i];
export const extUnknown: FeatureModule = registerFeature({
  id: "ext.unknown",
  group: "Extensions_Unknown",
  summary: "Unknown, non-required extensions listed in extensionsUsed and carried on a root / scene / node / mesh / primitive / material / texture must be ignored: the plate shows the check; a viewer that applies the payload shows the red X.",
  axes: [
    { name: "host", values: [...HOSTS] },
    { name: "names", values: [1, 3] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: ["glTF.extensionsUsed", "glTFProperty.extensions", "behaviour.unknown-extensions-ignored"],
  coverNotes: {
    "behaviour.unknown-extensions-ignored": "the spec text on unknown extensions is implicit (Specifying Extensions, l.3640-3700): extensionsUsed lists them, extensionsRequired makes them mandatory; ignoring an optional unknown one is the established behaviour",
    "glTFProperty.extensions": "unknown extension objects on seven kinds of host object"
  },
  build(p: Params, cell) {
    buildPlate(cell, true);
    void p;
  },
  finalize(p: Params, doc) {
    const j = doc.json;
    const n = p.names as number;
    j.scenes.push({ name: "decoy scene", nodes: [j.nodes.findIndex((x: any) => x.name === "decoy")] }); // eslint-disable-line @typescript-eslint/no-explicit-any
    j.extensionsUsed = [...(j.extensionsUsed ?? []), ...NAMES.slice(0, n)];
    const host = hostObject(p.host as Host, j);
    const override = overrideFor(p.host as Host, j);
    host.extensions = Object.fromEntries(NAMES.slice(0, n).map((name, i) => [extName(i), { override, note: "unknown extension: a viewer that applies this payload fails the test" }]));
  },
  mutants: [
    mutant({
      id: "applies-unknown-extension",
      description: "Viewer interprets the unknown extension's payload as if it were core glTF (merges its override into the host object)",
      effective: () => true,
      rewrite: (j) => {
        const visit = (o: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
          if (!o || typeof o !== "object") return;
          const ext = o.extensions;
          if (ext) for (const [k, v] of Object.entries<any>(ext)) if (k.startsWith("CTS_unknown_") && v.override) deepMerge(o, v.override); // eslint-disable-line @typescript-eslint/no-explicit-any
        };
        visit(j);
        for (const key of ["scenes", "nodes", "meshes", "materials", "textures"]) for (const o of j[key] ?? []) visit(o);
        for (const m of j.meshes ?? []) for (const pr of m.primitives ?? []) visit(pr);
      }
    }),
    mutant({
      id: "rejects-unknown-extension-name",
      description: "Viewer refuses (or drops) the asset because extensionsUsed names an extension it does not know (render: nothing / error)",
      effective: () => true,
      rewrite: (j) => { j.scenes[j.scene ?? 0].nodes = []; }
    })
  ]
});

export const extRequired: FeatureModule = registerFeature({
  id: "ext.required",
  group: "Extensions_Required",
  summary: "A valid asset that REQUIRES an unknown extension must not load: its only visible content is a red X, so a correct viewer shows an error or nothing (oracle mustRefuse).",
  axes: [{ name: "carrier", values: ["none", "material", "node"] }],
  oracle: "mustRefuse",
  sheet: false,
  covers: ["glTF.extensionsRequired", "glTF.extensionsUsed", "glTFProperty.extensions", "behaviour.unknown-extensions-ignored"],
  coverWhere: { "glTFProperty.extensions": { carrier: ["material", "node"] }, "behaviour.unknown-extensions-ignored": "implicit" },
  coverNotes: {
    "glTF.extensionsRequired": "mustRefuse: passes when loading fails or nothing is drawn, fails when the red X renders. The harness cannot tell a deliberate refusal from an unrelated load error; the render-verified mutant (extensionsRequired removed) proves the X is what a non-refusing viewer shows",
    "behaviour.unknown-extensions-ignored": "only the refusal half of the behaviour (unsupported extensionsRequired refuses the asset) is exercised here"
  },
  build(p: Params, cell) {
    addXPlate(cell);
    cell.addMarker({ id: "must-not-render", oracle: "mustRefuse", box: cell.boxOf([0, 0], [X_SIZE, X_SIZE], X_LAYER), expected: "green" });
    void p;
    void geomImage;
  },
  finalize(p: Params, doc) {
    const j = doc.json;
    j.extensionsUsed = [...(j.extensionsUsed ?? []), "CTS_required_unknown"];
    j.extensionsRequired = ["CTS_required_unknown"];
    const payload = { "CTS_required_unknown": { note: "this asset requires an extension that no viewer implements: it must not load" } };
    if (p.carrier === "material") j.materials.find((m: any) => m.name === "x").extensions = payload; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (p.carrier === "node") j.nodes.find((n: any) => n.name === "x.plate").extensions = payload; // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  mutants: [
    mutant({
      id: "ignores-extensionsRequired",
      description: "Viewer ignores extensionsRequired and loads the asset anyway, drawing the red X",
      effective: () => true,
      rewrite: (j) => { delete j.extensionsRequired; }
    })
  ],
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    // a correct viewer refuses (nothing red); one that loads the asset draws the X
    return markers.map(() => [viewer.viewer ? "red" : "green"] as Colour[]);
  }
});
