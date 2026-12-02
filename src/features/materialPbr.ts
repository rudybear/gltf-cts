/**
 * Material_PBR (material.pbr): metallicRoughnessTexture (B = metalness, G = roughness, R/A unused here),
 * its factors, normalTexture + scale, occlusionTexture (R channel) + strength.   Oracle: comparePair.
 *
 * Every cell shows two 0.43 swatches that must look IDENTICAL in a correct viewer (same lighting, same
 * pipeline); a viewer that mis-reads a channel, ignores a factor/scale/strength, or ignores the
 * texture shows a visible difference:
 *   metallicRoughness(+Factors)  left: factors only (metallic m*, roughness r*);  right: the same values
 *                                delivered by the metallicRoughness texture (x factors). Texels are
 *                                R=255 (junk), G=roughness, B=metalness, A=255: swapping G/B or reading R is visible.
 *   normalScale                  left: flat quad whose vertex NORMALs are tilted to the effective normal
 *                                normalize((texel*2-1) * (scale, scale, 1)); right: flat normals + TANGENT (1,0,0,1) + normalTexture
 *                                (+X tilt, so no handedness ambiguity). Variant a: scale default (1); b: scale 2.
 *   occlusionStrength            left and right both use an occlusionTexture, encoded differently: strength 1 with R=128
 *                                vs strength 127/255 with R=0 (effective 1 + s (R - 1) is equal); G/B differ (junk), so only R is
 *                                read and strength must scale. A viewer that ignores occlusion altogether cannot be seen by a pair
 *                                (both swatches then match): golden screenshots cover it.
 * The CPU simulator does not shade: it evaluates the EFFECTIVE appearance parameters of both swatches
 * (metalness, roughness, shading normal, occlusion factor) under the viewer's channel/scale semantics and
 * compares them (tolerance 0.01). That proves the design discriminates the mutants; the real renderer is
 * verified by screenshots. golden: true.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage } from "../raster/image";
import { FULL_UV, NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

export const PROPERTIES = ["metallicRoughness", "metallicRoughnessFactors", "normalScale", "occlusionStrength"] as const;

type V3 = [number, number, number];
type V4 = [number, number, number, number];
/** What a swatch is made of; also the marker.sim payload. */
export interface Swatch {
  metallicFactor: number;
  roughnessFactor: number;
  mr?: V4; // metallicRoughness texel
  normal?: { texel: V3; scale?: number }; // normalTexture (scale omitted = default 1)
  tilt?: V3; // vertex normal
  occlusion?: { texel: V3; strength?: number };
}
export interface PairSim {
  a: Swatch; // reference
  b: Swatch; // test
}

const BASE: [number, number, number, number] = [0.9, 0.6, 0.15, 1];
const q8 = (x: number): number => Math.round(x * 255);
const dq = (x: number): number => Math.round((x / 255) * 1e6) / 1e6;
const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;

function normalTexel(deg: number): V3 {
  const t = (deg * Math.PI) / 180;
  return [q8((Math.sin(t) + 1) / 2), 128, q8((Math.cos(t) + 1) / 2)];
}
const scaledNormal = (texel: V3, scale = 1): V3 => {
  const n = texel.map((c) => (2 * c) / 255 - 1) as V3;
  const v: V3 = [n[0] * scale, n[1] * scale, n[2]];
  const l = Math.hypot(...v);
  return [r6(v[0] / l), r6(v[1] / l), r6(v[2] / l)];
};

