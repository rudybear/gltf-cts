/** Object Model pointer sweep modules (interactivity.ptr.*): every KHR_interactivity pointer template is read, written, and its visible effect judged. */
import { defineGridModule as defineGrid, chunk } from "../module";
import type { GridModuleSpec } from "../module";
import { MAX_CELLS } from "../asset";
import { ptrMutants } from "./mutants";
const STATE_CELL = "KHR_animation_pointer state before get and set";
const sets = (s: GridModuleSpec): string[] =>
  (s.groups ? s.groups.flatMap((g) => chunk(g.cells(), MAX_CELLS)) : chunk(s.cells(), MAX_CELLS)).map((_, i) => String(i + 1).padStart(2, "0"));
const defineGridModule = (s: GridModuleSpec) => defineGrid({ ...s, mutants: (setCells) => ptrMutants(setCells, sets(s)) });
import type { CellDef } from "../asset";
import { nodeCells } from "./nodes";
import { structCells } from "./struct";
import { validCells } from "./valid";
import { materialCells } from "./materials";
import { ownCells } from "./own";
import { cameraCells } from "./cameras";
import { animationCells } from "./animation";
import { interpCells, slerpCells } from "./interp";
import { pairCell, type PairDef } from "./pairs";
import { volumePairs } from "./pairTables";
import { gateCell } from "./gates";
import { anisotropyGates, anisotropyRotationGates, iridescenceCrossGates, iridescencePresentGates } from "./gateTablesLit";
import { P } from "./kit";
import { clearcoatGates, clearcoatScaleGates, iorGates, lightGates, sheenGates, pbrEmissive, pbrFurnace, pbrNormal, pbrPeak, specularGates, ttEmissive, ttFurnace, ttNormal, volumeGates } from "./gateTables";

export const interactivityPtrNodes = defineGridModule({
  id: "interactivity.ptr.nodes", group: "Interactivity_Ptr_Nodes",
  summary: "Object Model pointers of glTF nodes: translation, rotation, scale (written; the check plate appears), matrix and globalMatrix (read-only), parent / children, nodes.length, KHR_node_visibility, KHR_node_selectability, KHR_node_hoverability.",
  cells: nodeCells,
  extraExtensions: ["KHR_node_visibility", "KHR_node_selectability", "KHR_node_hoverability"]
});

export const interactivityPtrStruct = defineGridModule({
  id: "interactivity.ptr.struct", group: "Interactivity_Ptr_Struct",
  summary: "Object Model structure pointers: scene / scenes, meshes, primitives, materials, cameras, skins, joints, animations and KHR_lights_punctual lights: lengths, references (ref/eq against the reference read through its own index pointer), boundary indices, read-only writes answered with err.",
  cells: structCells,
  extraExtensions: ["KHR_lights_punctual"]
});

export const interactivityPtrValid = defineGridModule({
  id: "interactivity.ptr.valid", group: "Interactivity_Ptr_Valid",
  summary: "pointer/get isValid and pointer/set err for invalid pointers: negative and out-of-range indices of every Object Model array, null reference and negative integer template parameters, a type that does not match the property, unknown properties. An invalid get returns the type default (NaN).",
  cells: validCells
});

export const interactivityPtrMaterials = defineGridModule({
  id: "interactivity.ptr.materials", group: "Interactivity_Ptr_Materials",
  summary: "Core material Object Model pointers with a visible write: baseColorFactor (alpha MASK), alphaCutoff, emissiveFactor; doubleSided is read-only (write answered with err).",
  cells: materialCells
});

/** Why a property has no self-verifying gate (shown in the coverage matrix for the pair cells that remain). */
const noGate = (defs: () => PairDef[], why: string): Record<string, string> => Object.fromEntries(defs().flatMap((d) => d.tmpl.map((t) => [P(t), why])));
const pairModule = (id: string, group: string, summary: string, defs: () => PairDef[], lighting: "env" | "furnace" | "lit" | undefined, extra: string[], why?: string) =>
  defineGridModule({ id, group, summary, cells: () => defs().map(pairCell), lighting, extraExtensions: extra, ...(why ? { coverNotes: noGate(defs, why) } : {}) });
