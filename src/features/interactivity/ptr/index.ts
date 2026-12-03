/** Object Model pointer sweep modules (interactivity.ptr.*): every KHR_interactivity pointer template is read, written, and its visible effect judged. */
import { defineGridModule as defineGrid, chunk } from "../module";
import type { GridModuleSpec } from "../module";
import { MAX_CELLS } from "../asset";
import { ptrMutants } from "./mutants";
const sets = (cells: () => CellDef[]): string[] => chunk(cells(), MAX_CELLS).map((_, i) => String(i + 1).padStart(2, "0"));
const defineGridModule = (s: GridModuleSpec) => defineGrid({ ...s, mutants: (setCells) => ptrMutants(setCells, sets(s.cells)) });
import type { CellDef } from "../asset";
import { nodeCells } from "./nodes";
import { structCells } from "./struct";
import { validCells } from "./valid";
import { materialCells } from "./materials";
import { ownCells } from "./own";
import { cameraCells } from "./cameras";
import { animationCells } from "./animation";
import { interpCells } from "./interp";
import { pairCell, type PairDef } from "./pairs";
import { clearcoatPairs, coreTtPairs, iridescencePairs, lightPairs, miscPairs, pbrPairs, sheenPairs, specularPairs, volumePairs } from "./pairTables";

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

const pairModule = (id: string, group: string, summary: string, defs: () => PairDef[], lighting: "env" | "furnace" | "lit" | undefined, extra: string[]) =>
  defineGridModule({ id, group, summary, cells: () => defs().map(pairCell), lighting, extraExtensions: extra });
export const interactivityPtrPbr = pairModule("interactivity.ptr.pbr", "Interactivity_Ptr_Pbr", "Core PBR material pointers written through interactivity and judged by the env-lit pair staging: metallicFactor, roughnessFactor, normalTexture/scale, occlusionTexture/strength, KHR_materials_emissive_strength.", pbrPairs, "env", ["KHR_materials_emissive_strength"]);
export const interactivityPtrTextureTransform = pairModule("interactivity.ptr.tt", "Interactivity_Ptr_TextureTransform", "KHR_texture_transform offset / rotation / scale of the five core texture slots, written with pointer/set; a two-texel image shows whether the engine applied the transform.", coreTtPairs, "env", ["KHR_texture_transform"]);
export const interactivityPtrClearcoat = pairModule("interactivity.ptr.clearcoat", "Interactivity_Ptr_Clearcoat", "KHR_materials_clearcoat pointers (factor, roughness, normal scale, texture transforms) under the softbox environment.", clearcoatPairs, "env", ["KHR_materials_clearcoat", "KHR_texture_transform"]);
export const interactivityPtrIridescence = pairModule("interactivity.ptr.iridescence", "Interactivity_Ptr_Iridescence", "KHR_materials_iridescence pointers (factor, ior, thickness min / max, texture transforms).", iridescencePairs, "env", ["KHR_materials_iridescence", "KHR_texture_transform"]);
export const interactivityPtrSheen = pairModule("interactivity.ptr.sheen", "Interactivity_Ptr_Sheen", "KHR_materials_sheen pointers (colour, roughness, texture transforms).", sheenPairs, "env", ["KHR_materials_sheen", "KHR_texture_transform"]);
export const interactivityPtrSpecular = pairModule("interactivity.ptr.specular", "Interactivity_Ptr_Specular", "KHR_materials_specular pointers (factor, colour, texture transforms).", specularPairs, "env", ["KHR_materials_specular", "KHR_texture_transform"]);
export const interactivityPtrMisc = pairModule("interactivity.ptr.misc", "Interactivity_Ptr_Misc", "KHR_materials_ior and KHR_materials_anisotropy pointers.", miscPairs, "env", ["KHR_materials_ior", "KHR_materials_anisotropy", "KHR_texture_transform"]);
export const interactivityPtrVolume = pairModule("interactivity.ptr.volume", "Interactivity_Ptr_Volume", "KHR_materials_transmission, KHR_materials_volume and KHR_materials_dispersion pointers (uniform furnace environment, backdrop behind the swatches).", volumePairs, "furnace", ["KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_dispersion", "KHR_materials_ior", "KHR_texture_transform"]);
export const interactivityPtrLights = pairModule("interactivity.ptr.lights", "Interactivity_Ptr_Lights", "KHR_lights_punctual pointers (color, intensity, range, spot inner / outer cone angle): each plate is lit by its own light, the pair must look the same after the write.", lightPairs, "lit", ["KHR_lights_punctual"]);

export const interactivityPtrOwn = defineGridModule({
  id: "interactivity.ptr.own", group: "Interactivity_Ptr_Own",
  summary: "Object Model pointers defined by KHR_interactivity: asset version and extension capabilities, implementation limits, active camera, delay and event references (read-only).",
  cells: ownCells,
  extraExtensions: ["KHR_node_visibility"]
});

export const interactivityPtrInterpolate = defineGridModule({
  id: "interactivity.ptr.interpolate", group: "Interactivity_Ptr_Interpolate",
  summary: "pointer/interpolate: node translation / scale / rotation (slerp), alphaCutoff, baseColorFactor and emissiveFactor interpolated with cubic Bezier easings (smooth, linear, out) checked against the closed-form easing tick by tick, `done` timing, exact final value, and the err flow for invalid durations, control points, read-only and unresolvable pointers.",
  cells: interpCells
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
  extraExtensions: ["KHR_animation_pointer"]
});
