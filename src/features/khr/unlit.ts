/**
 * KHR_materials_unlit (ext.unlit). Spec: gltf/extensions/2.0/Khronos/KHR_materials_unlit/README.md
 *   l.46-50   core PBR properties on an unlit material (except baseColor) are only fallbacks for clients without the extension
 *   l.56-59   unlit materials use baseColor, alpha and vertex colours, IGNORING all other PBR properties related to lighting or colour;
 *             alpha coverage and doubleSided still apply
 *   l.87-93   color = baseColorFactor * baseColorTexture * vertex colour
 *   l.113-120 a viewer without the extension falls back to PBR shading of the core parameters (the extension is optional here:
 *             extensionsUsed only; a required form would make a fallback-less viewer refuse and is not what the spec recommends)
 *
 * Design (lit staging for every cell, `lighting: "lit"`: fixed directional light + dim ambient, see src/oracle/lit.ts): the plate (0.86,
 * layer 2, over a static red X plate at layer 1) is DIM GREEN: baseColor linear (0, 0.09, 0.0135). Shown as it is (unlit) it is the green
 * check colour (sRGB 0,85,33); PBR shading in the lit staging scales it by 0.3 .. 0.93, which pushes a tilted plate (normals tilted away
 * from the sun, geometry stays flat) below the green class threshold. Every plate also carries a RED EMISSIVE decoy (1,0,0): PBR adds it,
 * unlit ignores it, so a viewer without the extension (the core fallback) shows RED over the whole plate.
 *   case factor       baseColorFactor
 *   case texture      baseColorTexture (the check tile) x factor 0.3
 *   case vertexColor  COLOR_0 on a white base
 *   case product      texture (orange-red check) x COLOR_0 (0,1,1): only the product is green (ignoring vertex colour leaves the red-class orange,
 *                     ignoring the texture leaves cyan)
 *   case metallic     metallicFactor 1, roughness 0.2: PBR has no diffuse then; unlit must still show the base colour
 *   case occlusion    a black occlusionTexture: PBR removes the ambient light; unlit must ignore it
 *   case alphaMask / alphaBlend   a RED unlit decoy plate with baseColor alpha 0 (MASK resp. BLEND, layer 3): alpha coverage still applies, so it
 *                     is not drawn; a viewer that ignores the alpha of unlit materials shows red
 *   case backCulled   a RED unlit decoy facing away (back face toward the camera), doubleSided false: still culled
 *   case backShown    the GREEN unlit plate itself faces away with doubleSided true: both sides still render (no normal flip is needed without light)
 * shape: flat (NORMAL +Z) or tilted (NORMAL (-0.95, 0, 0.31)). The tilt is what makes "applies lighting" visible; it exists only for the
 * non-alpha / non-side cases (valid()).
 * Mutants are JSON rewrites of what a defective viewer displays (see `wire`): ignores-extension (PBR fallback of the asset as authored: red),
 * applies-lighting (an unlit viewer that shades the base colour: PBR with only the base term), applies-metallic / applies-occlusion (the base colour
 * is darkened by a property that must be ignored), ignores-vertex-colour, ignores-baseColorTexture, ignores-alpha (alpha decoys drawn),
 * ignores-doubleSided (back faces drawn although single sided) and culls-unlit-back-faces (doubleSided ignored the other way).
 * tests/khrUnlit.test.ts reads the asset per spec (unlit = base colour term; fallback = a small PBR model) on the CPU scene evaluator.
 */
import type { CellBuilder } from "../../cell/cell";
import { addMaterialQuad, type MatSpec } from "../../cell/materialQuad";
import { litIntensity, norm3, type V3 } from "../../oracle/lit";
import { RGBAImage } from "../../raster/image";
import { addCheckMarker, addXPlate, ATLAS_TL, CHECK_SIZE, CHECK_TL, FULL, geomImage, NEAREST_CLAMP, TINTED, X_SIZE } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_materials_unlit";
export const CASES = ["factor", "texture", "vertexColor", "product", "metallic", "occlusion", "alphaMask", "alphaBlend", "backCulled", "backShown"] as const;
type Case = (typeof CASES)[number];
const SHAPED: Case[] = ["factor", "texture", "vertexColor", "product", "metallic", "occlusion"];

/** Dim green: unlit it classifies green (sRGB 0,85,33), shaded below the 0.93 intensity of a +Z facing plate it stays green, at the 0.3 ambient floor it does not. */
export const DIM: [number, number, number, number] = [0, 0.09, 0.0135, 1];
export const EMISSIVE: [number, number, number] = [1, 0, 0];
export const TILTED_NORMAL: V3 = norm3([-0.95, 0, 0.31]);
const normalOf = (p: Params): V3 => (p.shape === "tilted" ? TILTED_NORMAL : [0, 0, 1]);
const BLACK = "unlit_black";

