/**
 * Probes for the texture SLOTS of a material (emissive, normal, occlusion, metallic-roughness and the transmission extension texture), shared by
 * material.slotChannels (texCoord per slot, ignored channels) and ext.textureTransformSlots (KHR_texture_transform on every slot).
 *
 * One plate whose slot texture holds a GOOD texel (the correct reading shows GREEN) and a BAD texel (a mis-read slot shows RED). The plate's other terms
 * are fixed so that the slot value alone decides, in the staging that makes the slot visible:
 *   emissive  (flat staging)          base (TINT, 0, 0) + emissiveFactor (1,1,1) x texel: GOOD (0, 215, 80) = green, BAD (230, 30, 30) = red
 *   normal    ("asset" staging)       one directional light shining straight at the plate (KHR_lights_punctual); base (0, 1, 0.1) + emissive tint (TINT, 0, 0):
 *                                     GOOD = flat normal (lit, green), BAD = a normal lying in the plane (N.L = 0: unlit, only the dark-red tint, RED)
 *   occlusion ("furnace" staging)     base (0, 0.6, 0.1) + tint: GOOD R = 255 (unoccluded, green), BAD R = 0 (fully occluded, only the tint, RED)
 *   metallicRoughness (furnace)       a transmissive plate (KHR_materials_transmission, factor 1, base (0.3, 1, 0.3)) over a RED backdrop, metallicFactor 1 x texel B:
 *                                     GOOD B = 255 (a metal does not transmit, the plate reflects its green), BAD B = 0 (it transmits: the red backdrop through the tint, RED)
 *   transmission (furnace)            the same plate, metallic 0, transmissionFactor 1 x transmissionTexture R: GOOD R = 0 (opaque, green), BAD R = 255 (red backdrop)
 * `slotClass` is the CPU model of those looks (the sRGB class at every sample point is the same: the texel is uniform over the probe).
 */
import { extTex, type MatSpec, type TexSlot } from "../cell/materialQuad";
import { addMaterialQuad } from "../cell/materialQuad";
import type { CellBuilder } from "../cell/cell";
import { linearToSrgb8, srgbToLinear } from "../oracle/material";
import type { Colour, SamplePoint } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { addBackdrop } from "./khr/common";

export type Slot = "emissive" | "normal" | "occlusion" | "metallicRoughness" | "transmission";
export const TR = "KHR_materials_transmission";
export const LIGHTS = "KHR_lights_punctual";
/** The dark-red term every probe carries: unlit / occluded / not emitting, it is all that shows (linear 0.2 = sRGB 124: RED even with a little engine specular on top). */
const TINT = 0.2;

export const TEXELS: Record<Slot, { good: RGBA; bad: RGBA }> = {
  emissive: { good: [0, 215, 80, 255], bad: [230, 30, 30, 255] },
  normal: { good: [128, 128, 255, 255], bad: [255, 128, 128, 255] },
  occlusion: { good: [255, 255, 255, 255], bad: [0, 255, 255, 255] },
  metallicRoughness: { good: [255, 0, 255, 255], bad: [255, 0, 0, 255] },
  transmission: { good: [0, 255, 255, 255], bad: [255, 255, 255, 255] }
};
/** A texel whose IGNORED channels would change the slot if they were read: the value channel is GOOD, every ignored channel (and alpha 0) is BAD. */
export const CHANNEL_TEXELS: Partial<Record<Slot, RGBA>> = {
  emissive: [0, 215, 80, 0],
  normal: [128, 128, 255, 0],
  occlusion: [255, 0, 0, 0],
  metallicRoughness: [0, 0, 255, 0]
};

export const lightingOf = (slot: Slot): "asset" | "furnace" | undefined => (slot === "normal" ? "asset" : slot === "emissive" ? undefined : "furnace");
export const extsOf = (slot: Slot): string[] => (slot === "normal" ? [LIGHTS] : slot === "metallicRoughness" || slot === "transmission" ? [TR] : []);
export const plateSize = (slot: Slot): number => (slot === "metallicRoughness" || slot === "transmission" ? 0.6 : 0.84);

