/**
 * Material_PBR (material.pbr, lit): metallicRoughnessTexture (B = metalness, G = roughness, R/A unused here),
 * its factors, normalTexture + scale.   Oracle: comparePair, evaluated by the render harness in the LIT staging
 * (fixed directional light + dim ambient, harness/page/lighting.ts); the CPU simulator below proves the designs.
 * Material_Occlusion (material.occlusion, furnace staging: a uniform white environment, i.e. pure indirect light): occlusionTexture (R channel) + strength.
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
import type { CellBuilder } from "../cell/cell";
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { srgbToLinear } from "../oracle/material";
import { dropSlot, mapSlotImages } from "./rewrite";
import { FULL_UV, NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

export const PROPERTIES = ["metallicRoughness", "metallicRoughnessFactors", "normalScale"] as const;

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
  /** Reference swatches of the occlusion module: baseColorFactor pre-multiplied by this (what a correct viewer's occlusion does under flat ambient light). */
  baseScale?: number;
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
      // a: dielectric, fully rough: swapped / R channel readings turn it into a metal (dark, matte metal in all three engines).
      // b: metal 1, roughness 0.5: ignoring the G channel (roughness 1) or decoding it as sRGB (0.21) changes the highlight a lot.
      const [m, r] = v ? [1, 0.5] : [0, 1];
      return {
        a: { metallicFactor: dq(q8(m)), roughnessFactor: dq(q8(r)) },
        b: { metallicFactor: 1, roughnessFactor: 1, mr: [255, q8(r), q8(m), 255] }
      };
    }
    case "metallicRoughnessFactors": {
      // The reference delivers the effective value through a texel alone (factors 1): a viewer that ignores factors (or the
      // texture) would otherwise ignore them in both swatches and still match. Effective = texel * factor.
      // a: metal texel 1.0 x factor 128/255; b: roughness texel 1.0 x factor 128/255.
      const f = dq(128);
      const mr: V4 = v ? [255, 128, 255, 255] : [255, 255, 128, 255];
      return {
        a: { metallicFactor: 1, roughnessFactor: 1, mr },
        b: { metallicFactor: v ? 1 : f, roughnessFactor: v ? f : 1, mr: [255, 255, 255, 255] }
      };
    }
    default: {
      // normalScale: tilts are toward -X, away from the sun (LIT.direction), so ignoring the texture / scale changes the shading a lot
      const [deg, scale] = v ? [-20, 3] : [-50, undefined];
      const texel = normalTexel(deg);
      return {
        a: { metallicFactor: 0, roughnessFactor: 1, tilt: scaledNormal(texel, scale) },
        b: { metallicFactor: 0, roughnessFactor: 1, normal: { texel, ...(scale !== undefined ? { scale } : {}) } }
      };
    }
  }
}

/** Occlusion pair: the test swatch uses occlusionTexture (+ strength), the reference a baseColorFactor scaled by the effective occlusion. */
export function occlusionDesign(p: Params): Design {
  const [texel, strength] = p.variant === "b" ? ([[64, 255, 0], 0.5] as const) : ([[128, 0, 255], undefined] as const);
  const occ = 1 + (strength ?? 1) * (texel[0] / 255 - 1);
  return {
    a: { metallicFactor: 0, roughnessFactor: 1, baseScale: r6(occ) },
    b: { metallicFactor: 0, roughnessFactor: 1, occlusion: { texel: [...texel] as V3, ...(strength !== undefined ? { strength } : {}) } }
  };
}

