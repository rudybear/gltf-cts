/**
 * THE glTF OBJECT MODEL TABLE: every Object Model pointer template, with its type, whether it is read-only, whether a KHR_animation_pointer channel may
 * target it, and where the spec defines it. The probe registry (src/probes) is checked against this table (tests/probes.test.ts): every mutable template has a
 * probe or a PROBE_GAPS reason, and every probe targets a table entry.
 *
 * Sources (glTF repo, `main`, fetched 2026-12-04):
 *  - specification/2.0/ObjectModel.adoc: every row of every table (core "mutable properties" l.166-188, core read-only runtime properties l.225-260, and one table
 *    per extension from l.273 on; "Additional read-only properties" tables l.309, l.527, l.546 are read-only). Rows carry their line in that file.
 *  - extensions/2.0/Khronos/KHR_materials_*: the Object Model lists the KHR_texture_transform pointers of the textureInfo properties of the extensions it knows,
 *    and states (ObjectModel.adoc l.295) "By definition, this extension applies to all properties of `textureInfo` type, including texture properties defined in
 *    other glTF extensions". The README tables of KHR_materials_diffuse_transmission (l.78, l.80) and KHR_materials_retroreflection (l.74) declare three more
 *    textureInfo properties that the ObjectModel.adoc table does not enumerate: their offset / rotation / scale are table rows of `via: "README"`. None of the
 *    READMEs has an "Object Model" / "JSON pointers" section of its own (only KHR_animation_pointer, KHR_node_* and KHR_materials_ior mention the words, without
 *    adding templates); the non-texture properties of those two extensions (diffuseTransmissionFactor, retroreflectionFactor, ...) are not Object Model pointers
 *    yet and are therefore not in the table.
 *  - animatable: KHR_animation_pointer README l.37-43: a channel may target "any mutable property" of the Object Model; int and bool properties need STEP
 *    interpolation (README l.102). Read-only properties are not animatable.
 * Vendor extensions (EXT_lights_ies, EXT_lights_image_based, ADOBE_materials_*) are part of ObjectModel.adoc and therefore of the table.
 */
export type OmType = "float" | "float2" | "float3" | "float4" | "float[]" | "float4x4" | "int" | "bool" | "ref";

export interface OmEntry {
  /** Object Model pointer template (`{}` = index, `[]` = array element). */
  tmpl: string;
  type: OmType;
  readOnly: boolean;
  /** A KHR_animation_pointer channel may target the property (every mutable one). */
  animatable: boolean;
  /** `core.camera`, `core.material`, `core.node`, or the ObjectModel.adoc section (the extension) the template is listed under. */
  family: string;
  /** Source file (ObjectModel.adoc, or the extension README for a texture transform the Object Model does not enumerate) and line. */
  doc: string;
  line: number;
  /** A KHR_texture_transform pointer of a textureInfo property. */
  tt?: true;
  /** `README`: derived from the extension README's textureInfo property plus ObjectModel.adoc l.295, not listed in ObjectModel.adoc. */
  via?: "README";
}

/** The three KHR_texture_transform pointers of a textureInfo property declared by an extension README only. */
const ttOf = (slot: string, family: string, doc: string, line: number): OmEntry[] =>
  (["offset", "rotation", "scale"] as const).map((f): OmEntry => ({
    tmpl: `/materials/{}/extensions/${family}/${slot}/extensions/KHR_texture_transform/${f}`, type: f === "rotation" ? "float" : "float2", readOnly: false, animatable: true, family, doc, line, tt: true, via: "README"
  }));

