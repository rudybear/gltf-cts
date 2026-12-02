/**
 * Material_Default (material.default, lit): a primitive without `material` is drawn with the default material
 * (Specification.adoc l.2953: "a material with no properties specified. All the default values of material apply":
 * base colour white, metallicFactor 1, roughnessFactor 1, no emission, OPAQUE, single sided). With metallic 1 and no
 * environment it renders dark under a directional light, so the oracle is a lit comparePair, not a colour class:
 *   reference (left)  the same quad with an EXPLICIT material that has no properties ({"name": ...} only);
 *   test (right)      no `material` on the primitive.
 * A correct viewer renders both identically. colour=COLOR_0 adds a constant vertex colour to both, so the default
 * material's white base colour is multiplied by it (a viewer that ignores COLOR_0 on the default material differs).
 * Mutants are JSON rewrites that make the test primitive look like what the broken viewer draws: a different default
 * (matte white, metallic 0), the primitive skipped, or COLOR_0 ignored.
 */
import type { CellBuilder } from "../cell/cell";
import { LIT_TOL, litIntensity } from "../oracle/lit";
import type { Colour, MarkerMeta } from "../oracle/types";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const HW = 0.215;
const COLOR: [number, number, number] = [0.2, 0.85, 0.3];

interface DefaultSim { colour: "none" | "COLOR_0" }

function addQuad(cell: CellBuilder, name: string, x: number, colour: boolean, material?: number): void {
  const doc = cell.scene.doc;
  const pos = doc.addPositions([-HW, -HW, 0, HW, -HW, 0, HW, HW, 0, -HW, HW, 0], [-HW, -HW, 0], [HW, HW, 0]);
  const attributes: Record<string, number> = { POSITION: pos, NORMAL: doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3") };
  if (colour) attributes.COLOR_0 = doc.addFloats(Array.from({ length: 4 }, () => COLOR).flat(), "VEC3");
  const prim: Record<string, unknown> = { attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), mode: 4 };
  if (material !== undefined) prim.material = material;
  const mesh = doc.push("meshes", { name, primitives: [prim] });
  cell.addChild(cell.scene.node({ name, mesh, translation: [x, 0.05, 0.01] }));
}

const testPrim = (j: GltfJson): any => j.meshes.find((m: any) => m.name === "test").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any

const mutants: Mutant[] = [
  {
    id: "default-material-matte", covers: ["behaviour.default-material"],
    description: "viewer's default material is matte white (metallic 0) instead of metallic 1 / roughness 1", mutate: (p) => ({ ...p, defaultMetal: 0 }),
    rewrite: (j) => { testPrim(j).material = (j.materials ??= []).push({ name: "matte-default", pbrMetallicRoughness: { metallicFactor: 0 } }) - 1; }
  },
  {
    id: "skips-primitives-without-material", covers: ["behaviour.default-material"],
    description: "viewer does not draw primitives that have no material", mutate: (p) => ({ ...p, drawsDefault: false }),
    rewrite: (j) => { for (const n of j.nodes) if (n.name === "test") delete n.mesh; }
  },
  {
    id: "default-material-ignores-COLOR_0", covers: ["behaviour.default-material", "behaviour.vertex-color-multiplication"],
    description: "viewer ignores COLOR_0 on the default material", mutate: (p) => ({ ...p, defaultVertexColor: false }),
    rewrite: (j) => { delete testPrim(j).attributes.COLOR_0; },
    appliesTo: (p) => p.colour === "COLOR_0"
  }
];

export const materialDefault: FeatureModule = registerFeature({
  id: "material.default",
  group: "Material_Default",
  summary: "A primitive without a material is drawn with the default material (white, metallic 1, roughness 1): lit comparePair against an explicit empty material, optionally with COLOR_0.",
  axes: [{ name: "colour", values: ["none", "COLOR_0"] }],
  oracle: "comparePair",
  covers: ["behaviour.default-material", "mesh.primitive.material", "behaviour.vertex-color-multiplication", "mesh.primitive.attributes=COLOR_0"],
  coverWhere: { "behaviour.vertex-color-multiplication": { colour: ["COLOR_0"] }, "mesh.primitive.attributes=COLOR_0": { colour: ["COLOR_0"] } },
  coverNotes: { "behaviour.default-material": "comparePair only: default metallic 1 renders dark without an environment, so no colour-class marker can test it" },
  golden: true,
  lighting: "lit",
  mutants,
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const colour = p.colour === "COLOR_0";
    // a saturated blue backing plate: a viewer that skips the test primitive shows it (the plain cell backplate is too close to the dark default material's grey)
    cell.addQuad({ name: "backing", center: [0, 0.05], size: [0.95, 0.45], layer: 0.5, material: { name: "backing", baseColorFactor: [0.05, 0.1, 0.8, 1] } });
    const explicit = doc.push("materials", { name: "explicit-default" });
    addQuad(cell, "reference", -0.235, colour, explicit);
    addQuad(cell, "test", 0.235, colour);
    const box = (x: number) => cell.boxOf([x, 0.05], [0.43, 0.43], 1);
    cell.addMarker({ id: "reference", oracle: "comparePair", box: box(-0.235), expected: "green" });
    cell.addMarker({ id: "test", oracle: "comparePair", pairWith: "reference", box: box(0.235), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { colour: p.colour as DefaultSim["colour"] } satisfies DefaultSim });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => {
      if (!m.sim) return ["green"] as Colour[];
      const sim = m.sim as DefaultSim;
      // metallic 1: no diffuse, so the lit intensity is the specular-free ambient only; metallic 0: full diffuse
      const shade = (metal: number, tint: number): number => (1 - metal) * litIntensity([0, 0, 1]) * tint;
      const tint = sim.colour === "COLOR_0" ? COLOR[1] : 1;
      const ref = shade(1, tint);
      const drew = viewer.drawsDefault !== false;
      const testTint = viewer.defaultVertexColor === false ? 1 : tint;
      const test = drew ? shade(Number(viewer.defaultMetal ?? 1), testTint) : -1;
      // the sim's metal-1 value is 0 for both: vertex colour is only visible through the (small) specular term, modelled as a fixed 0.1 x tint
      const spec = (t: number) => 0.1 * t;
      return [drew && Math.abs(ref + spec(tint) - (test + spec(testTint))) <= LIT_TOL ? "green" : "red"] as Colour[];
    });
  }
});
