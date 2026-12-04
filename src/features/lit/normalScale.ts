/**
 * Lit_NormalScale (lit.normalScale): the `scale` of normalTexture and the absence of a normal texture (spec audit G61). Specification.adoc line numbers of the local copy.
 *
 *   l.2873-2880  the sampled normal is mapped to (2 t - 1), its X and Y are multiplied by `scale`, and the result is normalized:  n = normalize((x s, y s, z)).
 *   l.2864       without a normalTexture the material uses the surface normal vectors as they are.
 *
 * The same oracle as lit.normalGate (staging `lighting: "asset"`, a metal plate that shows a GGX highlight only at the expected shading normal, a dim red ghost X otherwise): the
 * light sits on the mirror direction of the EXPECTED normal, so the plate reads GREEN only for exactly the right scaled normal and is black with a red X for every other.
 *   scale0     texel tilted 32 degrees, scale 0: the normal is the plate normal (+Z). A viewer that ignores scale shows the 32 degree tilt.
 *   scaleNeg   texel tilted 32 degrees, scale -1: X and Y are reversed (the tilt points the other way). A viewer that ignores the sign (or uses |scale|) shows the original tilt.
 *   scale2     texel tilted 24 degrees, scale 2: tan(theta) doubles, 41.7 degrees (17.7 degrees from the unscaled tilt: Babylon.js and the Sample Renderer render a 14 degree miss only "not green").
 *   scale4     texel tilted 8 degrees, scale 4: 29.3 degrees (a "slightly tilted texel" amplified).
 *   noTexture  no normalTexture, the vertex NORMAL is tilted 30 degrees away from the geometric (+Z) normal: the provided normal is used as is.
 * Mutants: scale ignored, scale applied to Z instead of X and Y (z x s, which tilts less by 1 / s, and flips for negative s), |scale|, the NORMAL attribute ignored.
 * The CPU reading is lit.normalGate's `shadeAsset` (an independent spec-conforming viewer on the glTF JSON), applied to the rewritten asset of each mutant.
 */
import { CellBuilder } from "../../cell/cell";
import { SceneBuilder } from "../../cell/scene";
import type { MatSpec } from "../../cell/materialQuad";
import { norm3, type V3 } from "../../oracle/lit";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { mapSlotImages } from "../rewrite";
import { NEAREST_CLAMP } from "../materialCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import {
  GATE_MAT, LUX_SPEC, SW_Y, buildDesign, constImage, decodeTexel, mapAcc, mirrorLight, per, plate, q8, quad, rad, rotationTo, shadeAsset, square, STD_UV, PLATE,
  type Design, type V4
} from "./normalGate";

interface Scale { tilt: number; s?: number }
export const SCALE_CASES: Record<string, Scale> = {
  scale0: { tilt: 32, s: 0 },
  scaleNeg: { tilt: 32, s: -1 },
  scale2: { tilt: 24, s: 2 },
  scale4: { tilt: 8, s: 4 },
  noTexture: { tilt: 0 }
};
const NAMES = Object.keys(SCALE_CASES);
const TILT_N = rad(30);
const N_PLATE: V3 = [-Math.sin(TILT_N), 0, Math.cos(TILT_N)];

/** The 8-bit normal texel of a tilt (degrees) toward (0.6, 0.8). */
const texelOf = (deg: number): [number, number, number] => {
  const s = Math.sin(rad(deg));
  return [q8((s * 0.6 + 1) / 2), q8((s * 0.8 + 1) / 2), q8((Math.cos(rad(deg)) + 1) / 2)];
};

export function designOf(p: Params): Design {
  const c = SCALE_CASES[String(p.case)];
  const half = PLATE / 2;
  const prim = quad("triangles", half, half, () => 0, STD_UV);
  if (p.case === "noTexture") {
    prim.normals = per(4, N_PLATE);
    return { prim, mat: GATE_MAT("noTexture"), at: [0, SW_Y], box: square(), nExp: N_PLATE, lighting: "asset", light: { lux: LUX_SPEC, rot: rotationTo(mirrorLight(N_PLATE)) } };
  }
  prim.normals = per(4, [0, 0, 1] as V3);
  prim.tangents = per(4, [1, 0, 0, 1] as V4);
  const texel = texelOf(c.tilt);
  const raw = decodeTexel(texel); // direction of (2t - 1); scaling X / Y of the unit vector gives the same direction as scaling the raw vector
  const nExp = norm3([raw[0] * c.s!, raw[1] * c.s!, raw[2]]);
  const mat = GATE_MAT(String(p.case), { normalTex: { img: { name: "normal_tex", image: constImage(texel) }, sampler: NEAREST_CLAMP, scale: c.s } });
  return { prim, mat, at: [0, SW_Y], box: square(), nExp, lighting: "asset", light: { lux: LUX_SPEC, rot: rotationTo(mirrorLight(nExp)) } };
}

