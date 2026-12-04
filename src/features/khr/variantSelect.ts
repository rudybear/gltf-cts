/**
 * KHR_materials_variants, variant SELECTION (ext.variantSelect). Spec: gltf/extensions/2.0/Khronos/KHR_materials_variants/README.md
 *   l.66      the viewer has up to one active variant; selecting it is viewer API (the harness does it: RenderRequest.variant, manifest `variant`)
 *   l.70-72   mapping {material, variants[]}; l.74 an active variant referenced in a mapping replaces the primitive's material
 *   l.76      otherwise (no mapping contains it) the primitive's own `material`
 * Complements ext.variants (no active variant => the primitive's own material). Here the primitive's OWN material is the red X tile (an
 * atlas whose top-left tile is an X) and the mapping for the selected variant points at the green check atlas, so
 *   - a viewer that selects the variant and applies the mapping shows the green check;
 *   - a viewer without support (or ignoring the mapping, or selecting the wrong variant) shows the red X.
 * Harness selection: three.js has no loader support (GLTFLoader r187), and the harness does NOT emulate it (expected-failures.json records the
 * red X); Babylon.js KHR_materials_variants.SelectVariant;
 * the Sample Renderer state.variant (by name).
 * Cases (all select a variant, by index or by name):
 *   single         variants [A], mapping {check, [0]}, select 0
 *   decoy          mappings {red decoy, [0]} and {check, [1]}, select 1 (a wrong index picks the red decoy)
 *   shared         one mapping {check, [0, 2]}, select 2 (a mapping shared by two variants)
 *   twoPrimitives  left primitive mapped (variant 1), right primitive unmapped and ALREADY the check material: select 1 turns both green (per-primitive lookup)
 *   unmapped       the primitive's own material is the CHECK, its only mapping ({red decoy, [0]}) does not contain the selected variant 2: the own material stays (l.76)
 *   bothMapped     two primitives, both with the red X as own material and the same mapping {check, [1]}: select 1 turns both green (every primitive resolves its own mappings)
 * Mutants (JSON rewrites of what a broken viewer does with the selection): variant-index-off-by-one (the selection resolves to variant + 1: the mapping
 * lookup uses shifted indices), mapping-ignored (the primitive's own material always wins), first-variant-of-mapping-only (a mapping matches only the first index of
 * its `variants`), first-primitive-only (only primitives[0] of a mesh is remapped), unmapped-applies-first-mapping (a primitive whose mappings do not contain the
 * selected variant takes the first mapping's material), root-variants-rotated (the root `variants` list is read shifted, so a selection BY NAME resolves to another index).
 */
import type { CellBuilder } from "../../cell/cell";
import { addCheckMarker, addXPlate, ATLAS_BL, ATLAS_TL, CHECK_SIZE, CHECK_TL, CHECK_Z, geomImage, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { EXT, VARIANTS } from "./variants";

const CASES = ["single", "decoy", "shared", "twoPrimitives", "unmapped", "bothMapped"] as const;
type Case = (typeof CASES)[number];
const SELECT: Record<Case, number> = { single: 0, decoy: 1, shared: 2, twoPrimitives: 1, unmapped: 2, bothMapped: 1 };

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
    case "unmapped": prims.push(addPrim(cell, -hs, hs, whole, check, [{ material: decoy, variants: [0] }])); break;
    case "bothMapped": {
      const mid = (whole[0] + whole[1]) / 2;
      prims.push(addPrim(cell, -hs, 0, [whole[0], mid], x, [{ material: check, variants: [1] }]));
      prims.push(addPrim(cell, 0, hs, [mid, whole[1]], x, [{ material: check, variants: [1] }]));
      break;
    }
  }
  const mesh = doc.push("meshes", { name: "check.plate", primitives: prims });
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: [0, 0, CHECK_Z] }));
  addCheckMarker(cell);
}

