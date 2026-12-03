/**
 * Material_SlotChannels (material.slotChannels): for the emissive, normal, occlusion and metallic-roughness slots,
 *   case texCoord1   `texCoord` selects the UV set of THAT slot (l.2665; the audit found only baseColor tested): TEXCOORD_0 lands on the BAD texel, TEXCOORD_1 on the GOOD one,
 *   case channels    the channels the spec says to ignore are ignored: emissive alpha (l.2791), metallic-roughness R and A (l.2740), normal alpha (l.2871), occlusion G, B and A (l.2889).
 *                    The texel has alpha 0 and decoy values in every ignored channel; a viewer that premultiplies (RGB x alpha = 0), discards alpha-0 texels' RGB or reads a wrong
 *                    channel shows the BAD look.
 * The probes (src/features/slotCommon.ts) are green for the correct reading and RED for the wrong one in the staging that makes the slot visible:
 * flat (emissive), "asset" (normal: a directional light declared by the asset), "furnace" (occlusion; metallic-roughness through a transmissive plate that only a metal blocks).
 * Mutants are JSON rewrites (the slot's texCoord dropped, the image re-encoded with the wrong channel read or the alpha premultiplied); the CPU model `slotClass` shows each
 * not green (red wherever the probe is binary).
 */
import { addScenery, addProbePlate, CHANNEL_TEXELS, extsOf, lightingOf, probeSpec, pruneExtensions, slotClass, strip, TEXELS, type Slot, PROBE_POINTS, TR, LIGHTS } from "./slotCommon";
import { mapSlotImages, slotInfo, type Slot as RSlot } from "./rewrite";
import { NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { Colour, MarkerMeta } from "../oracle/types";
import type { RGBA } from "../raster/image";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const SLOTS: Slot[] = ["emissive", "normal", "occlusion", "metallicRoughness"];
const WIN0 = { u: [0.05, 0.45] as [number, number], v: [0, 1] as [number, number] };
const WIN1 = { u: [0.55, 0.95] as [number, number], v: [0, 1] as [number, number] };

type ViewerId = "correct" | "ignores-texCoord" | "premultiplies-alpha" | "reads-green-as-occlusion" | "reads-alpha-as-occlusion" | "reads-red-as-metalness" | "reads-alpha-as-metalness";
/** The texel the slot reads, as the viewer sees it (case channels: the decoy texel transformed by the viewer's mistake). */
const premultiply = (t: RGBA): RGBA => [Math.round((t[0] * t[3]) / 255), Math.round((t[1] * t[3]) / 255), Math.round((t[2] * t[3]) / 255), t[3]];
const channelFix: Record<string, (t: RGBA) => RGBA> = {
  "premultiplies-alpha": premultiply,
  // the value of the slot is taken from another channel of the same texel
  "reads-green-as-occlusion": (t) => [t[1], t[1], t[1], t[3]],
  "reads-alpha-as-occlusion": (t) => [t[3], t[3], t[3], t[3]],
  "reads-red-as-metalness": (t) => [t[0], t[1], t[0], t[3]],
  "reads-alpha-as-metalness": (t) => [t[0], t[1], t[3], t[3]]
};
export function viewerTexel(p: Params, v: ViewerId): RGBA {
  const slot = p.slot as Slot;
  if (p.case === "texCoord1") return v === "ignores-texCoord" ? TEXELS[slot].bad : TEXELS[slot].good;
  const t = CHANNEL_TEXELS[slot]!;
  return v in channelFix ? channelFix[v](t) : t;
}
const classOf = (p: Params, v: ViewerId): Colour => slotClass(p.slot as Slot, viewerTexel(p, v));

const applies: Record<string, (p: Params) => boolean> = {
  "ignores-texCoord": (p) => p.case === "texCoord1",
  "premultiplies-alpha": (p) => p.case === "channels",
  "reads-green-as-occlusion": (p) => p.case === "channels" && p.slot === "occlusion",
  "reads-alpha-as-occlusion": (p) => p.case === "channels" && p.slot === "occlusion",
  "reads-red-as-metalness": (p) => p.case === "channels" && p.slot === "metallicRoughness",
  "reads-alpha-as-metalness": (p) => p.case === "channels" && p.slot === "metallicRoughness"
};
const effective = (id: ViewerId) => (p: Params): boolean => applies[id](p) && classOf(p, id) !== "green";

const TEXCOORD_COVERS: Record<Slot, string> = {
  emissive: "behaviour.texcoord-emissive-slot", normal: "behaviour.texcoord-normal-slot", occlusion: "behaviour.texcoord-occlusion-slot",
  metallicRoughness: "behaviour.texcoord-metallic-roughness-slot", transmission: ""
};
function rewriteOf(id: ViewerId) {
  return (json: GltfJson, p: Params): void => {
    const slot = p.slot as RSlot;
    if (id === "ignores-texCoord") {
      for (const m of json.materials ?? []) { const info = slotInfo(m, slot); if (info) delete info.texCoord; }
      return;
    }
    mapSlotImages(json, slot, channelFix[id]);
  };
}
const spec: { id: Exclude<ViewerId, "correct">; description: string; covers: string[] }[] = [
  { id: "ignores-texCoord", description: "the slot's texCoord is ignored: TEXCOORD_0 is read (the BAD texel)", covers: ["material.textureInfo.texCoord", ...Object.values(TEXCOORD_COVERS).filter(Boolean)] },
  { id: "premultiplies-alpha", description: "the texture is premultiplied by its alpha (or alpha-0 texels lose their colour): RGB x 0", covers: ["behaviour.emissive-alpha-ignored", "behaviour.normal-alpha-ignored", "behaviour.occlusion-gba-ignored", "behaviour.metallic-roughness-red-alpha-ignored"] },
  { id: "reads-green-as-occlusion", description: "the occlusion value is read from the green channel instead of red", covers: ["behaviour.occlusion-gba-ignored"] },
  { id: "reads-alpha-as-occlusion", description: "the occlusion value is read from the alpha channel instead of red", covers: ["behaviour.occlusion-gba-ignored"] },
  { id: "reads-red-as-metalness", description: "the metalness is read from the red channel instead of blue", covers: ["behaviour.metallic-roughness-red-alpha-ignored"] },
  { id: "reads-alpha-as-metalness", description: "the metalness is read from the alpha channel instead of blue", covers: ["behaviour.metallic-roughness-red-alpha-ignored"] }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id, description: s.description, covers: s.covers,
  mutate: (p) => (effective(s.id)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: effective(s.id),
  rewrite: rewriteOf(s.id)
}));