const applies = (cases: string[]) => (p: Params): boolean => cases.includes(String(p.case));
const SCALED = ["scale0", "scaleNeg", "scale2", "scale4"];
const spec: { id: string; description: string; covers: string[]; cases: string[]; rewrite: (j: GltfJson, p: Params) => void }[] = [
  {
    id: "scale-ignored", cases: SCALED, covers: ["behaviour.normal-scale-xy", "material.normalTextureInfo.scale"],
    description: "normalTexture.scale is ignored (treated as 1)",
    rewrite: (j) => { for (const m of j.materials) if (m.normalTexture) delete m.normalTexture.scale; }
  },
  {
    id: "scale-applied-to-z", cases: SCALED, covers: ["behaviour.normal-scale-xy", "material.normalTextureInfo.scale"],
    description: "scale multiplies the Z component of the normal instead of X and Y (tilts less by 1 / scale, flips for a negative scale)",
    rewrite: (j) => {
      const s: number = j.materials.find((m: GltfJson) => m.normalTexture).normalTexture.scale;
      mapSlotImages(j, "normal", (t) => {
        const n = norm3([(2 * t[0]) / 255 - 1, (2 * t[1]) / 255 - 1, ((2 * t[2]) / 255 - 1) * s]);
        return [q8((n[0] + 1) / 2), q8((n[1] + 1) / 2), q8((n[2] + 1) / 2), t[3]];
      });
      for (const m of j.materials) if (m.normalTexture) delete m.normalTexture.scale;
    }
  },
  {
    id: "scale-absolute", cases: ["scaleNeg"], covers: ["behaviour.normal-scale-xy", "material.normalTextureInfo.scale"],
    description: "a negative scale is used as its absolute value (the tilt is not reversed)",
    rewrite: (j) => { for (const m of j.materials) if (m.normalTexture) m.normalTexture.scale = Math.abs(m.normalTexture.scale); }
  },
  {
    id: "normal-attribute-ignored", cases: ["noTexture"], covers: ["behaviour.no-normal-texture-surface-normal", "mesh.primitive.attributes=NORMAL"],
    description: "without a normal texture the viewer shades with the geometric +Z normal and ignores the NORMAL attribute",
    rewrite: (j) => mapAcc(j, plate(j).attributes.NORMAL, () => [0, 0, 1])
  }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (applies(s.cases)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: applies(s.cases),
  rewrite: s.rewrite
}));

function viewerColours(p: Params): Colour[] {
  const scene = new SceneBuilder({ extensionsUsed: ["KHR_lights_punctual"] });
  const cell = new CellBuilder(scene, "sim", []);
  build(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  const m = mutants.find((x) => x.id === p.viewer);
  if (m) m.rewrite!(json, p);
  return shadeAsset(json, { lighting: "asset", box: designOf(p).box });
}
function build(p: Params, cell: CellBuilder): void {
  buildDesign(designOf(p), cell, { case: p.case });
}

export const litNormalScale: FeatureModule = registerFeature({
  id: "lit.normalScale",
  group: "Lit_NormalScale",
  summary: "Self-verifying normalTexture.scale (0, negative, 2, 4: X and Y scaled then normalized) and the surface normal used as is without a normal texture (asset-lights staging: a highlight only at the expected normal).",
  axes: [{ name: "case", values: NAMES }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  extensionsUsed: ["KHR_lights_punctual"],
  covers: ["behaviour.normal-scale-xy", "behaviour.no-normal-texture-surface-normal", "material.normalTexture", "material.normalTextureInfo.scale", "mesh.primitive.attributes=NORMAL", "mesh.primitive.attributes=TANGENT"],
  coverWhere: {
    "behaviour.normal-scale-xy": { case: SCALED },
    "behaviour.no-normal-texture-surface-normal": { case: ["noTexture"] },
    "material.normalTexture": { case: SCALED },
    "material.normalTextureInfo.scale": { case: SCALED },
    "mesh.primitive.attributes=NORMAL": { case: ["noTexture"] },
    "mesh.primitive.attributes=TANGENT": { case: SCALED }
  },
  coverNotes: { "behaviour.normal-scale-xy": "the scale also changes the direction only through X and Y: scaling all three components (an ignored scale) leaves the normalized vector unchanged, so it reads as scale-ignored" },
  mutants,
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const colours = viewerColours(viewer);
    return markers.map(() => colours);
  }
});