const prims = (j: GltfJson): GltfJson[] => (j.meshes as GltfJson[]).flatMap((m) => m.primitives).filter((pr: GltfJson) => pr.extensions?.[EXT]?.mappings);
type Viewer = "previous-variant-stays-active" | "variant-index-off-by-one" | "mapping-ignored" | "first-variant-of-mapping-only" | "first-primitive-only" | "unmapped-applies-first-mapping" | "root-variants-rotated";
const wire: Record<Viewer, (j: GltfJson) => void> = {
  // the decoy mapping (variant 0) also matches the selected variant 1 (variant 0 + 1 both active), before AND after the check mapping
  "previous-variant-stays-active": (j) => { for (const pr of prims(j)) { const ms = pr.extensions[EXT].mappings; ms[0].variants = [0, 1]; ms.push({ material: ms[0].material, variants: [1] }); } },
  "variant-index-off-by-one": (j) => { for (const pr of prims(j)) for (const m of pr.extensions[EXT].mappings) m.variants = m.variants.map((v: number) => (v + 1) % VARIANTS.length); },
  "mapping-ignored": (j) => { for (const pr of prims(j)) delete pr.extensions[EXT]; },
  "first-variant-of-mapping-only": (j) => { for (const pr of prims(j)) for (const m of pr.extensions[EXT].mappings) m.variants = [m.variants[0]]; },
  "first-primitive-only": (j) => { for (const m of j.meshes as GltfJson[]) for (const pr of m.primitives.slice(1)) delete pr.extensions?.[EXT]; },
  "unmapped-applies-first-mapping": (j) => { for (const pr of prims(j)) pr.material = pr.extensions[EXT].mappings[0].material; },
  // [A, B, C] read as [B, C, A]: the name of variant k resolves to index k - 1 (mod 3)
  "root-variants-rotated": (j) => { const v = j.extensions[EXT].variants; v.push(v.shift()); }
};
/** Cases (and selection kinds) where the broken viewer differs from the correct one. */
const effective: Record<Viewer, (p: Params) => boolean> = {
  "previous-variant-stays-active": (p) => p.case === "decoy",
  "variant-index-off-by-one": (p) => p.case !== "unmapped",
  "mapping-ignored": (p) => p.case !== "unmapped",
  "first-variant-of-mapping-only": (p) => p.case === "shared",
  "first-primitive-only": (p) => p.case === "bothMapped",
  "unmapped-applies-first-mapping": (p) => p.case === "unmapped",
  "root-variants-rotated": (p) => p.by === "name" && p.case !== "unmapped"
};
const V = "KHR_materials_variants/";
const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "previous-variant-stays-active", description: "Selecting a variant does not deactivate the previous one: variants 0 and 1 are both active, so the decoy mapping of variant 0 also applies (and wins by its position)", covers: [`${V}behaviour.single-active-variant`] },
  { id: "variant-index-off-by-one", description: "The selected variant resolves to the wrong index (variant + 1): the mapping lookup misses or finds another mapping", covers: [`${V}mappings.variants`, `${V}behaviour.active-variant-applies-mapped-material`] },
  { id: "mapping-ignored", description: "The viewer ignores the mappings: the primitive's own material always shows", covers: [`${V}mappings.material`, `${V}behaviour.active-variant-applies-mapped-material`] },
  { id: "first-variant-of-mapping-only", description: "A mapping matches only the first index of its `variants` list: a mapping shared by several variants is missed for the others", covers: [`${V}mappings.variants`, `${V}behaviour.mapping-multiple-variants-one-material`] },
  { id: "first-primitive-only", description: "Only the first primitive of a mesh is remapped to the selected variant's material: the others keep their own", covers: [`${V}behaviour.per-primitive-independent`] },
  { id: "unmapped-applies-first-mapping", description: "A primitive whose mappings do not contain the selected variant takes the first mapping's material instead of its own", covers: [`${V}behaviour.unmapped-variant-fallback`] },
  { id: "root-variants-rotated", description: "The root `variants` list is read shifted by one: a selection by name resolves to another index than the name's position", covers: [`${V}variants`, `${V}behaviour.variants-defined-at-root`] }
];
const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => ({ ...p, viewer: s.id }), rewrite: (j) => wire[s.id](j), appliesTo: effective[s.id]
}));

export const variantSelectModule: FeatureModule = registerFeature({
  id: "ext.variantSelect",
  group: "KHR_materials_variants_Select",
  summary: "KHR_materials_variants selection: the primitive's own material is a red X; the harness selects a variant whose mapping points at the green check.",
  axes: [{ name: "case", values: [...CASES] }, { name: "by", values: ["index", "name"] }],
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [EXT],
  variant: (p) => (p.by === "name" ? VARIANTS[SELECT[p.case as Case]] : SELECT[p.case as Case]),
  covers: [
    "KHR_materials_variants/variants", "KHR_materials_variants/mappings.material", "KHR_materials_variants/mappings.variants", "KHR_materials_variants/behaviour.active-variant-applies-mapped-material",
    "KHR_materials_variants/behaviour.mapping-multiple-variants-one-material", "KHR_materials_variants/behaviour.per-primitive-independent", "KHR_materials_variants/behaviour.unmapped-variant-fallback",
    "KHR_materials_variants/behaviour.variants-defined-at-root", "KHR_materials_variants/behaviour.single-active-variant"
  ],
  coverWhere: {
    "KHR_materials_variants/variants": { by: ["name"] },
    "KHR_materials_variants/behaviour.active-variant-applies-mapped-material": { case: ["single", "decoy", "shared", "twoPrimitives", "bothMapped"] },
    "KHR_materials_variants/behaviour.mapping-multiple-variants-one-material": { case: ["shared"] },
    "KHR_materials_variants/behaviour.per-primitive-independent": { case: ["bothMapped"] },
    "KHR_materials_variants/behaviour.unmapped-variant-fallback": { case: ["unmapped"] },
    "KHR_materials_variants/behaviour.variants-defined-at-root": { by: ["name"] },
    "KHR_materials_variants/behaviour.single-active-variant": { case: ["decoy"] }
  },
  coverNotes: {
    "KHR_materials_variants/variants": "the harness selects the variant by name through the root list (RenderRequest.variant); three.js applies it through a harness-side reference (GLTFLoader has no variants support)",
    "KHR_materials_variants/behaviour.single-active-variant": "case=decoy: variant 0 maps to a red decoy listed BEFORE the check mapping of the selected variant 1; mutant previous-variant-stays-active models a viewer whose earlier selection is not deactivated (variant 0 is still active next to 1: the decoy is listed first and last, so first-wins and last-wins viewers both show it)"
  },
  mutants,
  build
});
