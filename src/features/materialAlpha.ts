/**
 * Material_Alpha (material.alphaMode): alphaMode OPAQUE / MASK (cutoff 0.25, default 0.5, 0.75) / BLEND,
 * alpha taken from baseColorFactor.a, the baseColorTexture alpha channel or a COLOR_0 VEC4 alpha.
 *
 * AlphaBlendModeTest technique. Every cell holds two square regions. A region is a solid-colour
 * glyph plate behind (layer 1, opaque) and one in front (layer 2, the material under test):
 *   keeper     front GREEN check, alpha a_k that the CORRECT mode keeps; red X behind.
 *              A viewer that discards it (cutoff too high, MASK read as something else, OPAQUE alpha
 *              honoured) reveals the RED plate.
 *   discarder  front RED X, alpha a_d that the CORRECT mode removes; green check behind.
 *              A viewer that keeps it (cutoff too low, alphaMode ignored) shows the RED plate.
 * Alpha values straddle the cutoffs (0.4 / 0.2 for cutoff 0.25, 0.6 / 0.4 for 0.5, 0.8 / 0.74 for 0.75 (0.74 blended over green is still red-class)),
 * so a wrong default cutoff, a wrong explicit cutoff, MASK-as-OPAQUE and OPAQUE-honours-alpha are all red.
 * OPAQUE: keepers have alpha 0 and 0.4 (must still be opaque). BLEND: a red X with alpha 0 over the check
 * (blended away) plus a green check with alpha 1.
 * MASK treated as BLEND leaves a reddish blend (not green) over the check; it is "other"/red in the simulator.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { simulateStack, type AlphaMode, type Interp, type SimLayer, type StackSim } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import type { RGBAImage } from "../raster/image";
import { FULL_UV, LINEAR_CLAMP, addStackMarker, plateArt } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

export const ALPHA_MODES = ["OPAQUE", "MASK_0.25", "MASK_DEFAULT", "MASK_0.75", "BLEND"] as const;
export const ALPHA_SOURCES = ["factor", "texture", "vertex"] as const;
type Role = { kind: "keeper" | "discarder"; a8: number };

/** Region roles per mode: alpha in 1/255 units (exactly representable in a texture). */
const ROLES: Record<string, [Role, Role]> = {
  OPAQUE: [{ kind: "keeper", a8: 0 }, { kind: "keeper", a8: 102 }],
  "MASK_0.25": [{ kind: "keeper", a8: 102 }, { kind: "discarder", a8: 51 }],
  MASK_DEFAULT: [{ kind: "keeper", a8: 153 }, { kind: "discarder", a8: 102 }],
  "MASK_0.75": [{ kind: "keeper", a8: 204 }, { kind: "discarder", a8: 189 }],
  BLEND: [{ kind: "discarder", a8: 0 }, { kind: "keeper", a8: 255 }]
};

export function parseMode(mode: string): { alphaMode: AlphaMode; cutoff: number; jsonCutoff?: number } {
  if (mode === "OPAQUE") return { alphaMode: "OPAQUE", cutoff: 0.5 };
  if (mode === "BLEND") return { alphaMode: "BLEND", cutoff: 0.5 };
  if (mode === "MASK_DEFAULT") return { alphaMode: "MASK", cutoff: 0.5 };
  const c = Number(mode.slice(5));
  return { alphaMode: "MASK", cutoff: c, jsonCutoff: c };
}

/** Images referenced by the simulator: "plate:check|cross[:a<alpha8>]". */
export function resolveAlphaImage(key: string): RGBAImage {
  const [, kind, a] = key.split(":");
  return plateArt(kind as "check" | "cross", 64, a ? Number(a.slice(1)) : 255);
}

const REGION_X = [-0.235, 0.235];
const SIZE: [number, number] = [0.43, 0.43];
const Y = 0.05;

const interpOf = (viewer: Params): Interp => {
  const m = parseMode(String(viewer.mode));
  const i: Interp = { alphaMode: m.alphaMode, cutoff: m.cutoff };
  if (viewer.alphaSource === "none") i.skip = { factorAlpha: true, texAlpha: true, vcolAlpha: true };
  return i;
};

const mutants: Mutant[] = [
  { id: "ignores-alphaMode", covers: ["material.alphaMode", "material.alphaMode=MASK", "material.alphaMode=BLEND", "material.alphaCutoff"], description: "alphaMode is ignored: everything renders OPAQUE", mutate: (p) => ({ ...p, mode: "OPAQUE" }) },
  {
    id: "wrong-default-cutoff", covers: ["material.alphaMode", "material.alphaMode=MASK", "material.alphaCutoff"],
    description: "an explicit alphaCutoff is ignored and the 0.5 default is used",
    mutate: (p) => ({ ...p, mode: String(p.mode).startsWith("MASK_0") ? "MASK_DEFAULT" : p.mode })
  },
  {
    id: "mask-as-blend", covers: ["material.alphaMode", "material.alphaMode=MASK", "material.alphaMode=BLEND"],
    description: "MASK is rendered as BLEND (alpha mixes instead of cutting)",
    mutate: (p) => ({ ...p, mode: String(p.mode).startsWith("MASK") ? "BLEND" : p.mode })
  },
  { id: "blend-as-opaque", covers: ["material.alphaMode", "material.alphaMode=BLEND"], description: "BLEND is rendered OPAQUE (alpha ignored)", mutate: (p) => ({ ...p, mode: p.mode === "BLEND" ? "OPAQUE" : p.mode }) },
  { id: "opaque-honours-alpha", covers: ["material.alphaMode", "material.alphaMode=OPAQUE"], description: "OPAQUE honours alpha like BLEND (alpha 0 vanishes)", mutate: (p) => ({ ...p, mode: p.mode === "OPAQUE" ? "BLEND" : p.mode }) },
  { id: "mask-as-opaque-high-cutoff", covers: ["material.alphaMode", "material.alphaMode=MASK", "material.alphaCutoff"], description: "MASK with a 0.75 cutoff is read with cutoff 0.5", mutate: (p) => ({ ...p, mode: p.mode === "MASK_0.75" ? "MASK_DEFAULT" : p.mode }) },
  { id: "ignores-alpha-source", covers: ["behaviour.alpha-source-product", "material.pbrMetallicRoughness.baseColorFactor", "material.pbrMetallicRoughness.baseColorTexture", "mesh.primitive.attributes=COLOR_0"], description: "the alpha of the chosen source (factor / texture / COLOR_0) is ignored", mutate: (p) => ({ ...p, alphaSource: "none" }) }
];