const WHY_DISPERSION = "dispersion only adds colour fringes at the silhouette of a refracting volume: no uniform region of the probe changes between a green and a not-green class";
export const interactivityPtrPbr = defineGridModule({
  id: "interactivity.ptr.pbr", group: "Interactivity_Ptr_Pbr",
  summary: "Core PBR material pointers written through interactivity, each a self-verifying probe (reveal): metallicFactor (transmissive plate over a red backdrop), occlusionTexture/strength (furnace), KHR_materials_emissive_strength (furnace) and normalTexture/scale (directional light). The probe is authored with a decoy, the graph writes the target, the probe turns green only when the engine renders the write.",
  cells: () => [...pbrFurnace(), ...pbrEmissive(), ...pbrNormal(), ...pbrPeak()].map(gateCell),
  groups: [{ cells: () => [...pbrFurnace(), ...pbrEmissive()].map(gateCell), lighting: "furnace" }, { cells: () => pbrNormal().map(gateCell), lighting: "asset" }, { cells: () => pbrPeak().map(gateCell), lighting: "asset" }],
  extraExtensions: ["KHR_materials_transmission", "KHR_materials_emissive_strength", "KHR_lights_punctual"]
});
export const interactivityPtrTextureTransform = defineGridModule({
  id: "interactivity.ptr.tt", group: "Interactivity_Ptr_TextureTransform",
  summary: "KHR_texture_transform offset / rotation / scale of the core texture slots written with pointer/set; every slot is a self-verifying probe (reveal): the two-texel image shows the BAD texel until the written transform moves the lookup to the GOOD texel (green).",
  cells: () => [...ttFurnace(), ...ttEmissive(), ...ttNormal()].map(gateCell),
  groups: [{ cells: () => [...ttFurnace(), ...ttEmissive()].map(gateCell), lighting: "furnace" }, { cells: () => ttNormal().map(gateCell), lighting: "asset" }],
  extraExtensions: ["KHR_texture_transform", "KHR_materials_transmission", "KHR_lights_punctual"]
});
export const interactivityPtrClearcoat = defineGridModule({
  id: "interactivity.ptr.clearcoat", group: "Interactivity_Ptr_Clearcoat",
  summary: "KHR_materials_clearcoat pointers (factor, roughness, textures and their texture transforms): self-verifying probes. A black dielectric plate with a dark-red tint under a green directional light shows the coat's specular peak (green) only when the written value makes the coat smooth and present.",
  cells: () => [...clearcoatGates(), ...clearcoatScaleGates()].map(gateCell),
  groups: [{ cells: () => clearcoatGates().map(gateCell), lighting: "asset" }, { cells: () => clearcoatScaleGates().map(gateCell), lighting: "asset" }],
  extraExtensions: ["KHR_materials_clearcoat", "KHR_texture_transform", "KHR_lights_punctual"]
});
export const interactivityPtrIridescence = defineGridModule({
  id: "interactivity.ptr.iridescence", group: "Interactivity_Ptr_Iridescence",
  summary: "KHR_materials_iridescence pointers (factor, ior, thickness min / max, textures and their texture transforms): self-verifying probes under directional lights (a thin film of ior 5 lifts the reflectance of a glossy dielectric about 20 times: one green light over a red bed for factor / ior / texture, a red and a green light whose reflectance the film thickness decides for thickness min / max / texture).",
  cells: () => [...iridescencePresentGates(), ...iridescenceCrossGates()].map(gateCell),
  // one asset per group: engines with a known gap in one property (Babylon: factor 0 at load, Sample Renderer: texture transforms of extension textures) fail only that asset
  groups: [
    { cells: () => iridescencePresentGates().filter((d) => d.id.endsWith("/iridescenceFactor")).map(gateCell), lighting: "asset" },
    { cells: () => iridescencePresentGates().filter((d) => d.id.endsWith("/iridescenceIor")).map(gateCell), lighting: "asset" },
    { cells: () => iridescencePresentGates().filter((d) => d.id.includes("/iridescenceTexture")).map(gateCell), lighting: "asset" },
    { cells: () => iridescenceCrossGates().filter((d) => !d.id.includes("/iridescenceThicknessTexture")).map(gateCell), lighting: "asset" },
    { cells: () => iridescenceCrossGates().filter((d) => d.id.includes("/iridescenceThicknessTexture")).map(gateCell), lighting: "asset" }
  ],
  extraExtensions: ["KHR_materials_iridescence", "KHR_texture_transform", "KHR_lights_punctual"]
});
export const interactivityPtrSheen = defineGridModule({
  id: "interactivity.ptr.sheen", group: "Interactivity_Ptr_Sheen",
  summary: "KHR_materials_sheen pointers (colour, roughness, textures and their texture transforms): self-verifying probes under a white directional light at 75 degrees (a green sheen shows green on the dark-red tint, a red sheen or none shows red).",
  cells: () => sheenGates().map(gateCell), lighting: "asset",
  extraExtensions: ["KHR_materials_sheen", "KHR_texture_transform", "KHR_lights_punctual"]
});
export const interactivityPtrSpecular = defineGridModule({
  id: "interactivity.ptr.specular", group: "Interactivity_Ptr_Specular",
  summary: "KHR_materials_specular pointers (factor, colour, textures and their texture transforms): self-verifying probes under a green directional light (the specular peak shows only when the written value keeps the specular F0).",
  cells: () => specularGates().map(gateCell), lighting: "asset",
  extraExtensions: ["KHR_materials_specular", "KHR_texture_transform", "KHR_lights_punctual"]
});
export const interactivityPtrMisc = defineGridModule({
  id: "interactivity.ptr.misc", group: "Interactivity_Ptr_Misc",
  summary: "KHR_materials_ior (specular-peak probe: ior 1 has F0 0, 1.5 shows the green peak) and KHR_materials_anisotropy pointers (strength, rotation, texture and its transforms): self-verifying probes under a green and a red directional light whose highlight directions differ by 90 degrees (the lobe stretched along the written direction shows the green light).",
  cells: () => [...iorGates(), ...anisotropyGates(), ...anisotropyRotationGates()].map(gateCell),
  groups: [
    { cells: () => iorGates().map(gateCell), lighting: "asset" },
    { cells: () => anisotropyGates().filter((d) => !d.id.includes("/anisotropyTexture")).map(gateCell), lighting: "asset" },
    { cells: () => anisotropyGates().filter((d) => d.id.includes("/anisotropyTexture")).map(gateCell), lighting: "asset" },
    { cells: () => anisotropyRotationGates().map(gateCell), lighting: "asset" }
  ],
  extraExtensions: ["KHR_materials_ior", "KHR_materials_anisotropy", "KHR_texture_transform", "KHR_lights_punctual"]
});
export const interactivityPtrVolume = defineGridModule({
  id: "interactivity.ptr.volume", group: "Interactivity_Ptr_Volume",
  summary: "KHR_materials_transmission and KHR_materials_volume pointers (transmission factor / texture, thickness, attenuation distance / colour, thickness texture): self-verifying probes under the uniform furnace environment over an opaque backdrop.",
  cells: () => volumeGates().map(gateCell),
  lighting: "furnace",
  extraExtensions: ["KHR_materials_transmission", "KHR_materials_volume", "KHR_texture_transform"]
});
export const interactivityPtrDispersion = pairModule("interactivity.ptr.dispersion", "Interactivity_Ptr_Dispersion", "KHR_materials_dispersion pointer (pair comparison: no binary visible effect, see docs/interactivity-notes.md).", () => volumePairs().filter((d) => d.id.includes("dispersion")), "furnace", ["KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_ior", "KHR_materials_dispersion"], WHY_DISPERSION);
export const interactivityPtrLights = defineGridModule({
  id: "interactivity.ptr.lights", group: "Interactivity_Ptr_Lights",
  summary: "KHR_lights_punctual pointers (color, intensity, range, spot inner / outer cone angle): every probe plate is lit by its own light, green when the written value lights it (red tint when unlit, red when lit by the decoy colour).",
  cells: () => lightGates().map(gateCell), lighting: "asset",
  extraExtensions: ["KHR_lights_punctual"]
});