interface Design {
  a: Swatch;
  b: Swatch;
}
export function designOf(p: Params): Design {
  const v = p.variant === "b" ? 1 : 0;
  switch (p.property) {
    case "metallicRoughness": {
      const [m, r] = v ? [0.3, 0.9] : [0.8, 0.4];
      return {
        a: { metallicFactor: dq(q8(m)), roughnessFactor: dq(q8(r)) },
        b: { metallicFactor: 1, roughnessFactor: 1, mr: [255, q8(r), q8(m), 255] }
      };
    }
    case "metallicRoughnessFactors": {
      // texel x factor: metal = (B/255) * fm, rough = (G/255) * fr
      const [texM, texR, fm, fr] = v ? [255, 51, 0.3, 0.8] : [230, 102, 0.5, 0.5];
      return {
        a: { metallicFactor: r6((texM / 255) * fm), roughnessFactor: r6((texR / 255) * fr) },
        b: { metallicFactor: fm, roughnessFactor: fr, mr: [255, texR, texM, 255] }
      };
    }
    case "normalScale": {
      const [deg, scale] = v ? [25, 2] : [45, undefined];
      const texel = normalTexel(deg);
      return {
        a: { metallicFactor: 0, roughnessFactor: 1, tilt: scaledNormal(texel, scale) },
        b: { metallicFactor: 0, roughnessFactor: 1, normal: { texel, ...(scale !== undefined ? { scale } : {}) } }
      };
    }
    default: {
      // occlusionStrength: both use a texture; effective occlusion 1 + s (R - 1) matches
      if (v) {
        // a: strength 0.5, R=64 -> 1 + .5 (64/255 - 1) ; b: strength 1, R=159 -> close to the same value
        return {
          a: { metallicFactor: 0, roughnessFactor: 1, occlusion: { texel: [64, 0, 255], strength: 0.5 } },
          b: { metallicFactor: 0, roughnessFactor: 1, occlusion: { texel: [159, 255, 0] } }
        };
      }
      return {
        a: { metallicFactor: 0, roughnessFactor: 1, occlusion: { texel: [128, 0, 255] } },
        b: { metallicFactor: 0, roughnessFactor: 1, occlusion: { texel: [0, 255, 0], strength: 127 / 255 } }
      };
    }
  }
}

/** Effective appearance parameters under a viewer's semantics (spec semantics: viewer = {}). */
export function effective(s: Swatch, viewer: Params): { metal: number; rough: number; normal: V3; occlusion: number } {
  const mrMode = String(viewer.mr ?? "spec");
  let metal = s.metallicFactor;
  let rough = s.roughnessFactor;
  if (s.mr && mrMode !== "ignored") {
    const [R, G, B] = s.mr;
    if (mrMode === "swapped") {
      metal *= G / 255;
      rough *= B / 255;
    } else if (mrMode === "R-metal") {
      metal *= R / 255;
      rough *= G / 255;
    } else {
      metal *= B / 255;
      rough *= G / 255;
    }
  }
  let normal: V3 = s.tilt ?? [0, 0, 1];
  if (s.normal && viewer.normalTexture !== "ignored") normal = scaledNormal(s.normal.texel, viewer.normalScale === "ignored" ? 1 : (s.normal.scale ?? 1));
  let occlusion = 1;
  if (s.occlusion) {
    const strength = viewer.occlusionStrength === "ignored" ? 1 : (s.occlusion.strength ?? 1);
    const ch = viewer.occlusionChannel === "G" ? s.occlusion.texel[1] : s.occlusion.texel[0];
    occlusion = 1 + strength * (ch / 255 - 1);
  }
  return { metal, rough, normal, occlusion };
}

export function pairMatches(sim: PairSim, viewer: Params, tol = 0.01): boolean {
  const x = effective(sim.a, viewer);
  const y = effective(sim.b, viewer);
  return (
    Math.abs(x.metal - y.metal) <= tol &&
    Math.abs(x.rough - y.rough) <= tol &&
    Math.abs(x.occlusion - y.occlusion) <= tol &&
    x.normal.every((c, i) => Math.abs(c - y.normal[i]) <= tol)
  );
}

const flat = (w: number, h: number, c: V4): RGBAImage => new RGBAImage(w, h, c);

function swatchMaterial(name: string, s: Swatch): { mat: MatSpec; tangent: boolean; normal?: V3 } {
  const mat: MatSpec = { name, baseColorFactor: BASE, metallicFactor: s.metallicFactor, roughnessFactor: s.roughnessFactor };
  if (s.mr) mat.mrTex = { img: { name: "mr_tex", image: flat(8, 8, s.mr) }, sampler: NEAREST_CLAMP };
  if (s.normal)
    mat.normalTex = { img: { name: "normal_tex", image: flat(8, 8, [...s.normal.texel, 255]) }, sampler: NEAREST_CLAMP, ...(s.normal.scale !== undefined ? { scale: s.normal.scale } : {}) };
  if (s.occlusion)
    mat.occlusionTex = { img: { name: `occlusion_tex_${s.occlusion.texel.join("_")}`, image: flat(8, 8, [...s.occlusion.texel, 255]) }, sampler: NEAREST_CLAMP, ...(s.occlusion.strength !== undefined ? { strength: s.occlusion.strength } : {}) };
  return { mat, tangent: !!s.normal, normal: s.tilt };
}