/** The unlit extension object is added to the material after the (deduplicating) material factory made it; every material here has a unique name. */
function addPlate(cell: CellBuilder, o: { name: string; layer: number; size: number; mat: MatSpec; uv0?: { u: [number, number]; v: [number, number] }; color0?: number[]; away?: boolean; normal?: V3; unlit?: boolean }): void {
  const node = addMaterialQuad(cell, { name: o.name, center: [0, 0], size: [o.size, o.size], layer: o.layer, material: o.mat, uv0: o.uv0, color0: o.color0, away: o.away, normal: o.normal });
  const mesh = cell.scene.doc.json.nodes[node].mesh as number;
  const mat = cell.scene.doc.json.meshes[mesh].primitives[0].material as number;
  if (o.unlit !== false) cell.scene.doc.json.materials[mat].extensions = { [EXT]: {} };
}

const checkTex = { img: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: NEAREST_CLAMP };
const tintedTex = { img: { name: TINTED, image: geomImage(TINTED)! }, sampler: NEAREST_CLAMP };
const blackTex = (): { img: { name: string; image: RGBAImage }; sampler: typeof NEAREST_CLAMP } => ({ img: { name: BLACK, image: new RGBAImage(8, 8, [0, 0, 0, 255]) }, sampler: NEAREST_CLAMP });

function build(p: Params, cell: CellBuilder): void {
  const c = p.case as Case;
  const key = `${c}.${p.shape}`;
  const normal = normalOf(p);
  addXPlate(cell);
  const base: MatSpec = { name: `unlit.${key}`, metallicFactor: 0, roughnessFactor: 1, emissiveFactor: EMISSIVE };
  const plate = (mat: MatSpec, extra: Partial<Parameters<typeof addPlate>[1]> = {}): void =>
    addPlate(cell, { name: "check.plate", layer: 2, size: CHECK_SIZE, mat, normal, ...extra });
  switch (c) {
    case "factor": plate({ ...base, baseColorFactor: DIM }); break;
    case "texture": plate({ ...base, baseColorFactor: [0.3, 0.3, 0.3, 1], baseTex: checkTex }, { uv0: CHECK_TL }); break;
    case "vertexColor": plate({ ...base, baseColorFactor: [1, 1, 1, 1] }, { color0: [0, 0.09, 0.0135] }); break;
    case "product": plate({ ...base, baseColorFactor: [1, 1, 1, 1], baseTex: tintedTex }, { uv0: FULL, color0: [0, 1, 1] }); break;
    case "metallic": plate({ ...base, baseColorFactor: DIM, metallicFactor: 1, roughnessFactor: 0.2 }); break;
    case "occlusion": plate({ ...base, baseColorFactor: DIM, occlusionTex: blackTex() }, { uv0: FULL }); break; // occlusionTexture needs TEXCOORD_0
    case "alphaMask":
    case "alphaBlend":
      plate({ ...base, baseColorFactor: DIM });
      addPlate(cell, { name: "x.decoy", layer: 3, size: X_SIZE, mat: { name: `unlit.${key}.decoy`, baseColorFactor: [1, 0, 0, 0], alphaMode: c === "alphaMask" ? "MASK" : "BLEND", metallicFactor: 0, roughnessFactor: 1 }, normal });
      break;
    case "backCulled":
      plate({ ...base, baseColorFactor: DIM });
      addPlate(cell, { name: "x.decoy", layer: 3, size: X_SIZE, away: true, mat: { name: `unlit.${key}.decoy`, baseColorFactor: [1, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 } });
      break;
    case "backShown": plate({ ...base, baseColorFactor: DIM, doubleSided: true }, { away: true, normal: undefined }); break;
  }
  addCheckMarker(cell);
}

/* ---- CPU model of the two readings: unlit (spec) and the PBR fallback / wrong-viewer shading ---- */
const srgbToLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/** Linear intensity factor the lit staging applies to a matte surface with this normal (diffuse; no specular, no AO). */
export const shadeFactor = (n: V3): number => litIntensity(n);

/** Base colour term (linear RGB, alpha) of a material at one texel / vertex colour (spec l.93). */
export function baseTerm(json: GltfJson, mat: GltfJson, texel: number[] | undefined, vcol: number[] | undefined): number[] {
  const f: number[] = mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
  const t = texel ? [srgbToLin(texel[0] / 255), srgbToLin(texel[1] / 255), srgbToLin(texel[2] / 255), texel[3] / 255] : [1, 1, 1, 1];
  const v = vcol ? [vcol[0], vcol[1], vcol[2], vcol[3] ?? 1] : [1, 1, 1, 1];
  void json;
  return [0, 1, 2, 3].map((i) => f[i] * t[i] * v[i]);
}

/* ---- mutants ---- */
type Viewer =
  | "ignores-extension" | "applies-lighting" | "applies-metallic" | "applies-occlusion" | "ignores-vertex-colour" | "ignores-baseColorTexture"
  | "ignores-alpha" | "ignores-doubleSided" | "culls-unlit-back-faces";

const unlitMats = (j: GltfJson): GltfJson[] => (j.materials as GltfJson[]).filter((m) => m.extensions?.[EXT]);
const stripExt = (j: GltfJson): void => { for (const m of unlitMats(j)) { delete m.extensions[EXT]; if (!Object.keys(m.extensions).length) delete m.extensions; } j.extensionsUsed = (j.extensionsUsed ?? []).filter((e: string) => e !== EXT); if (!j.extensionsUsed.length) delete j.extensionsUsed; };
const checkMat = (j: GltfJson): GltfJson => { const m = (j.meshes as GltfJson[]).find((x) => x.name === "check.plate")!; return j.materials[m.primitives[0].material]; };
const decoyMat = (j: GltfJson): GltfJson | undefined => { const m = (j.meshes as GltfJson[]).find((x) => x.name === "x.decoy"); return m ? j.materials[m.primitives[0].material] : undefined; };

const wire: Record<Viewer, (j: GltfJson, p: Params) => void> = {
  "ignores-extension": (j) => stripExt(j),
  // an unlit viewer that nevertheless shades the base colour: PBR with only the base term (no emissive / metallic / occlusion)
  "applies-lighting": (j) => {
    for (const m of j.materials as GltfJson[]) { delete m.emissiveFactor; delete m.occlusionTexture; if (m.pbrMetallicRoughness) { m.pbrMetallicRoughness.metallicFactor = 0; m.pbrMetallicRoughness.roughnessFactor = 1; } }
    stripExt(j);
  },
  // metal has no diffuse term, occlusion removes the ambient light: either darkens an unlit base colour
  "applies-metallic": (j) => { const m = checkMat(j); m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; },
  "applies-occlusion": (j) => { const m = checkMat(j); m.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1]; },
  "ignores-vertex-colour": (j) => { for (const m of j.meshes as GltfJson[]) for (const pr of m.primitives) delete pr.attributes.COLOR_0; },
  "ignores-baseColorTexture": (j) => { delete checkMat(j).pbrMetallicRoughness.baseColorTexture; },
  "ignores-alpha": (j) => { const m = decoyMat(j)!; m.alphaMode = "OPAQUE"; m.pbrMetallicRoughness.baseColorFactor = [1, 0, 0, 1]; },
  "ignores-doubleSided": (j) => { decoyMat(j)!.doubleSided = true; },
  "culls-unlit-back-faces": (j) => { delete checkMat(j).doubleSided; }
};

