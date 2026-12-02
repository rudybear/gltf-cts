/**
 * Texture_ColorSpace (texture.colorSpace): baseColor and emissive textures are sRGB-encoded (Specification.adoc l.2698 and
 * l.2774: "MUST be encoded with the piecewise sRGB transfer function ... SHOULD apply the inverse"), so a viewer must decode
 * them to linear before multiplying by the factors. The other textures are linear (l.2723, 2854, 2872): material.pbr and
 * material.occlusion carry their reverse mutants (a linear texture decoded as sRGB).
 *
 * check=self  A single plate: texel T x factor F in linear space, so the displayed colour is enc(dec(T) * F). The pair (T, F)
 *             was found by exhaustive search over the 8-bit texel and 1/20 factor grid: T = (55, 255, 0), F = (0.95, 0.30, 1):
 *             correct reading shows (54, 149, 0) = green class (G-R = 95); a viewer that does NOT decode (treats the texel as
 *             linear) shows (125, 149, 0), an olive that is NOT green class (G-R = 24). The sRGB curve only ever brightens a
 *             skipped decode, so the flip cannot be pushed to red: the best achievable worst-case margin for a green -> red
 *             flip is -34 (it needs R-G >= 80), the green -> olive flip has margin 35 on both sides. So this mutant is caught
 *             by "not green", not by red; the comparePair variant below is the sharper test.
 * check=pair  Two swatches that a correct viewer shows identically: left = baseColorFactor / emissiveFactor holding the linear
 *             value dec(T) (T = (128, 190, 60)), right = a flat texture of the encoded texel T with factor 1. A viewer that skips
 *             the decode shows (188, 222, 134) instead of (128, 190, 60) on the right, one that decodes twice a darker colour.
 * slot=baseColor | emissive (the emissive cells have a black base colour, so emission is the only light).
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { linearToSrgb8, simulateStack, srgbToLinear, evalStack, type Interp, type StackSim, type SimLayer, type V4 } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { FLAT_POINTS, FULL_UV, NEAREST_CLAMP, addStackMarker, glyphTile } from "./materialCommon";
import { mapSlotImages } from "./rewrite";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

const SELF_T: [number, number, number] = [55, 255, 0];
const SELF_F: [number, number, number] = [0.95, 0.3, 1];
const SELF_FG: RGBA = [180, 255, 60, 255]; // check glyph (not sampled)
const PAIR_T: [number, number, number] = [128, 190, 60];
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const PAIR_LINEAR = PAIR_T.map((c) => r6(srgbToLinear(c))) as [number, number, number];

const selfTile = (): RGBAImage => glyphTile("check", 64, [...SELF_T, 255] as RGBA, SELF_FG);
const pairTile = (): RGBAImage => new RGBAImage(8, 8, [...PAIR_T, 255] as RGBA);
const resolve = (k: string): RGBAImage => (k === "self" ? selfTile() : pairTile());

type Slot = "baseColor" | "emissive";
const matSpec = (name: string, slot: Slot, o: { factor?: [number, number, number]; img?: RGBAImage }): MatSpec => {
  const m: MatSpec = { name };
  if (slot === "baseColor") {
    m.baseColorFactor = [...(o.factor ?? [1, 1, 1]), 1] as V4;
    if (o.img) m.baseTex = { img: { name: `${slot}_tex`, image: o.img }, sampler: NEAREST_CLAMP };
  } else {
    m.baseColorFactor = [0, 0, 0, 1];
    m.emissiveFactor = o.factor ?? [1, 1, 1];
    if (o.img) m.emissiveTex = { img: { name: `${slot}_tex`, image: o.img }, sampler: NEAREST_CLAMP };
  }
  return m;
};
const layerOf = (slot: Slot, image: string | undefined, factor: [number, number, number]): SimLayer => ({
  id: "swatch",
  uv0: FULL_UV,
  mat: slot === "baseColor"
    ? { factor: [...factor, 1] as V4, ...(image ? { tex: { image, texCoord: 0 as const } } : {}) }
    : { factor: [0, 0, 0, 1] as V4, emissive: factor, ...(image ? { emissiveTex: { image, texCoord: 0 as const } } : {}) }
});

interface PairSim { a: StackSim; b: StackSim }

const interpOf = (viewer: Params): Interp => (viewer.colourTextures ? { colourTexturesAs: viewer.colourTextures as "linear" | "twiceSrgb" } : {});
const enc8 = (x: number): number => linearToSrgb8(x / 255);
const MIDDLE = (s: StackSim, viewer: Params): [number, number, number] => evalStack(s, 0.5, 0.5, resolve, interpOf(viewer));

const mutants: Mutant[] = [
  {
    id: "colour-textures-read-as-linear", covers: ["behaviour.srgb-color-textures"],
    description: "baseColor and emissive textures are NOT sRGB-decoded (texel bytes taken as linear values)", mutate: (p) => ({ ...p, colourTextures: "linear" }),
    // a correct viewer reading the rewritten texels (enc of the texel value) sees what this viewer sees in the originals
    rewrite: (j) => {
      const brighten = (t: RGBA): RGBA => [enc8(t[0]), enc8(t[1]), enc8(t[2]), t[3]];
      mapSlotImages(j, "baseColor", brighten, ["swatch", "test"]);
      mapSlotImages(j, "emissive", brighten, ["swatch", "test"]);
    }
  },
  {
    id: "colour-textures-decoded-twice", covers: ["behaviour.srgb-color-textures"],
    description: "baseColor and emissive textures are sRGB-decoded twice (too dark)", mutate: (p) => ({ ...p, colourTextures: "twiceSrgb" }),
    rewrite: (j) => {
      const darken = (t: RGBA): RGBA => [Math.round(srgbToLinear(t[0]) * 255), Math.round(srgbToLinear(t[1]) * 255), Math.round(srgbToLinear(t[2]) * 255), t[3]];
      mapSlotImages(j, "baseColor", darken, ["swatch", "test"]);
      mapSlotImages(j, "emissive", darken, ["swatch", "test"]);
    },
    appliesTo: (p) => p.check === "pair"
  }
];

export const textureColorSpace: FeatureModule = registerFeature({
  id: "texture.colorSpace",
  group: "Texture_ColorSpace",
  summary: "baseColor and emissive textures must be sRGB-decoded before they are multiplied by the factors: a self-verifying green plate (a skipped decode turns it olive) and a pair against the equivalent linear factor.",
  axes: [
    { name: "slot", values: ["baseColor", "emissive"] },
    { name: "check", values: ["self", "pair"] }
  ],
  oracle: "reveal",
  covers: ["behaviour.srgb-color-textures", "material.pbrMetallicRoughness.baseColorTexture", "material.emissiveTexture"],
  coverWhere: {
    "behaviour.srgb-color-textures": { check: ["self", "pair"] },
    "material.pbrMetallicRoughness.baseColorTexture": { slot: ["baseColor"] },
    "material.emissiveTexture": { slot: ["emissive"] }
  },
  coverNotes: { "behaviour.srgb-color-textures": "self check: a skipped decode turns the plate olive (not green class, not red: the sRGB curve cannot flip the dominant channel to red); pair check: strong colour difference" },
  mutants,
  build(p: Params, cell) {
    const slot = p.slot as Slot;
    if (p.check === "self") {
      const center: [number, number] = [0, 0];
      const size: [number, number] = [0.84, 0.84];
      addMaterialQuad(cell, { name: "swatch", center, size, layer: 1, uv0: FULL_UV, material: matSpec("swatch", slot, { factor: SELF_F, img: selfTile() }) });
      addStackMarker(cell, "plate", center, size, 1, { layers: [layerOf(slot, "self", SELF_F)] }, FLAT_POINTS);
      return;
    }
    const size: [number, number] = [0.43, 0.43];
    addMaterialQuad(cell, { name: "reference", center: [-0.235, 0.05], size, layer: 1, material: matSpec("reference", slot, { factor: PAIR_LINEAR }) });
    addMaterialQuad(cell, { name: "test", center: [0.235, 0.05], size, layer: 1, uv0: FULL_UV, material: matSpec("test", slot, { img: pairTile() }) });
    const box = (x: number) => cell.boxOf([x, 0.05], size, 1);
    cell.addMarker({ id: "reference", oracle: "comparePair", box: box(-0.235), expected: "green" });
    cell.addMarker({
      id: "test", oracle: "comparePair", pairWith: "reference", box: box(0.235), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }],
      sim: { a: { layers: [layerOf(slot, undefined, PAIR_LINEAR)] }, b: { layers: [layerOf(slot, "pair", [1, 1, 1])] } } satisfies PairSim
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => {
      if (m.oracle === "comparePair") {
        if (!m.sim) return ["green"] as Colour[];
        const s = m.sim as PairSim;
        const a = MIDDLE(s.a, viewer);
        const b = MIDDLE(s.b, viewer);
        return [Math.max(...a.map((v, i) => Math.abs(v - b[i]))) <= 24 ? "green" : "red"] as Colour[];
      }
      return simulateStack(m, resolve, interpOf(viewer));
    });
  }
});