const mutants: Mutant[] = [
  { id: "swaps-metal-rough-channels", covers: ["material.pbrMetallicRoughness.metallicFactor", "material.pbrMetallicRoughness.roughnessFactor", "material.pbrMetallicRoughness.metallicRoughnessTexture"], description: "metallicRoughnessTexture read with metalness in G and roughness in B", mutate: (p) => ({ ...p, mr: "swapped" }) },
  { id: "reads-R-as-metalness", covers: ["material.pbrMetallicRoughness.metallicFactor", "material.pbrMetallicRoughness.roughnessFactor", "material.pbrMetallicRoughness.metallicRoughnessTexture"], description: "metallicRoughnessTexture read as R = metalness, G = roughness (occlusion-first packing)", mutate: (p) => ({ ...p, mr: "R-metal" }) },
  { id: "ignores-metallicRoughnessTexture", covers: ["material.pbrMetallicRoughness.metallicRoughnessTexture"], description: "metallicRoughnessTexture ignored (factors only)", mutate: (p) => ({ ...p, mr: "ignored" }) },
  { id: "ignores-normalTexture", covers: ["material.normalTexture", "mesh.primitive.attributes=NORMAL", "mesh.primitive.attributes=TANGENT"], description: "normalTexture ignored (flat shading)", mutate: (p) => ({ ...p, normalTexture: "ignored" }) },
  { id: "ignores-normal-scale", covers: ["material.normalTextureInfo.scale"], description: "normalTexture.scale ignored (treated as 1)", mutate: (p) => ({ ...p, normalScale: "ignored" }) },
  { id: "ignores-occlusion-strength", covers: ["material.occlusionTextureInfo.strength"], description: "occlusionTexture.strength ignored (treated as 1)", mutate: (p) => ({ ...p, occlusionStrength: "ignored" }) },
  { id: "reads-occlusion-from-G", covers: ["material.occlusionTexture"], description: "occlusionTexture read from the G channel instead of R", mutate: (p) => ({ ...p, occlusionChannel: "G" }) }
];

export const materialPbr: FeatureModule = registerFeature({
  id: "material.pbr",
  group: "Material_PBR",
  summary: "metallicRoughness texture channels (B metal, G rough), factors, normal scale and occlusion strength: the test swatch must match its reference swatch.",
  axes: [
    { name: "property", values: [...PROPERTIES] },
    { name: "variant", values: ["a", "b"] }
  ],
  oracle: "comparePair",
  covers: [
    "material.pbrMetallicRoughness.metallicFactor",
    "material.pbrMetallicRoughness.roughnessFactor",
    "material.pbrMetallicRoughness.metallicRoughnessTexture",
    "material.normalTexture",
    "material.normalTextureInfo.scale",
    "material.occlusionTexture",
    "material.occlusionTextureInfo.strength",
    "mesh.primitive.attributes=NORMAL",
    "mesh.primitive.attributes=TANGENT"
  ],
  coverWhere: {
    "material.pbrMetallicRoughness.metallicFactor": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.pbrMetallicRoughness.roughnessFactor": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.pbrMetallicRoughness.metallicRoughnessTexture": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.normalTexture": { property: ["normalScale"] },
    "material.normalTextureInfo.scale": { property: ["normalScale"] },
    "material.occlusionTexture": { property: ["occlusionStrength"] },
    "material.occlusionTextureInfo.strength": { property: ["occlusionStrength"] },
    "mesh.primitive.attributes=NORMAL": { property: ["normalScale"] },
    "mesh.primitive.attributes=TANGENT": { property: ["normalScale"] }
  },
  golden: true,
  mutants,
  build(p, cell) {
    const d = designOf(p);
    const size: [number, number] = [0.43, 0.43];
    const sw: [string, Swatch, number][] = [["reference", d.a, -0.235], ["test", d.b, 0.235]];
    for (const [name, s, x] of sw) {
      const m = swatchMaterial(name, s);
      addMaterialQuad(cell, {
        name, center: [x, 0.05], size, layer: 1, material: m.mat, tangent: m.tangent,
        ...(s.mr || s.normal || s.occlusion ? { uv0: FULL_UV } : {}),
        ...(m.normal ? { normal: m.normal } : {})
      });
    }
    cell.addMarker({
      id: "pair",
      oracle: "comparePair",
      box: cell.boxOf([0, 0.05], [0.9, 0.43], 1),
      expected: "green",
      samplePoints: [{ s: 0.25, t: 0.5 }, { s: 0.75, t: 0.5 }],
      sim: { a: d.a, b: d.b } satisfies PairSim
    });
  },
  /** green when the two swatches would look identical under the viewer, red when they differ. */
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => [pairMatches(m.sim as PairSim, viewer) ? "green" : "red"]);
  }
});