const OBJECT_MODEL_ADOC: OmEntry[] = [
  { tmpl: "/cameras/{}/orthographic/xmag", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 168 },
  { tmpl: "/cameras/{}/orthographic/ymag", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 169 },
  { tmpl: "/cameras/{}/orthographic/zfar", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 170 },
  { tmpl: "/cameras/{}/orthographic/znear", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 171 },
  { tmpl: "/cameras/{}/perspective/aspectRatio", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 172 },
  { tmpl: "/cameras/{}/perspective/yfov", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 173 },
  { tmpl: "/cameras/{}/perspective/zfar", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 174 },
  { tmpl: "/cameras/{}/perspective/znear", type: "float", readOnly: false, animatable: true, family: "core.camera", doc: "ObjectModel.adoc", line: 175 },
  { tmpl: "/materials/{}/alphaCutoff", type: "float", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 176 },
  { tmpl: "/materials/{}/emissiveFactor", type: "float3", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 177 },
  { tmpl: "/materials/{}/normalTexture/scale", type: "float", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 178 },
  { tmpl: "/materials/{}/occlusionTexture/strength", type: "float", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 179 },
  { tmpl: "/materials/{}/pbrMetallicRoughness/baseColorFactor", type: "float4", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 180 },
  { tmpl: "/materials/{}/pbrMetallicRoughness/metallicFactor", type: "float", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 181 },
  { tmpl: "/materials/{}/pbrMetallicRoughness/roughnessFactor", type: "float", readOnly: false, animatable: true, family: "core.material", doc: "ObjectModel.adoc", line: 182 },
  { tmpl: "/nodes/{}/rotation", type: "float4", readOnly: false, animatable: true, family: "core.node", doc: "ObjectModel.adoc", line: 183 },
  { tmpl: "/nodes/{}/scale", type: "float3", readOnly: false, animatable: true, family: "core.node", doc: "ObjectModel.adoc", line: 184 },
  { tmpl: "/nodes/{}/translation", type: "float3", readOnly: false, animatable: true, family: "core.node", doc: "ObjectModel.adoc", line: 185 },
  { tmpl: "/nodes/{}/weights", type: "float[]", readOnly: false, animatable: true, family: "core.node", doc: "ObjectModel.adoc", line: 186 },
  { tmpl: "/nodes/{}/weights/[]", type: "float", readOnly: false, animatable: true, family: "core.node", doc: "ObjectModel.adoc", line: 187 },
  { tmpl: "/animations.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 227 },
  { tmpl: "/animations/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 228 },
  { tmpl: "/cameras.length", type: "int", readOnly: true, animatable: false, family: "core.camera", doc: "ObjectModel.adoc", line: 229 },
  { tmpl: "/cameras/{}", type: "ref", readOnly: true, animatable: false, family: "core.camera", doc: "ObjectModel.adoc", line: 230 },
  { tmpl: "/materials.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 231 },
  { tmpl: "/materials/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 232 },
  { tmpl: "/materials/{}/doubleSided", type: "bool", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 233 },
  { tmpl: "/meshes.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 234 },
  { tmpl: "/meshes/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 235 },
  { tmpl: "/meshes/{}/primitives.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 236 },
  { tmpl: "/meshes/{}/primitives/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 237 },
  { tmpl: "/meshes/{}/primitives/{}/material", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 238 },
  { tmpl: "/nodes.length", type: "int", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 239 },
  { tmpl: "/nodes/{}", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 240 },
  { tmpl: "/nodes/{}/camera", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 241 },
  { tmpl: "/nodes/{}/children.length", type: "int", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 242 },
  { tmpl: "/nodes/{}/children/[]", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 243 },
  { tmpl: "/nodes/{}/globalMatrix", type: "float4x4", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 244 },
  { tmpl: "/nodes/{}/matrix", type: "float4x4", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 245 },
  { tmpl: "/nodes/{}/mesh", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 246 },
  { tmpl: "/nodes/{}/parent", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 247 },
  { tmpl: "/nodes/{}/skin", type: "ref", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 248 },
  { tmpl: "/nodes/{}/weights.length", type: "int", readOnly: true, animatable: false, family: "core.node", doc: "ObjectModel.adoc", line: 249 },
  { tmpl: "/scene", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 250 },
  { tmpl: "/scenes.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 251 },
  { tmpl: "/scenes/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 252 },
  { tmpl: "/scenes/{}/nodes.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 253 },
  { tmpl: "/scenes/{}/nodes/[]", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 254 },
  { tmpl: "/skins.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 255 },
  { tmpl: "/skins/{}", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 256 },
  { tmpl: "/skins/{}/joints.length", type: "int", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 257 },
  { tmpl: "/skins/{}/joints/[]", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 258 },
  { tmpl: "/skins/{}/skeleton", type: "ref", readOnly: true, animatable: false, family: "core.material", doc: "ObjectModel.adoc", line: 259 },
  { tmpl: "/materials/{}/emissiveTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 278, tt: true },
  { tmpl: "/materials/{}/emissiveTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 279, tt: true },
  { tmpl: "/materials/{}/emissiveTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 280, tt: true },
  { tmpl: "/materials/{}/normalTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 281, tt: true },
  { tmpl: "/materials/{}/normalTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 282, tt: true },
  { tmpl: "/materials/{}/normalTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 283, tt: true },
  { tmpl: "/materials/{}/occlusionTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 284, tt: true },
  { tmpl: "/materials/{}/occlusionTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 285, tt: true },
  { tmpl: "/materials/{}/occlusionTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 286, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 287, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 288, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 289, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/metallicRoughnessTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 290, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/metallicRoughnessTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 291, tt: true },
  { tmpl: "/materials/{}/pbrMetallicRoughness/metallicRoughnessTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_texture_transform", doc: "ObjectModel.adoc", line: 292, tt: true },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}/color", type: "float3", readOnly: false, animatable: true, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 302 },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}/intensity", type: "float", readOnly: false, animatable: true, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 303 },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}/range", type: "float", readOnly: false, animatable: true, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 304 },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}/spot/innerConeAngle", type: "float", readOnly: false, animatable: true, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 305 },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}/spot/outerConeAngle", type: "float", readOnly: false, animatable: true, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 306 },
  { tmpl: "/extensions/KHR_lights_punctual/lights.length", type: "int", readOnly: true, animatable: false, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 314 },
  { tmpl: "/extensions/KHR_lights_punctual/lights/{}", type: "ref", readOnly: true, animatable: false, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 315 },
  { tmpl: "/nodes/{}/extensions/KHR_lights_punctual/light", type: "ref", readOnly: true, animatable: false, family: "KHR_lights_punctual", doc: "ObjectModel.adoc", line: 316 },
  { tmpl: "/materials/{}/extensions/KHR_materials_anisotropy/anisotropyRotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_anisotropy", doc: "ObjectModel.adoc", line: 324 },
  { tmpl: "/materials/{}/extensions/KHR_materials_anisotropy/anisotropyStrength", type: "float", readOnly: false, animatable: true, family: "KHR_materials_anisotropy", doc: "ObjectModel.adoc", line: 325 },
  { tmpl: "/materials/{}/extensions/KHR_materials_anisotropy/anisotropyTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_anisotropy", doc: "ObjectModel.adoc", line: 333, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_anisotropy/anisotropyTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_anisotropy", doc: "ObjectModel.adoc", line: 334, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_anisotropy/anisotropyTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_anisotropy", doc: "ObjectModel.adoc", line: 335, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 343 },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatNormalTexture/scale", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 344 },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatRoughnessFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 345 },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatNormalTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 353, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatNormalTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 354, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatNormalTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 355, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 356, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 357, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatRoughnessTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 358, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 359, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 360, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_clearcoat", doc: "ObjectModel.adoc", line: 361, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_dispersion/dispersion", type: "float", readOnly: false, animatable: true, family: "KHR_materials_dispersion", doc: "ObjectModel.adoc", line: 369 },
  { tmpl: "/materials/{}/extensions/KHR_materials_emissive_strength/emissiveStrength", type: "float", readOnly: false, animatable: true, family: "KHR_materials_emissive_strength", doc: "ObjectModel.adoc", line: 377 },
  { tmpl: "/materials/{}/extensions/KHR_materials_ior/ior", type: "float", readOnly: false, animatable: true, family: "KHR_materials_ior", doc: "ObjectModel.adoc", line: 385 },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 393 },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceIor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 394 },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceThicknessMaximum", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 395 },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceThicknessMinimum", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 396 },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 404, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 405, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 406, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceThicknessTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 407, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceThicknessTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 408, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_iridescence/iridescenceThicknessTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_iridescence", doc: "ObjectModel.adoc", line: 409, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenColorFactor", type: "float3", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 417 },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenRoughnessFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 418 },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenColorTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 426, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenColorTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 427, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenColorTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 428, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenRoughnessTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 429, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenRoughnessTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 430, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_sheen/sheenRoughnessTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_sheen", doc: "ObjectModel.adoc", line: 431, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularColorFactor", type: "float3", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 439 },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 440 },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularColorTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 448, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularColorTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 449, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularColorTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 450, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 451, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 452, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_specular/specularTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_specular", doc: "ObjectModel.adoc", line: 453, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_transmission/transmissionFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_transmission", doc: "ObjectModel.adoc", line: 461 },
  { tmpl: "/materials/{}/extensions/KHR_materials_transmission/transmissionTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_transmission", doc: "ObjectModel.adoc", line: 469, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_transmission/transmissionTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_transmission", doc: "ObjectModel.adoc", line: 470, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_transmission/transmissionTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_transmission", doc: "ObjectModel.adoc", line: 471, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/attenuationColor", type: "float3", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 479 },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/attenuationDistance", type: "float", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 480 },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/thicknessFactor", type: "float", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 481 },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/thicknessTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 489, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/thicknessTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 490, tt: true },
  { tmpl: "/materials/{}/extensions/KHR_materials_volume/thicknessTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "KHR_materials_volume", doc: "ObjectModel.adoc", line: 491, tt: true },
  { tmpl: "/nodes/{}/extensions/KHR_node_hoverability/hoverable", type: "bool", readOnly: false, animatable: true, family: "KHR_node_hoverability", doc: "ObjectModel.adoc", line: 499 },
  { tmpl: "/nodes/{}/extensions/KHR_node_selectability/selectable", type: "bool", readOnly: false, animatable: true, family: "KHR_node_selectability", doc: "ObjectModel.adoc", line: 507 },
  { tmpl: "/nodes/{}/extensions/KHR_node_visibility/visible", type: "bool", readOnly: false, animatable: true, family: "KHR_node_visibility", doc: "ObjectModel.adoc", line: 515 },
  { tmpl: "/nodes/{}/extensions/EXT_lights_ies/color", type: "float3", readOnly: false, animatable: true, family: "EXT_lights_ies", doc: "ObjectModel.adoc", line: 523 },
  { tmpl: "/nodes/{}/extensions/EXT_lights_ies/multiplier", type: "float", readOnly: false, animatable: true, family: "EXT_lights_ies", doc: "ObjectModel.adoc", line: 524 },
  { tmpl: "/extensions/EXT_lights_ies/lights.length", type: "int", readOnly: true, animatable: false, family: "EXT_lights_ies", doc: "ObjectModel.adoc", line: 532 },
  { tmpl: "/extensions/EXT_lights_ies/lights/{}", type: "ref", readOnly: true, animatable: false, family: "EXT_lights_ies", doc: "ObjectModel.adoc", line: 533 },
  { tmpl: "/nodes/{}/extensions/EXT_lights_ies/light", type: "ref", readOnly: true, animatable: false, family: "EXT_lights_ies", doc: "ObjectModel.adoc", line: 534 },
  { tmpl: "/extensions/EXT_lights_image_based/lights/{}/intensity", type: "float", readOnly: false, animatable: true, family: "EXT_lights_image_based", doc: "ObjectModel.adoc", line: 542 },
  { tmpl: "/extensions/EXT_lights_image_based/lights/{}/rotation", type: "float4", readOnly: false, animatable: true, family: "EXT_lights_image_based", doc: "ObjectModel.adoc", line: 543 },
  { tmpl: "/extensions/EXT_lights_image_based/lights.length", type: "int", readOnly: true, animatable: false, family: "EXT_lights_image_based", doc: "ObjectModel.adoc", line: 551 },
  { tmpl: "/extensions/EXT_lights_image_based/lights/{}", type: "ref", readOnly: true, animatable: false, family: "EXT_lights_image_based", doc: "ObjectModel.adoc", line: 552 },
  { tmpl: "/scenes/{}/extensions/EXT_lights_image_based/light", type: "ref", readOnly: true, animatable: false, family: "EXT_lights_image_based", doc: "ObjectModel.adoc", line: 553 },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_specular/clearcoatIor", type: "float", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_specular", doc: "ObjectModel.adoc", line: 561 },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_specular/clearcoatSpecularFactor", type: "float", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_specular", doc: "ObjectModel.adoc", line: 562 },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_specular/clearcoatSpecularTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_specular", doc: "ObjectModel.adoc", line: 570, tt: true },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_specular/clearcoatSpecularTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_specular", doc: "ObjectModel.adoc", line: 571, tt: true },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_specular/clearcoatSpecularTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_specular", doc: "ObjectModel.adoc", line: 572, tt: true },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_tint/clearcoatTintFactor", type: "float3", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_tint", doc: "ObjectModel.adoc", line: 580 },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_tint/clearcoatTintTexture/extensions/KHR_texture_transform/offset", type: "float2", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_tint", doc: "ObjectModel.adoc", line: 588, tt: true },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_tint/clearcoatTintTexture/extensions/KHR_texture_transform/rotation", type: "float", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_tint", doc: "ObjectModel.adoc", line: 589, tt: true },
  { tmpl: "/materials/{}/extensions/ADOBE_materials_clearcoat_tint/clearcoatTintTexture/extensions/KHR_texture_transform/scale", type: "float2", readOnly: false, animatable: true, family: "ADOBE_materials_clearcoat_tint", doc: "ObjectModel.adoc", line: 590, tt: true },
];

export const OBJECT_MODEL: OmEntry[] = [
  ...OBJECT_MODEL_ADOC,
  ...ttOf("diffuseTransmissionTexture", "KHR_materials_diffuse_transmission", "extensions/2.0/Khronos/KHR_materials_diffuse_transmission/README.md", 78),
  ...ttOf("diffuseTransmissionColorTexture", "KHR_materials_diffuse_transmission", "extensions/2.0/Khronos/KHR_materials_diffuse_transmission/README.md", 80),
  ...ttOf("retroreflectionTexture", "KHR_materials_retroreflection", "extensions/2.0/Khronos/KHR_materials_retroreflection/README.md", 74)
];

/** The mutable templates (the ones a writer can target). */
export const mutableTemplates = (): string[] => OBJECT_MODEL.filter((e) => !e.readOnly).map((e) => e.tmpl);
export const omEntry = (tmpl: string): OmEntry | undefined => OBJECT_MODEL.find((e) => e.tmpl === tmpl);