export const materialAlpha: FeatureModule = registerFeature({
  id: "material.alphaMode",
  group: "Material_Alpha",
  summary: "alphaMode OPAQUE/MASK(0.25, default, 0.75)/BLEND with alpha from factor, texture or COLOR_0: a red X is cut away to reveal a green check.",
  axes: [
    { name: "mode", values: [...ALPHA_MODES] },
    { name: "alphaSource", values: [...ALPHA_SOURCES] }
  ],
  oracle: "reveal",
  covers: [
    "material.alphaMode",
    "material.alphaMode=OPAQUE",
    "material.alphaMode=MASK",
    "material.alphaMode=BLEND",
    "material.alphaCutoff",
    "behaviour.alpha-source-product",
    "material.pbrMetallicRoughness.baseColorFactor",
    "material.pbrMetallicRoughness.baseColorTexture",
    "mesh.primitive.attributes=COLOR_0"
  ],
  coverWhere: {
    "material.alphaMode=OPAQUE": { mode: ["OPAQUE"] },
    "material.alphaMode=MASK": { mode: ["MASK_0.25", "MASK_DEFAULT", "MASK_0.75"] },
    "material.alphaMode=BLEND": { mode: ["BLEND"] },
    "material.alphaCutoff": { mode: ["MASK_0.25", "MASK_DEFAULT", "MASK_0.75"] },
    "material.pbrMetallicRoughness.baseColorFactor": { alphaSource: ["factor"] },
    "material.pbrMetallicRoughness.baseColorTexture": { alphaSource: ["texture"] },
    "mesh.primitive.attributes=COLOR_0": { alphaSource: ["vertex"] }
  },
  mutants,
  build(p, cell) {
    const mode = parseMode(String(p.mode));
    const roles = ROLES[String(p.mode)];
    roles.forEach((role, i) => {
      const center: [number, number] = [REGION_X[i], Y];
      const frontKind = role.kind === "keeper" ? "check" : "cross";
      const backKind = role.kind === "keeper" ? "cross" : "check";
      const a = role.a8 / 255;
      const mat: MatSpec = { name: `front.${frontKind}` };
      if (mode.alphaMode !== "OPAQUE") mat.alphaMode = mode.alphaMode;
      if (mode.jsonCutoff !== undefined) mat.alphaCutoff = mode.jsonCutoff;
      let q: Parameters<typeof addMaterialQuad>[1];
      const front: SimLayer = { id: "front", uv0: FULL_UV, mat: { alphaMode: mode.alphaMode, cutoff: mode.cutoff } };
      const keyOpaque = `plate:${frontKind}`;
      if (p.alphaSource === "texture") {
        mat.baseTex = { img: { name: `plate_${frontKind}_a${role.a8}`, image: plateArt(frontKind, 64, role.a8) }, sampler: LINEAR_CLAMP };
        front.mat.tex = { image: `plate:${frontKind}:a${role.a8}`, texCoord: 0 };
      } else {
        mat.baseTex = { img: { name: `plate_${frontKind}`, image: plateArt(frontKind) }, sampler: LINEAR_CLAMP };
        front.mat.tex = { image: keyOpaque, texCoord: 0 };
        if (p.alphaSource === "factor") {
          mat.baseColorFactor = [1, 1, 1, a];
          front.mat.factor = [1, 1, 1, a];
        }
      }
      q = { name: `front.${i}`, center, size: SIZE, layer: 2, material: mat, uv0: FULL_UV };
      if (p.alphaSource === "vertex") {
        q.color0 = [1, 1, 1, a];
        front.mat.vcol = [1, 1, 1, a];
      }
      addMaterialQuad(cell, {
        name: `back.${i}`, center, size: SIZE, layer: 1, uv0: FULL_UV,
        material: { name: `back.${backKind}`, baseTex: { img: { name: `plate_${backKind}`, image: plateArt(backKind) }, sampler: LINEAR_CLAMP } }
      });
      addMaterialQuad(cell, q);
      const sim: StackSim = {
        layers: [{ id: "back", uv0: FULL_UV, mat: { tex: { image: `plate:${backKind}`, texCoord: 0 } } }, front]
      };
      addStackMarker(cell, `${role.kind}.${i}`, center, SIZE, 2, sim);
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = interpOf(viewer);
    return markers.map((m) => simulateStack(m, resolveAlphaImage, interp));
  }
});
