/**
 * Material_DefaultDark (material.defaultDark, lit): the default material is a METAL (spec audit G64 / G55). Specification.adoc l.2970: a primitive without `material` uses "a material
 * with no properties specified. All the default values apply": base colour white, metallicFactor 1, roughnessFactor 1. A metal has no diffuse term, so under one directional light 55
 * degrees off the plate normal (asset-light staging, no ambient) it is much darker than the same plate with an explicit matte material (metallicFactor 0).
 *   reference (left)  the quad with an explicit material {metallicFactor 0, roughnessFactor 1}, COLOR_0 (0.2, 0.85, 0.3): lit diffuse green;
 *   test (right)      the same quad without `material`, same COLOR_0: must be DARK, so its mean colour must DIFFER from the reference (`mustDiffer`).
 * Why mustDiffer and not a colour class: dark is not a class. The default metal (white x COLOR_0, roughness 1) reflects a weak, broad lobe; red is the FAIL colour and "dark" cannot be
 * made to show green without a material to carry an emissive or a transmission term (the explicit-material version of this rule, a RED metal that must stay dark under a green glow,
 * is material.metalRough default-metallic: self-verifying). A viewer whose default is matte renders the pair identical and fails. The older material.default comparePair (default
 * vs an explicit empty material) stays: this one adds the "must be dark" direction.
 * Mutant: the default material rewritten as matte (metallicFactor 0).
 */
import type { CellBuilder } from "../cell/cell";
import type { Colour, MarkerMeta } from "../oracle/types";
import { LUX, L_DIR } from "./materialMetalRough";
import { rotationTo } from "./lit/normalGate";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const HW = 0.215;
const COLOR = [0.2, 0.85, 0.3]; // green-ish: red is the FAIL colour and must not appear in a passing render
const EXT = "KHR_lights_punctual";

function addQuad(cell: CellBuilder, name: string, x: number, material?: number): void {
  const doc = cell.scene.doc;
  const pos = doc.addPositions([-HW, -HW, 0, HW, -HW, 0, HW, HW, 0, -HW, HW, 0], [-HW, -HW, 0], [HW, HW, 0]);
  const attributes: Record<string, number> = {
    POSITION: pos,
    NORMAL: doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3"),
    COLOR_0: doc.addFloats(Array.from({ length: 4 }, () => COLOR).flat(), "VEC3")
  };
  const prim: Record<string, unknown> = { attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), mode: 4 };
  if (material !== undefined) prim.material = material;
  const mesh = doc.push("meshes", { name, primitives: [prim] });
  cell.addChild(cell.scene.node({ name, mesh, translation: [x, 0.05, 0.01] }));
}

const mutants: Mutant[] = [
  {
    id: "default-material-matte", covers: ["behaviour.default-material", "behaviour.default-material-metallic"],
    description: "the viewer's default material is matte (metallic 0) instead of metallic 1: the pair renders identically",
    mutate: (p) => ({ ...p, defaultMetal: 0 }),
    rewrite: (j: GltfJson) => {
      const prim = j.meshes.find((m: GltfJson) => m.name === "test").primitives[0];
      prim.material = (j.materials ??= []).push({ name: "matte-default", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }) - 1;
    }
  }
];

export const materialDefaultDark: FeatureModule = registerFeature({
  id: "material.defaultDark",
  group: "Material_DefaultDark",
  summary: "The default material is a metal (metallicFactor 1): under a directional light a primitive without material is dark next to the same plate with an explicit matte material.",
  axes: [{ name: "light", values: ["directional"] }],
  oracle: "mustDiffer",
  covers: ["behaviour.default-material", "behaviour.default-material-metallic", "mesh.primitive.material", "mesh.primitive.attributes=COLOR_0"],
  coverNotes: {
    "behaviour.default-material-metallic": "mustDiffer, not a colour class: a dark plate is not a class and a primitive without material cannot carry a green emissive; the metal default is self-verified through an explicit material in material.metalRough",
    "behaviour.default-material": "mustDiffer (the plate must NOT look like a matte one); the identity with an explicit empty material is material.default"
  },
  golden: true,
  lighting: "asset",
  extensionsUsed: [EXT],
  mutants,
  build(_p: Params, cell) {
    const doc = cell.scene.doc;
    (doc.json.extensions ??= {})[EXT] = { lights: [{ type: "directional", color: [1, 1, 1], intensity: LUX }] };
    cell.addRoot(doc.push("nodes", { name: "light", rotation: rotationTo(L_DIR), extensions: { [EXT]: { light: 0 } } }));
    const matte = doc.push("materials", { name: "explicit-matte", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } });
    addQuad(cell, "reference", -0.235, matte);
    addQuad(cell, "test", 0.235);
    const box = (x: number) => cell.boxOf([x, 0.05], [0.43, 0.43], 1);
    cell.addMarker({ id: "reference", oracle: "mustDiffer", box: box(-0.235), expected: "green" });
    cell.addMarker({ id: "test", oracle: "mustDiffer", pairWith: "reference", box: box(0.235), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }] });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    // mustDiffer: the dark metal differs from the matte reference; a matte default matches it (CPU model of the pair, no BRDF)
    return markers.map((m) => (m.id === "reference" || viewer.defaultMetal !== 0 ? ["green"] : ["red"]) as Colour[]);
  }
});
