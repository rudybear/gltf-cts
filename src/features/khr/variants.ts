/**
 * KHR_materials_variants (ext.variants). Spec: gltf/extensions/2.0/Khronos/KHR_materials_variants/README.md
 *   l.58-64   root `extensions.KHR_materials_variants.variants`: array of {name}; primitives carry `extensions.KHR_materials_variants.mappings`
 *   l.66      "Viewer-specific logic defines, for a given instance of a glTF asset, up to one single active variant at a time" - the extension
 *             defines NO API and NO default variant
 *   l.70-72   a mapping is {material (root index), variants (root indices)}; every variant index is used at most once per primitive
 *   l.74      when the active variant is referenced in a mapping, the viewer applies that material to the primitive
 *   l.76      "When no mapping contains the active variant, or there is no active variant, a compliant viewer will fall back on vanilla glTF
 *             behaviour for the primitive" = the primitive's own `material`
 *
 * WHAT A STATIC TEST CAN PROVE. Variant selection is viewer API, not asset data, and the render harness has no way to select one (the three.js
 * GLTFLoader has no variants support, Babylon.js / the Sample Renderer select through their own APIs; a request field + three page hooks are
 * not part of this module, see the report). So the cells prove the part that IS decided by the asset: with NO active variant the primitive's own
 * material shows (l.76) and the mapped variant materials stay invisible. Design: the primitive's own `material` is the green check plate; every
 * material that a mapping points at is plain RED (it is only ever drawn by a viewer that wrongly activates a variant, applies a mapping without
 * a selection, or drops the primitive's own material when mappings exist). A viewer that IGNORES the extension also shows the green plate, so
 * these cells cannot detect a missing implementation (oracle weak by construction: `goldenOnly`-like strength); they do catch the defects below.
 * The root variants list is the same three entries in every cell ("CTS variant A / B / C"), so sheets stay consistent.
 *   case single         one primitive, variants [A] -> red material
 *   case shared         the spec's shoelace example shape: mappings [{red1, [A, C]}, {red2, [B]}] (one mapping, two variants)
 *   case twoPrimitives  the plate is two primitives (left / right half); only the left one carries mappings (variant B), the right one none
 *   case variantsOnly   the root lists the variants, no primitive references them
 * Mutants (JSON rewrites): applies-first-variant (variant A is active by default), applies-first-mapping (the first mapping is applied without a
 * selection), drops-default-material (a primitive with mappings loses its own material when none is selected: the white default material shows).
 */
