/**
 * KHR_materials_variants, variant SELECTION (ext.variantSelect). Spec: gltf/extensions/2.0/Khronos/KHR_materials_variants/README.md
 *   l.66      the viewer has up to one active variant; selecting it is viewer API (the harness does it: RenderRequest.variant, manifest `variant`)
 *   l.70-72   mapping {material, variants[]}; l.74 an active variant referenced in a mapping replaces the primitive's material
 *   l.76      otherwise (no mapping contains it) the primitive's own `material`
 * Complements ext.variants (no active variant => the primitive's own material). Here the primitive's OWN material is the red X tile (an
 * atlas whose top-left tile is an X) and the mapping for the selected variant points at the green check atlas, so
 *   - a viewer that selects the variant and applies the mapping shows the green check;
 *   - a viewer without support (or ignoring the mapping, or selecting the wrong variant) shows the red X.
 * Harness selection: three.js has no loader support (GLTFLoader r180): the page applies the mapping itself, the way three-gltf-extensions' plugin
 * does (a harness-provided reference, so three.js is not a conformance data point here); Babylon.js KHR_materials_variants.SelectVariant;
 * the Sample Renderer state.variant (by name).
 * Cases (all select a variant, by index or by name):
 *   single         variants [A], mapping {check, [0]}, select 0
 *   decoy          mappings {red decoy, [0]} and {check, [1]}, select 1 (a wrong index picks the red decoy)
 *   shared         one mapping {check, [0, 2]}, select 2 (a mapping shared by two variants)
 *   twoPrimitives  left primitive mapped (variant 1), right primitive unmapped and ALREADY the check material: select 1 turns both green (per-primitive lookup)
 * Mutants (JSON rewrites of what a broken viewer does with the selection): variant-index-off-by-one (the selection resolves to variant + 1: the mapping
 * lookup uses shifted indices), mapping-ignored (the primitive's own material always wins).
 */
import type { CellBuilder } from "../../cell/cell";
import { addCheckMarker, addXPlate, ATLAS_BL, ATLAS_TL, CHECK_SIZE, CHECK_TL, CHECK_Z, geomImage, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { EXT, VARIANTS } from "./variants";

const CASES = ["single", "decoy", "shared", "twoPrimitives"] as const;
type Case = (typeof CASES)[number];
const SELECT: Record<Case, number> = { single: 0, decoy: 1, shared: 2, twoPrimitives: 1 };

const mat = (cell: CellBuilder, name: string, atlas: string) => cell.scene.material({ name, image: { name: atlas, image: geomImage(atlas)! }, sampler: NEAREST_CLAMP });

function addPrim(cell: CellBuilder, x0: number, x1: number, u: [number, number], material: number, mappings?: { material: number; variants: number[] }[]) {
  const doc = cell.scene.doc;
  const h = CHECK_SIZE / 2;
  const pos = doc.addPositions([x0, -h, 0, x1, -h, 0, x1, h, 0, x0, h, 0], [x0, -h, 0], [x1, h, 0]);
  const nrm = doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3");
  const uv = doc.addTexCoords([u[0], CHECK_TL.v[1], u[1], CHECK_TL.v[1], u[1], CHECK_TL.v[0], u[0], CHECK_TL.v[0]]);
  const prim: Record<string, unknown> = { attributes: { POSITION: pos, NORMAL: nrm, TEXCOORD_0: uv }, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4 };
  if (mappings) prim.extensions = { [EXT]: { mappings } };
  return prim;
}

function build(p: Params, cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const c = p.case as Case;
  addXPlate(cell);
  doc.json.extensions = { ...(doc.json.extensions ?? {}), [EXT]: { variants: VARIANTS.map((name) => ({ name })) } };
  const x = mat(cell, "variantSelect.own.x", ATLAS_BL); // the window CHECK_TL of this atlas is an X tile
  const check = mat(cell, "variantSelect.check", ATLAS_TL);
  const decoy = cell.scene.material({ name: "variantSelect.decoy", baseColorFactor: [1, 0, 0, 1] });
  const whole = CHECK_TL.u;
  const prims: Record<string, unknown>[] = [];
  const hs = CHECK_SIZE / 2;
  switch (c) {
    case "single": prims.push(addPrim(cell, -hs, hs, whole, x, [{ material: check, variants: [0] }])); break;
    case "decoy": prims.push(addPrim(cell, -hs, hs, whole, x, [{ material: decoy, variants: [0] }, { material: check, variants: [1] }])); break;
    case "shared": prims.push(addPrim(cell, -hs, hs, whole, x, [{ material: check, variants: [0, 2] }])); break;
    case "twoPrimitives": {
      const mid = (whole[0] + whole[1]) / 2;
      prims.push(addPrim(cell, -hs, 0, [whole[0], mid], x, [{ material: check, variants: [1] }]));
      prims.push(addPrim(cell, 0, hs, [mid, whole[1]], check));
      break;
    }
  }
  const mesh = doc.push("meshes", { name: "check.plate", primitives: prims });
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: [0, 0, CHECK_Z] }));
  addCheckMarker(cell);
}

const prims = (j: GltfJson): GltfJson[] => (j.meshes as GltfJson[]).flatMap((m) => m.primitives).filter((pr: GltfJson) => pr.extensions?.[EXT]?.mappings);
type Viewer = "variant-index-off-by-one" | "mapping-ignored";
const wire: Record<Viewer, (j: GltfJson) => void> = {
  "variant-index-off-by-one": (j) => { for (const pr of prims(j)) for (const m of pr.extensions[EXT].mappings) m.variants = m.variants.map((v: number) => (v + 1) % VARIANTS.length); },
  "mapping-ignored": (j) => { for (const pr of prims(j)) delete pr.extensions[EXT]; }
};
const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "variant-index-off-by-one", description: "The selected variant resolves to the wrong index (variant + 1): the mapping lookup misses or finds another mapping", covers: ["KHR_materials_variants/mappings.variants"] },
  { id: "mapping-ignored", description: "The viewer ignores the mappings: the primitive's own material always shows", covers: ["KHR_materials_variants/mappings.material"] }
];
const mutants: Mutant[] = SPEC.map((s) => ({ id: s.id, description: s.description, covers: s.covers, mutate: (p) => ({ ...p, viewer: s.id }), rewrite: (j) => wire[s.id](j) }));

export const variantSelectModule: FeatureModule = registerFeature({
  id: "ext.variantSelect",
  group: "KHR_materials_variants_Select",
  summary: "KHR_materials_variants selection: the primitive's own material is a red X; the harness selects a variant whose mapping points at the green check.",
  axes: [{ name: "case", values: [...CASES] }, { name: "by", values: ["index", "name"] }],
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [EXT],
  variant: (p) => (p.by === "name" ? VARIANTS[SELECT[p.case as Case]] : SELECT[p.case as Case]),
  covers: ["KHR_materials_variants/variants", "KHR_materials_variants/mappings.material", "KHR_materials_variants/mappings.variants"],
  coverWhere: { "KHR_materials_variants/variants": "implicit" },
  coverNotes: { "KHR_materials_variants/variants": "the harness selects the variant (RenderRequest.variant); three.js applies it through a harness-side reference (GLTFLoader has no variants support)" },
  mutants,
  build
});