/** Effective appearance parameters under a viewer's semantics (spec semantics: viewer = {}). */
export function effective(sw: Swatch, viewer: Params): { metal: number; rough: number; normal: V3; occlusion: number } {
  // a viewer that decodes the linear data textures as sRGB sees the decoded texel values
  const lin = viewer.linearAsSrgb ? (c: number): number => Math.round(srgbToLinear(c) * 255) : (c: number): number => c;
  const s: Swatch = {
    ...sw,
    ...(sw.mr ? { mr: [lin(sw.mr[0]), lin(sw.mr[1]), lin(sw.mr[2]), sw.mr[3]] as V4 } : {}),
    ...(sw.normal ? { normal: { ...sw.normal, texel: sw.normal.texel.map(lin) as V3 } } : {}),
    ...(sw.occlusion ? { occlusion: { ...sw.occlusion, texel: sw.occlusion.texel.map(lin) as V3 } } : {})
  };
  const mrMode = String(viewer.mr ?? "spec");
  let metal = viewer.mrFactors === "ignored" ? 1 : s.metallicFactor;
  let rough = viewer.mrFactors === "ignored" ? 1 : s.roughnessFactor;
  if (s.mr && mrMode !== "ignored") {
    const [R, G, B] = s.mr;
    if (mrMode === "swapped") {
      metal *= G / 255;
      rough *= B / 255;
    } else if (mrMode === "noRoughness") {
      metal *= B / 255;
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
  let occlusion = s.baseScale ?? 1;
  if (s.occlusion && viewer.occlusionTexture !== "ignored") {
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
  const k = s.baseScale ?? 1;
  const mat: MatSpec = { name, baseColorFactor: [r6(BASE[0] * k), r6(BASE[1] * k), r6(BASE[2] * k), 1], metallicFactor: s.metallicFactor, roughnessFactor: s.roughnessFactor };
  if (s.mr) mat.mrTex = { img: { name: "mr_tex", image: flat(8, 8, s.mr) }, sampler: NEAREST_CLAMP };
  if (s.normal)
    mat.normalTex = { img: { name: "normal_tex", image: flat(8, 8, [...s.normal.texel, 255]) }, sampler: NEAREST_CLAMP, ...(s.normal.scale !== undefined ? { scale: s.normal.scale } : {}) };
  if (s.occlusion)
    mat.occlusionTex = { img: { name: `occlusion_tex_${s.occlusion.texel.join("_")}`, image: flat(8, 8, [...s.occlusion.texel, 255]) }, sampler: NEAREST_CLAMP, ...(s.occlusion.strength !== undefined ? { strength: s.occlusion.strength } : {}) };
  return { mat, tangent: !!s.normal, normal: s.tilt };
}

/** Texel byte -> byte a decoder that wrongly applies the sRGB EOTF to a linear texture would use as its linear value. */
const asSrgb = (c: number): number => Math.round(srgbToLinear(c) * 255);
const mapRgb = (fn: (c: number) => number) => (t: RGBA): RGBA => [fn(t[0]), fn(t[1]), fn(t[2]), t[3]];
const isMr = (p: Params): boolean => String(p.property).startsWith("metallicRoughness");
const MR_IDS = ["material.pbrMetallicRoughness.metallicFactor", "material.pbrMetallicRoughness.roughnessFactor", "material.pbrMetallicRoughness.metallicRoughnessTexture"];
const PAIR_MATS = ["reference", "test"];

const mutants: Mutant[] = [
  {
    id: "swaps-metal-rough-channels", covers: MR_IDS,
    description: "metallicRoughnessTexture read with metalness in G and roughness in B", mutate: (p) => ({ ...p, mr: "swapped" }),
    // a correct reader of the rewritten texel sees what the swapping viewer sees in the original: G and B exchanged
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", (t) => [t[0], t[2], t[1], t[3]]),
    appliesTo: (p) => p.property === "metallicRoughness" && p.variant === "a"
  },
  {
    id: "reads-R-as-metalness", covers: MR_IDS,
    description: "metallicRoughnessTexture read as R = metalness, G = roughness (occlusion-first packing)", mutate: (p) => ({ ...p, mr: "R-metal" }),
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", (t) => [t[0], t[1], t[0], t[3]]),
    appliesTo: (p) => p.property === "metallicRoughness" && p.variant === "a"
  },
  {
    id: "ignores-metallicRoughnessTexture", covers: ["material.pbrMetallicRoughness.metallicRoughnessTexture"], description: "metallicRoughnessTexture ignored (factors only)", mutate: (p) => ({ ...p, mr: "ignored" }),
    rewrite: (j) => dropSlot(j, "metallicRoughness"), appliesTo: (p) => p.property === "metallicRoughness"
  },
  {
    id: "ignores-roughness-channel", covers: ["material.pbrMetallicRoughness.roughnessFactor", "material.pbrMetallicRoughness.metallicRoughnessTexture"],
    description: "the G (roughness) channel is not read: roughness stays at the factor", mutate: (p) => ({ ...p, mr: "noRoughness" }),
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", (t) => [t[0], 255, t[2], t[3]]),
    appliesTo: (p) => p.property === "metallicRoughness" && p.variant === "b"
  },
  {
    id: "ignores-metallic-roughness-factors", covers: ["material.pbrMetallicRoughness.metallicFactor", "material.pbrMetallicRoughness.roughnessFactor"],
    description: "metallicFactor / roughnessFactor ignored (treated as 1)", mutate: (p) => ({ ...p, mrFactors: "ignored" }),
    rewrite: (j) => j.materials.forEach((m: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (PAIR_MATS.includes(m.name)) { delete m.pbrMetallicRoughness.metallicFactor; delete m.pbrMetallicRoughness.roughnessFactor; }
    }),
    appliesTo: (p) => p.property === "metallicRoughnessFactors"
  },
  {
    id: "decodes-mr-as-srgb", covers: [...MR_IDS, "behaviour.srgb-color-textures"],
    description: "metallicRoughnessTexture is wrongly decoded with the sRGB transfer function (it is linear data)", mutate: (p) => ({ ...p, linearAsSrgb: true }),
    rewrite: (j) => mapSlotImages(j, "metallicRoughness", mapRgb(asSrgb)),
    appliesTo: (p) => p.property === "metallicRoughness" && p.variant === "b"
  },
  {
    id: "ignores-normalTexture", covers: ["material.normalTexture", "mesh.primitive.attributes=NORMAL", "mesh.primitive.attributes=TANGENT"], description: "normalTexture ignored (flat shading)", mutate: (p) => ({ ...p, normalTexture: "ignored" }),
    rewrite: (j) => dropSlot(j, "normal"), appliesTo: (p) => p.property === "normalScale"
  },
  {
    id: "ignores-normal-scale", covers: ["material.normalTextureInfo.scale"], description: "normalTexture.scale ignored (treated as 1)", mutate: (p) => ({ ...p, normalScale: "ignored" }),
    rewrite: (j) => j.materials.forEach((m: any) => m.normalTexture && delete m.normalTexture.scale), // eslint-disable-line @typescript-eslint/no-explicit-any
    appliesTo: (p) => p.property === "normalScale" && p.variant === "b"
  },
  {
    id: "decodes-normal-as-srgb", covers: ["material.normalTexture", "behaviour.srgb-color-textures"],
    description: "normalTexture is wrongly decoded with the sRGB transfer function (it is linear data)", mutate: (p) => ({ ...p, linearAsSrgb: true }),
    rewrite: (j) => mapSlotImages(j, "normal", mapRgb(asSrgb)), appliesTo: (p) => p.property === "normalScale"
  }
];

const occlusionMutants: Mutant[] = [
  {
    id: "ignores-occlusionTexture", covers: ["material.occlusionTexture"], description: "occlusionTexture ignored (no ambient occlusion)", mutate: (p) => ({ ...p, occlusionTexture: "ignored" }),
    rewrite: (j) => dropSlot(j, "occlusion")
  },
  {
    id: "ignores-occlusion-strength", covers: ["material.occlusionTextureInfo.strength"], description: "occlusionTexture.strength ignored (treated as 1)", mutate: (p) => ({ ...p, occlusionStrength: "ignored" }),
    rewrite: (j) => j.materials.forEach((m: any) => m.occlusionTexture && delete m.occlusionTexture.strength), // eslint-disable-line @typescript-eslint/no-explicit-any
    appliesTo: (p) => p.variant === "b"
  },
  {
    id: "reads-occlusion-from-G", covers: ["material.occlusionTexture"], description: "occlusionTexture read from the G channel instead of R", mutate: (p) => ({ ...p, occlusionChannel: "G" }),
    rewrite: (j) => mapSlotImages(j, "occlusion", (t) => [t[1], t[1], t[2], t[3]])
  },
  {
    id: "decodes-occlusion-as-srgb", covers: ["material.occlusionTexture", "behaviour.srgb-color-textures"],
    description: "occlusionTexture is wrongly decoded with the sRGB transfer function (it is linear data)", mutate: (p) => ({ ...p, linearAsSrgb: true }),
    rewrite: (j) => mapSlotImages(j, "occlusion", mapRgb(asSrgb)),
    appliesTo: (p) => p.variant === "a" // variant b's texel is too close to 1 for the decode to move the shading visibly
  }
];

/** Shared build of both modules: reference swatch left, test swatch right, two comparePair markers. */
function buildPair(d: Design, cell: CellBuilder): void {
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
  const box = (x: number) => cell.boxOf([x, 0.05], size, 1);
  // two comparePair markers, one per swatch: the harness compares their mean colours in the real render
  cell.addMarker({ id: "reference", oracle: "comparePair", box: box(-0.235), expected: "green" });
  cell.addMarker({
    id: "test", oracle: "comparePair", pairWith: "reference", box: box(0.235), expected: "green",
    samplePoints: [{ s: 0.5, t: 0.5 }], sim: { a: d.a, b: d.b } satisfies PairSim
  });
}
/** green when the two swatches would look identical under the viewer, red when they differ. */
function simulatePairs(markers: MarkerMeta[], viewer: Params): Colour[][] {
  return markers.map((m) => (m.sim ? [pairMatches(m.sim as PairSim, viewer) ? "green" : "red"] : ["green"]));
}

export const materialPbr: FeatureModule = registerFeature({
  id: "material.pbr",
  group: "Material_PBR",
  summary: "Lit comparePair: metallicRoughness texture channels (B metal, G rough), factors and normal texture scale; the test swatch must match its reference swatch under a directional light.",
  axes: [
    { name: "property", values: [...PROPERTIES] },
    { name: "variant", values: ["a", "b"] }
  ],
  oracle: "comparePair",
  covers: [
    ...MR_IDS,
    "material.normalTexture",
    "material.normalTextureInfo.scale",
    "mesh.primitive.attributes=NORMAL",
    "mesh.primitive.attributes=TANGENT",
    "behaviour.srgb-color-textures"
  ],
  coverWhere: {
    "material.pbrMetallicRoughness.metallicFactor": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.pbrMetallicRoughness.roughnessFactor": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.pbrMetallicRoughness.metallicRoughnessTexture": { property: ["metallicRoughness", "metallicRoughnessFactors"] },
    "material.normalTexture": { property: ["normalScale"] },
    "material.normalTextureInfo.scale": { property: ["normalScale"] },
    "mesh.primitive.attributes=NORMAL": { property: ["normalScale"] },
    "mesh.primitive.attributes=TANGENT": { property: ["normalScale"] },
    "behaviour.srgb-color-textures": { property: ["metallicRoughness", "normalScale"], variant: ["b"] }
  },
  coverNotes: {
    "behaviour.srgb-color-textures": "linear data textures (metallicRoughness, normal) must NOT be sRGB-decoded; the base colour / emissive half is covered by texture.colorSpace"
  },
  golden: true,
  lighting: "lit",
  mutants,
  build: (p, cell) => buildPair(designOf(p), cell),
  simulate: simulatePairs
});

export const materialOcclusion: FeatureModule = registerFeature({
  id: "material.occlusion",
  group: "Material_Occlusion",
  summary: "comparePair under the furnace staging (a uniform white environment = indirect light only; the occlusion texture dims indirect light, Specification.adoc l.2885-2889): occlusionTexture (R channel, linear) and occlusionTexture.strength against a baseColorFactor pre-multiplied by the effective occlusion.",
  axes: [{ name: "variant", values: ["a", "b"] }],
  oracle: "comparePair",
  covers: ["material.occlusionTexture", "material.occlusionTextureInfo.strength", "behaviour.srgb-color-textures"],
  coverWhere: { "material.occlusionTextureInfo.strength": { variant: ["b"] } },
  coverNotes: { "behaviour.srgb-color-textures": "linear data textures (here occlusion) must NOT be sRGB-decoded" },
  golden: true,
  lighting: "furnace",
  mutants: occlusionMutants,
  build: (p, cell) => buildPair(occlusionDesign(p), cell),
  simulate: simulatePairs
});
