/**
 * KHR_materials_emissive_strength (ext.emissiveStrength). Spec: gltf/extensions/2.0/Khronos/KHR_materials_emissive_strength/README.md
 *   l.40      must not be used together with KHR_materials_unlit (no cell combines them)
 *   l.44-49   core emissive is clamped to [0, 1]; `emissiveStrength` is a unitless multiplier that lifts that limit
 *   l.58-61   multiplies emissiveFactor and emissiveTexture only (not the base colour)
 *   l.102     emissiveStrength: number, default 1.0; schema minimum 0
 *   l.112     color += emissiveFactor.rgb * sRGB_to_Linear(emissiveTexture.rgb) * emissiveStrength
 *
 * The staging has no tone mapping: display = clamp(linear -> sRGB). The extension is optional (extensionsUsed only); a viewer without it
 * shows the core fallback (strength 1). The cells are built so that FALLBACK = not green (red where the colour arithmetic allows it) and the
 * correct reading = green, with the extra ingredient that the strength multiplies the EMISSIVE term only:
 *   kind factor    strength 2 / 5 / 20 / 1000 (above 1): base colour dark red (linear 0.262 = sRGB 140), emissive green (0, 0.65 / s, 0).
 *                  Correct: g = 0.65 -> sRGB 210 > red + 60: green. Fallback (strength 1): g = 0.65 / s: (140, <=156, 0) = not green; for s >= 20 the
 *                  green is so dim that the plate is dark RED (r > g + 80). A viewer cannot turn red into green by scaling, so this design
 *                  needs the red base as the 'wrong strength' witness.
 *   kind texture   strength 3 on an emissiveTexture (the check tile) x emissiveFactor 1 over the same red base: texels (0,150,60) -> g = 0.305 * 3
 *   kind down      strength 0 / 0.05 / 0.25 (below 1): base green, emissive RED (1,0,0): correct: the red is scaled to ~nothing, the plate is green;
 *                  fallback (strength 1) adds a full red: red (0.05 and 0) or orange (0.25)
 *   kind default   the extension object is present without emissiveStrength: default 1.0, black base, emissive (0, 0.35, 0.05): plain green
 *   kind one       emissiveStrength 1.0 explicitly: the same plate; both default and explicit 1 must show it unchanged
 * Mutants (JSON rewrites): ignores-extension (strength 1: the fallback), strength-at-least-one (clamps strength below at 1: the `down` cells
 * show the full emissive), scales-base-colour (the strength multiplies the base colour instead of the emissive term), default-zero (a missing
 * emissiveStrength is read as 0: the `default` cell goes black). tests/khrEmissiveStrength.test.ts evaluates the asset read per spec
 * (base + emissive x strength, clamp, sRGB) and every rewrite on the CPU scene evaluator.
 */