import type { CellBuilder } from "../../cell/cell";
import { addCheckMarker, addXPlate, ATLAS_TL, CHECK_SIZE, CHECK_TL, CHECK_Z, geomImage, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_materials_variants";
export const VARIANTS = ["CTS variant A", "CTS variant B", "CTS variant C"];
const CASES = ["single", "shared", "twoPrimitives", "variantsOnly"] as const;
type Case = (typeof CASES)[number];

function plateMaterial(cell: CellBuilder): number {
  return cell.scene.material({ name: "variants.default", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP });
}
/** A plain red material that only a (wrongly) applied variant can draw. */
function redMaterial(cell: CellBuilder, name: string): number {
  return cell.scene.material({ name, baseColorFactor: [1, 0, 0, 1] });
}

interface PrimSpec { x0: number; x1: number; u: [number, number]; mappings?: { material: number; variants: number[] }[] }
function addPrim(cell: CellBuilder, s: PrimSpec, material: number): Record<string, unknown> {
  const doc = cell.scene.doc;
  const h = CHECK_SIZE / 2;
  const pos = doc.addPositions([s.x0, -h, 0, s.x1, -h, 0, s.x1, h, 0, s.x0, h, 0], [s.x0, -h, 0], [s.x1, h, 0]);
  const nrm = doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3");
  const uv = doc.addTexCoords([s.u[0], CHECK_TL.v[1], s.u[1], CHECK_TL.v[1], s.u[1], CHECK_TL.v[0], s.u[0], CHECK_TL.v[0]]);
  const prim: Record<string, unknown> = { attributes: { POSITION: pos, NORMAL: nrm, TEXCOORD_0: uv }, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4 };
  if (s.mappings) prim.extensions = { [EXT]: { mappings: s.mappings } };
  return prim;
}

function build(p: Params, cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const c = p.case as Case;
  addXPlate(cell);
  doc.json.extensions = { ...(doc.json.extensions ?? {}), [EXT]: { variants: VARIANTS.map((name) => ({ name })) } };
  const plate = plateMaterial(cell);
  const red = (n: string) => redMaterial(cell, `variants.red.${c}.${n}`);
  const prims: Record<string, unknown>[] = [];
  const whole: [number, number] = CHECK_TL.u;
  switch (c) {
    case "single": prims.push(addPrim(cell, { x0: -CHECK_SIZE / 2, x1: CHECK_SIZE / 2, u: whole, mappings: [{ material: red("a"), variants: [0] }] }, plate)); break;
    case "shared": prims.push(addPrim(cell, { x0: -CHECK_SIZE / 2, x1: CHECK_SIZE / 2, u: whole, mappings: [{ material: red("ac"), variants: [0, 2] }, { material: red("b"), variants: [1] }] }, plate)); break;
    case "twoPrimitives": {
      const mid = (whole[0] + whole[1]) / 2;
      prims.push(addPrim(cell, { x0: -CHECK_SIZE / 2, x1: 0, u: [whole[0], mid], mappings: [{ material: red("b"), variants: [1] }] }, plate));
      prims.push(addPrim(cell, { x0: 0, x1: CHECK_SIZE / 2, u: [mid, whole[1]] }, plate));
      break;
    }
    case "variantsOnly": prims.push(addPrim(cell, { x0: -CHECK_SIZE / 2, x1: CHECK_SIZE / 2, u: whole }, plate)); break;
  }
  const mesh = doc.push("meshes", { name: "check.plate", primitives: prims });
  cell.addChild(doc.push("nodes", { name: "check.plate", mesh, translation: [0, 0, CHECK_Z] }));
  addCheckMarker(cell);
}

type Viewer = "applies-first-variant" | "applies-first-mapping" | "drops-default-material";
const mappedPrims = (j: GltfJson): GltfJson[] => (j.meshes as GltfJson[]).flatMap((m) => m.primitives).filter((pr: GltfJson) => pr.extensions?.[EXT]?.mappings);
const wire: Record<Viewer, (j: GltfJson) => void> = {
  "applies-first-variant": (j) => { for (const pr of mappedPrims(j)) { const m = pr.extensions[EXT].mappings.find((x: GltfJson) => x.variants.includes(0)); if (m) pr.material = m.material; } },
  "applies-first-mapping": (j) => { for (const pr of mappedPrims(j)) pr.material = pr.extensions[EXT].mappings[0].material; },
  "drops-default-material": (j) => { for (const pr of mappedPrims(j)) delete pr.material; }
};
const effective = (id: Viewer, p: Params): boolean => {
  const c = p.case as Case;
  if (id === "applies-first-variant") return c === "single" || c === "shared";
  return c !== "variantsOnly";
};
const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "applies-first-variant", description: "The viewer activates the first variant on load: the mapped red material replaces the primitive's own material", covers: ["KHR_materials_variants/behaviour.no-active-variant-fallback"] },
  { id: "applies-first-mapping", description: "The first mapping's material is applied to a primitive although no variant is selected", covers: ["KHR_materials_variants/behaviour.no-active-variant-fallback", "KHR_materials_variants/mappings.material"] },
  { id: "drops-default-material", description: "A primitive with mappings loses its own material when no variant is active (the white default material shows instead of the vanilla fallback)", covers: ["KHR_materials_variants/behaviour.no-active-variant-fallback"] }
];
const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id, p) ? { ...p, viewer: s.id } : p),
  rewrite: (j) => wire[s.id](j)
}));

export const variantsModule: FeatureModule = registerFeature({
  id: "ext.variants",
  group: "KHR_materials_variants",
  summary: "KHR_materials_variants: with no active variant the primitive's own material (green check) shows and the mapped variant materials (red) do not. Variant selection is viewer API and not testable statically.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "occlude",
  extensionsUsed: [EXT],
  covers: [
    "KHR_materials_variants/variants", "KHR_materials_variants/mappings.material", "KHR_materials_variants/mappings.variants", "KHR_materials_variants/behaviour.no-active-variant-fallback"
  ],
  coverWhere: {
    "KHR_materials_variants/variants": "implicit",
    "KHR_materials_variants/mappings.material": { case: ["single", "shared", "twoPrimitives"] },
    "KHR_materials_variants/mappings.variants": { case: ["single", "shared", "twoPrimitives"] },
    "KHR_materials_variants/behaviour.no-active-variant-fallback": { case: ["single", "shared", "twoPrimitives"] }
  },
  coverNotes: {
    "KHR_materials_variants/variants": "weak: a viewer that ignores the extension shows the same green plate; selecting a variant is viewer API that the harness cannot drive",
    "KHR_materials_variants/mappings.material": "only the 'default material stays when no variant is selected' half; the mapping lookup itself needs variant selection (not available in the harness)",
    "KHR_materials_variants/mappings.variants": "see mappings.material",
    "KHR_materials_variants/behaviour.no-active-variant-fallback": "spec l.76; verified for viewers that apply a variant by default or drop the primitive's material, not for viewers lacking the extension (those show the same green plate)"
  },
  mutants,
  build
});