/** Linear green value the lit staging leaves of the dim base at this shading factor: classifies green? (sRGB threshold of the marker classifier). */
function dimStaysGreen(k: number): boolean {
  const lin = DIM[1] * k;
  const srgb = 255 * (lin <= 0.0031308 ? 12.92 * lin : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055);
  const blue = DIM[2] * k;
  const sb = 255 * (blue <= 0.0031308 ? 12.92 * blue : 1.055 * Math.pow(blue, 1 / 2.4) - 0.055);
  return srgb > 60 && srgb > sb + 40;
}

function effective(id: Viewer, p: Params): boolean {
  const c = p.case as Case;
  switch (id) {
    case "ignores-extension": return true;
    case "applies-lighting": return SHAPED.includes(c) && p.shape === "tilted" && !dimStaysGreen(shadeFactor(TILTED_NORMAL)) && c !== "texture" && c !== "product";
    case "applies-metallic": return c === "metallic";
    case "applies-occlusion": return c === "occlusion";
    case "ignores-vertex-colour": return c === "vertexColor" || c === "product";
    case "ignores-baseColorTexture": return c === "texture" || c === "product";
    case "ignores-alpha": return c === "alphaMask" || c === "alphaBlend";
    case "ignores-doubleSided": return c === "backCulled";
    case "culls-unlit-back-faces": return c === "backShown";
  }
}