export const materialSlotChannels: FeatureModule = registerFeature({
  id: "material.slotChannels",
  group: "Material_SlotChannels",
  summary: "texCoord of the emissive / normal / occlusion / metallic-roughness slots, and the channels each slot ignores (alpha, R, G, B): green probes that turn red when the slot is mis-read.",
  axes: [
    { name: "slot", values: SLOTS },
    { name: "case", values: ["texCoord1", "channels"] }
  ],
  oracle: "reveal",
  sheet: false,
  lighting: (p) => lightingOf(p.slot as Slot),
  minVersion: "2.0",
  extensionsUsed: [LIGHTS, TR],
  covers: [
    "material.textureInfo.texCoord", "material.emissiveTexture", "material.normalTexture", "material.occlusionTexture", "material.pbrMetallicRoughness.metallicRoughnessTexture",
    "behaviour.texcoord-emissive-slot", "behaviour.texcoord-normal-slot", "behaviour.texcoord-occlusion-slot", "behaviour.texcoord-metallic-roughness-slot",
    "behaviour.emissive-alpha-ignored", "behaviour.normal-alpha-ignored", "behaviour.occlusion-gba-ignored", "behaviour.metallic-roughness-red-alpha-ignored",
    "mesh.primitive.attributes=TEXCOORD_1", "KHR_lights_punctual/light.type=directional", "KHR_materials_transmission/behaviour.metallic-blocks-transmission"
  ],
  coverWhere: {
    "material.textureInfo.texCoord": { case: ["texCoord1"] },
    "material.emissiveTexture": { slot: ["emissive"] },
    "material.normalTexture": { slot: ["normal"] },
    "material.occlusionTexture": { slot: ["occlusion"] },
    "material.pbrMetallicRoughness.metallicRoughnessTexture": { slot: ["metallicRoughness"] },
    "behaviour.texcoord-emissive-slot": { slot: ["emissive"], case: ["texCoord1"] },
    "behaviour.texcoord-normal-slot": { slot: ["normal"], case: ["texCoord1"] },
    "behaviour.texcoord-occlusion-slot": { slot: ["occlusion"], case: ["texCoord1"] },
    "behaviour.texcoord-metallic-roughness-slot": { slot: ["metallicRoughness"], case: ["texCoord1"] },
    "behaviour.emissive-alpha-ignored": { slot: ["emissive"], case: ["channels"] },
    "behaviour.normal-alpha-ignored": { slot: ["normal"], case: ["channels"] },
    "behaviour.occlusion-gba-ignored": { slot: ["occlusion"], case: ["channels"] },
    "behaviour.metallic-roughness-red-alpha-ignored": { slot: ["metallicRoughness"], case: ["channels"] },
    "mesh.primitive.attributes=TEXCOORD_1": { case: ["texCoord1"] },
    "KHR_lights_punctual/light.type=directional": "implicit",
    "KHR_materials_transmission/behaviour.metallic-blocks-transmission": "implicit"
  },
  coverNotes: {
    "behaviour.occlusion-gba-ignored": "furnace staging (uniform white environment): Babylon.js applies the occlusion texture to environment light only, which the furnace provides",
    "KHR_lights_punctual/light.type=directional": "the normal probes are lit by one directional light declared by the asset",
    "KHR_materials_transmission/behaviour.metallic-blocks-transmission": "the metallic-roughness probes show a metal through a transmissive plate: only the metal refuses to transmit"
  },
  mutants,
  finalize(p, doc) { pruneExtensions(doc, extsOf(p.slot as Slot)); },
  build(p, cell) {
    const slot = p.slot as Slot;
    const tc1 = p.case === "texCoord1";
    const img = tc1 ? strip(TEXELS[slot].bad, TEXELS[slot].good) : strip(CHANNEL_TEXELS[slot]!, CHANNEL_TEXELS[slot]!);
    const t = { img: { name: `slot_${slot}_${p.case}`, image: img }, sampler: NEAREST_CLAMP, ...(tc1 ? { texCoord: 1 as const } : {}) };
    addScenery(cell, slot);
    addProbePlate(cell, slot, { material: probeSpec(slot, t), uv0: WIN0, ...(tc1 ? { uv1: WIN1 } : {}) });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const c = classOf(viewer, (viewer.viewer as ViewerId | undefined) ?? "correct");
    return markers.map(() => PROBE_POINTS.map(() => c));
  }
});