/** The probe's material for a slot texture. */
export function probeSpec(slot: Slot, t: TexSlot): MatSpec {
  const common = { name: "probe", metallicFactor: 0, roughnessFactor: 1 };
  switch (slot) {
    case "emissive": return { ...common, baseColorFactor: [TINT, 0, 0, 1], emissiveFactor: [1, 1, 1], emissiveTex: t };
    case "normal": return { ...common, baseColorFactor: [0, 1, 0.1, 1], emissiveFactor: [TINT, 0, 0], normalTex: t };
    case "occlusion": return { ...common, baseColorFactor: [0, 0.6, 0.1, 1], emissiveFactor: [TINT, 0, 0], occlusionTex: t };
    case "metallicRoughness": return { ...common, baseColorFactor: [0.3, 1, 0.3, 1], metallicFactor: 1, mrTex: t, extensions: { [TR]: { transmissionFactor: 1 } } };
    case "transmission": return { ...common, baseColorFactor: [0.3, 1, 0.3, 1], roughnessFactor: 0, extensions: { [TR]: { transmissionFactor: 1, transmissionTexture: extTex(t) } } };
  }
}

/** The scenery of a slot: the light of the normal probe, the red backdrop of the transmissive probes. */
export function addScenery(cell: CellBuilder, slot: Slot): void {
  if (slot === "normal") {
    const doc = cell.scene.doc;
    (doc.json.extensions ??= {})[LIGHTS] = { lights: [{ type: "directional", intensity: Math.round(0.9 * Math.PI * 1000) / 1000 }] };
    cell.addChild(doc.push("nodes", { name: "light", extensions: { [LIGHTS]: { light: 0 } } }));
  }
  if (slot === "metallicRoughness" || slot === "transmission") addBackdrop(cell, "backdrop", [0, 0], [0.5, 0.5], [1, 0, 0], 1);
}

/** Keep only the extensions the cell uses in `extensionsUsed` (a module lists the union for the coverage matrix). */
export function pruneExtensions(doc: { json: Record<string, any> }, keep: string[]): void { // eslint-disable-line @typescript-eslint/no-explicit-any
  const used = (doc.json.extensionsUsed as string[] | undefined)?.filter((e) => keep.includes(e) || !LIGHTS_AND_TR.includes(e));
  if (used?.length) doc.json.extensionsUsed = used;
  else delete doc.json.extensionsUsed;
}
const LIGHTS_AND_TR = [LIGHTS, TR];

/** Sample points inside the plate (the texel is uniform, so the class is the same everywhere; the harness reads patches around them). */
export const PROBE_POINTS: SamplePoint[] = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];

export function addProbePlate(cell: CellBuilder, slot: Slot, o: { material: MatSpec; uv0: { u: [number, number]; v: [number, number] }; uv1?: { u: [number, number]; v: [number, number] } }): void {
  const size = plateSize(slot);
  addMaterialQuad(cell, { name: "probe", center: [0, 0], size: [size, size], layer: 2, material: o.material, uv0: o.uv0, ...(o.uv1 ? { uv1: o.uv1 } : {}), ...(slot === "normal" ? { tangent: true } : {}) });
  cell.addMarker({ id: "probe", oracle: "reveal", box: cell.boxOf([0, 0], [size, size], 2), expected: "green", samplePoints: PROBE_POINTS });
}

/* ---------- the CPU model ---------- */
const enc = (c: number[]): [number, number, number] => [linearToSrgb8(c[0]), linearToSrgb8(c[1]), linearToSrgb8(c[2])];
const dec = (b: number): number => srgbToLinear(b);
/** The sRGB class a conforming viewer shows when the slot texel reads `t` (null: the slot has no texture, every channel reads 1.0). */
export function slotClass(slot: Slot, t: RGBA | null): Colour {
  const tt: RGBA = t ?? [255, 255, 255, 255];
  switch (slot) {
    case "emissive": return classifyColour(enc([TINT + dec(tt[0]), dec(tt[1]), dec(tt[2])])) as Colour;
    case "normal": {
      const n = [(2 * tt[0]) / 255 - 1, (2 * tt[1]) / 255 - 1, (2 * tt[2]) / 255 - 1];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      const nl = t ? Math.max(0, n[2] / l) : 1;
      return classifyColour(enc([TINT, 0.9 * nl, 0.09 * nl])) as Colour;
    }
    case "occlusion": { const o = tt[0] / 255; return classifyColour(enc([TINT, 0.6 * o, 0.1 * o])) as Colour; }
    case "metallicRoughness": return tt[2] / 255 >= 0.5 ? "green" : "red";
    case "transmission": return tt[0] / 255 < 0.5 ? "green" : "red";
  }
}

/** Atlas / strip images of a slot. */
export const strip = (a: RGBA, b: RGBA): RGBAImage => { const i = new RGBAImage(2, 1, a); i.set(1, 0, b); return i; };