const SPEC: { id: Viewer; description: string; covers: string[] }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_materials_unlit: the core PBR fallback is shaded and the red emissive decoy is added", covers: ["KHR_materials_unlit/behaviour.unlit-shading", "KHR_materials_unlit/behaviour.ignores-emissive"] },
  { id: "applies-lighting", description: "An 'unlit' viewer that still shades the base colour with the scene lights (a tilted plate goes dark)", covers: ["KHR_materials_unlit/behaviour.unlit-shading"] },
  { id: "applies-metallic", description: "An 'unlit' viewer that still applies metallicFactor (no diffuse colour): the plate turns black", covers: ["KHR_materials_unlit/behaviour.ignores-metallic-roughness"] },
  { id: "applies-occlusion", description: "An 'unlit' viewer that still applies occlusionTexture: the plate turns black", covers: ["KHR_materials_unlit/behaviour.ignores-occlusion"] },
  { id: "ignores-vertex-colour", description: "Vertex colours (COLOR_0) are ignored on an unlit material", covers: ["KHR_materials_unlit/behaviour.vertex-colour"] },
  { id: "ignores-baseColorTexture", description: "baseColorTexture is ignored on an unlit material", covers: ["KHR_materials_unlit/behaviour.base-color-term"] },
  { id: "ignores-alpha", description: "alphaMode / alpha are ignored on an unlit material: the alpha-0 red decoy is drawn", covers: ["KHR_materials_unlit/behaviour.alpha-applies"] },
  { id: "ignores-doubleSided", description: "doubleSided is ignored on an unlit material: single-sided back faces are drawn", covers: ["KHR_materials_unlit/behaviour.double-sided-applies"] },
  { id: "culls-unlit-back-faces", description: "Back faces of unlit materials are always culled although doubleSided is true", covers: ["KHR_materials_unlit/behaviour.double-sided-applies"] }
];
const mutants: Mutant[] = SPEC.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id, p) ? { ...p, viewer: s.id } : p),
  rewrite: (j, p) => wire[s.id](j, p)
}));

export const unlitModule: FeatureModule = registerFeature({
  id: "ext.unlit",
  group: "KHR_materials_unlit",
  summary: "KHR_materials_unlit: an unlit material shows its base colour term only (factor x texture x vertex colour), ignoring emissive, metallic, occlusion and lighting; alpha and doubleSided still apply. The PBR fallback (no extension) shows red.",
  axes: [
    { name: "case", values: [...CASES] },
    { name: "shape", values: ["flat", "tilted"] }
  ],
  valid: (p) => (SHAPED.includes(p.case as Case) || p.shape === "flat" ? true : "the tilted normal only matters for cases that compare shading"),
  oracle: "occlude",
  lighting: () => "lit",
  extensionsUsed: [EXT],
  covers: [
    "KHR_materials_unlit/behaviour.unlit-shading", "KHR_materials_unlit/behaviour.ignores-emissive", "KHR_materials_unlit/behaviour.ignores-metallic-roughness",
    "KHR_materials_unlit/behaviour.ignores-occlusion", "KHR_materials_unlit/behaviour.vertex-colour", "KHR_materials_unlit/behaviour.base-color-term",
    "KHR_materials_unlit/behaviour.alpha-applies", "KHR_materials_unlit/behaviour.double-sided-applies", "KHR_materials_unlit/behaviour.fallback-pbr"
  ],
  coverWhere: {
    "KHR_materials_unlit/behaviour.unlit-shading": { case: ["factor", "vertexColor", "metallic", "occlusion"], shape: ["tilted"] },
    "KHR_materials_unlit/behaviour.ignores-emissive": "implicit",
    "KHR_materials_unlit/behaviour.ignores-metallic-roughness": { case: ["metallic"] },
    "KHR_materials_unlit/behaviour.ignores-occlusion": { case: ["occlusion"] },
    "KHR_materials_unlit/behaviour.vertex-colour": { case: ["vertexColor", "product"] },
    "KHR_materials_unlit/behaviour.base-color-term": { case: ["factor", "texture", "vertexColor", "product"] },
    "KHR_materials_unlit/behaviour.alpha-applies": { case: ["alphaMask", "alphaBlend"] },
    "KHR_materials_unlit/behaviour.double-sided-applies": { case: ["backCulled", "backShown"] },
    "KHR_materials_unlit/behaviour.fallback-pbr": "implicit"
  },
  coverNotes: {
    "KHR_materials_unlit/behaviour.ignores-emissive": "caught by ignores-extension only: an engine that implements unlit AND adds emissive is a real-renderer finding, not a declared mutant (it cannot be written as a JSON rewrite, the renderers' own unlit paths decide)",
    "KHR_materials_unlit/behaviour.fallback-pbr": "the optional extension: without it every cell shows the PBR fallback (red emissive decoy); the extension is not required, so a viewer lacking it renders the fallback and the cell is red by design"
  },
  mutants,
  build
});