export const interactivityPtrOwn = defineGridModule({
  id: "interactivity.ptr.own", group: "Interactivity_Ptr_Own",
  summary: "Object Model pointers defined by KHR_interactivity: asset version and extension capabilities, implementation limits, active camera, delay and event references (read-only).",
  cells: ownCells,
  extraExtensions: ["KHR_node_visibility"]
});

export const interactivityPtrInterpolate = defineGridModule({
  id: "interactivity.ptr.interpolate", group: "Interactivity_Ptr_Interpolate",
  summary: "pointer/interpolate: node translation / scale / rotation (slerp), alphaCutoff, baseColorFactor and emissiveFactor interpolated with cubic Bezier easings (smooth, linear, out) checked against the closed-form easing tick by tick, `done` timing, exact final value, and the err flow for invalid durations, control points, read-only and unresolvable pointers.",
  cells: () => [...interpCells(), ...slerpCells()],
  groups: [{ cells: interpCells }, { cells: slerpCells }]
});

export const interactivityPtrCameras = defineGridModule({
  id: "interactivity.ptr.cameras", group: "Interactivity_Ptr_Cameras",
  summary: "Camera Object Model pointers: perspective yfov / aspectRatio / znear / zfar and orthographic xmag / ymag / znear / zfar are read, written and read back (write-only effect: the camera is not rendered through).",
  cells: cameraCells
});

export const interactivityPtrAnimation = defineGridModule({
  id: "interactivity.ptr.animation", group: "Interactivity_Ptr_Animation",
  summary: "animation/start (speed, start / end time, reverse, loop with end = Infinity, restart), animation/stop, animation/stopAt, their err flows, the animation state pointers (isPlaying, minTime, maxTime, playhead, virtualPlayhead; [i] and {r} templates) and KHR_animation_pointer channels animating material properties while the graph reads them.",
  cells: animationCells,
  // its own asset: the three.js adapter does not return the animation state at get time (expected-failures.json), the other cells stay asserted
  groups: [{ cells: () => animationCells().filter((c) => c.id !== STATE_CELL) }, { cells: () => animationCells().filter((c) => c.id === STATE_CELL) }],
  extraExtensions: ["KHR_animation_pointer"]
});