import type { CellBuilder } from "../../cell/cell";
import { addMaterialQuad, type MatSpec } from "../../cell/materialQuad";
import { addCheckMarker, addXPlate, ATLAS_TL, CHECK_SIZE, CHECK_TL, geomImage, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_materials_emissive_strength";
const KINDS = ["factor", "texture", "down", "default", "one"] as const;
type Kind = (typeof KINDS)[number];
const STRENGTHS = [0, 0.05, 0.25, 1, 2, 3, 5, 20, 1000];
const ALLOWED: Record<Kind, number[]> = { factor: [2, 5, 20, 1000], texture: [3], down: [0, 0.05, 0.25], default: [1], one: [1] };

export const RED_BASE = 0.262; // sRGB 140
export const strengthOf = (p: Params): number => Number(p.strength);

/** Material numbers of a cell: baseColorFactor (linear) and emissiveFactor. */
export function design(p: Params): { base: [number, number, number, number]; emissive: [number, number, number] } {
  const s = strengthOf(p);
  switch (p.kind as Kind) {
    case "factor": return { base: [RED_BASE, 0, 0, 1], emissive: [0, Math.min(1, 0.65 / s), 0] };
    case "texture": return { base: [RED_BASE, 0, 0, 1], emissive: [1, 1, 1] };
    case "down": return { base: [0, s === 0.25 ? 0.8 : 0.3, 0, 1], emissive: [1, 0, 0] };
    default: return { base: [0, 0, 0, 1], emissive: [0, 0.35, 0.05] };
  }
}

function build(p: Params, cell: CellBuilder): void {
  const d = design(p);
  addXPlate(cell);
  const kind = p.kind as Kind;
  const spec: MatSpec = {
    name: `emissive_strength.${kind}.${p.strength}`,
    baseColorFactor: d.base,
    metallicFactor: 0,
    roughnessFactor: 1,
    emissiveFactor: d.emissive,
    ...(kind === "texture" ? { emissiveTex: { img: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP } } : {})
  };
  const node = addMaterialQuad(cell, { name: "check.plate", center: [0, 0], size: [CHECK_SIZE, CHECK_SIZE], layer: 2, material: spec, ...(kind === "texture" ? { uv0: CHECK_TL } : {}) });
  const mesh = cell.scene.doc.json.nodes[node].mesh as number;
  const mat = cell.scene.doc.json.meshes[mesh].primitives[0].material as number;
  cell.scene.doc.json.materials[mat].extensions = { [EXT]: kind === "default" ? {} : { emissiveStrength: strengthOf(p) } };
  addCheckMarker(cell);
}

type Viewer = "ignores-extension" | "strength-at-least-one" | "scales-base-colour" | "default-zero";
const mat = (j: GltfJson): GltfJson => (j.materials as GltfJson[]).find((m) => m.extensions?.[EXT])!;
const dropExt = (j: GltfJson): void => {
  const m = mat(j);
  delete m.extensions[EXT];
  if (!Object.keys(m.extensions).length) delete m.extensions;
  j.extensionsUsed = (j.extensionsUsed ?? []).filter((e: string) => e !== EXT);
  if (!j.extensionsUsed.length) delete j.extensionsUsed;
};
const wire: Record<Viewer, (j: GltfJson, p: Params) => void> = {
  "ignores-extension": (j) => dropExt(j),
  "strength-at-least-one": (j, p) => { if (strengthOf(p) < 1) dropExt(j); },
  "scales-base-colour": (j, p) => {
    const m = mat(j);
    const f: number[] = m.pbrMetallicRoughness.baseColorFactor;
    m.pbrMetallicRoughness.baseColorFactor = [Math.min(1, f[0] * strengthOf(p)), Math.min(1, f[1] * strengthOf(p)), Math.min(1, f[2] * strengthOf(p)), f[3]];
    dropExt(j);
  },
  "default-zero": (j) => { mat(j).extensions[EXT].emissiveStrength = 0; }
};
const effective = (id: Viewer, p: Params): boolean => {
  const s = strengthOf(p), kind = p.kind as Kind;
  switch (id) {
    case "ignores-extension": return s !== 1;
    case "strength-at-least-one": return s < 1;
    case "scales-base-colour": return s !== 1 && design(p).base.some((x, i) => i < 3 && x > 0);
    case "default-zero": return kind === "default";
  }
};
const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_materials_emissive_strength: strength 1 (the core, clamped emissive)", covers: ["KHR_materials_emissive_strength/emissiveStrength"] },
  { id: "strength-at-least-one", description: "Viewer clamps the strength to >= 1: strengths below one leave the full emissive", covers: ["KHR_materials_emissive_strength/behaviour.strength-below-one"] },
  { id: "scales-base-colour", description: "The strength multiplies the base colour instead of the emissive term only", covers: ["KHR_materials_emissive_strength/behaviour.emissive-only"] },
  { id: "default-zero", description: "A missing emissiveStrength is read as 0 instead of the default 1.0", covers: ["KHR_materials_emissive_strength/behaviour.default-one"] }
];
const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id, p) ? { ...p, viewer: s.id } : p),
  rewrite: (j, p) => wire[s.id](j, p)
}));

export const emissiveStrengthModule: FeatureModule = registerFeature({
  id: "ext.emissiveStrength",
  group: "KHR_materials_emissive_strength",
  summary: "KHR_materials_emissive_strength: the strength multiplies the emissive term beyond the core clamp (above 1) or attenuates it (below 1); the plate is green only when the strength is applied.",
  axes: [
    { name: "kind", values: [...KINDS] },
    { name: "strength", values: STRENGTHS }
  ],
  valid: (p) => (ALLOWED[p.kind as Kind].includes(strengthOf(p)) ? true : "the strength is fixed per design (see the module header)"),
  oracle: "occlude",
  extensionsUsed: [EXT],
  covers: [
    "KHR_materials_emissive_strength/emissiveStrength", "KHR_materials_emissive_strength/behaviour.strength-above-one", "KHR_materials_emissive_strength/behaviour.strength-below-one",
    "KHR_materials_emissive_strength/behaviour.emissive-only", "KHR_materials_emissive_strength/behaviour.default-one", "KHR_materials_emissive_strength/behaviour.emissive-texture"
  ],
  coverWhere: {
    "KHR_materials_emissive_strength/behaviour.strength-above-one": { kind: ["factor", "texture"] },
    "KHR_materials_emissive_strength/behaviour.strength-below-one": { kind: ["down"] },
    "KHR_materials_emissive_strength/behaviour.emissive-only": { kind: ["factor", "texture", "down"] },
    "KHR_materials_emissive_strength/behaviour.default-one": { kind: ["default"] },
    "KHR_materials_emissive_strength/behaviour.emissive-texture": { kind: ["texture"] }
  },
  coverNotes: {
    "KHR_materials_emissive_strength/behaviour.strength-above-one": "the staging has no tone mapping and no bloom: only the clamp of the emissive term is observable (a strength of 2 and 1000 look alike once clamped); the amount of HDR light is not measurable from a render",
    "KHR_materials_emissive_strength/behaviour.emissive-only": "the base colour is deliberately non-zero so a viewer that scales the wrong term shows it"
  },
  mutants,
  build
});
