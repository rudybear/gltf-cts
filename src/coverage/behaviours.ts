/**
 * Hand-maintained list of normative glTF 2.0 BEHAVIOURS that are not single schema properties.
 * Feature modules claim them in `covers` exactly like spec item ids. Browser-safe (data only).
 * Add an entry here, then list its id in the `covers` of the module that really exercises it.
 */
import type { SpecItem } from "./types";

const b = (id: string, area: SpecItem["area"], title: string, spec: string, extra: Partial<SpecItem> = {}): SpecItem => ({
  id: `behaviour.${id}`, area, schema: `spec: ${spec}`, title, kind: "behaviour", ...extra
});

export const BEHAVIOURS: SpecItem[] = [
  b("node-transform-order", "Scenes & Nodes", "Local matrix is T * R * S; child world = parent world * local", "Transformations"),
  b("negative-determinant-winding", "Scenes & Nodes", "Negative-determinant world transform reverses the triangle winding", "Meshes: primitives"),
  b("default-scene", "Scenes & Nodes", "Scene given by `scene` is the one loaded; `scene` undefined with a single scene shows it", "Scenes", { note: "with several scenes and no `scene` the choice is implementation-defined, so it is not tested" }),
  b("non-indexed-primitives", "Meshes & Primitives", "Primitive without `indices` draws its vertices in order", "Meshes: primitives"),
  b("front-face-ccw", "Meshes & Primitives", "Front faces have counter-clockwise winding", "Meshes: primitives"),
  b("flat-normals-when-absent", "Meshes & Primitives", "Flat normals are used when NORMAL is absent", "Meshes: primitives", { note: "shading-dependent: needs lit comparison, not testable with colour-class markers" }),
  b("tangent-generation", "Meshes & Primitives", "Tangents are generated (MikkTSpace) when a normalTexture is used without TANGENT", "Meshes: primitives"),
  b("node-weights-override-mesh-weights", "Morph targets", "node.weights overrides mesh.weights", "Meshes: morph targets"),
  b("morph-weighted-sum", "Morph targets", "Morphed attribute = base + sum(weight_i * delta_i)", "Meshes: morph targets"),
  b("morph-weights-unclamped", "Morph targets", "Morph weights are used as they are: negative and above 1 are legal, nothing is clamped or snapped to {0, 1}", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1961-1966)"),
  b("morph-initialize-from-target", "Morph targets", "The original attribute values may be anything (zeros): the target's deltas fully determine the result at weight 1", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1961-1966)"),
  b("morph-missing-delta-zero", "Morph targets", "A semantic missing from a morph target has zero deltas; different targets of one primitive may modify different attributes", "Meshes: morph targets (Specification.adoc l.1836-1841)"),
  b("morph-color-clamp-after-sum", "Morph targets", "COLOR_0 components are clamped to [0, 1] after ALL deltas are applied: clamp(original + sum w_i * delta_i)", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1998)", { note: "the spec says SHOULD; tested with negative weights so that clamping each term or the sum before adding the original gives a different colour" }),
  b("morph-color-vec3-original-alpha-one", "Morph targets", "An original COLOR_n stored as VEC3 has alpha 1, so VEC4 deltas change its alpha as if it were VEC4", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1971-1973)"),
  b("morph-color-vec3-delta-alpha-zero", "Morph targets", "COLOR_n deltas stored as VEC3 do not modify the alpha component (alpha delta 0); mixed VEC3 / VEC4 targets work in any order", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1976-1983)"),
  b("morph-texcoord-sets-independent", "Morph targets", "TEXCOORD_0 and TEXCOORD_1 are morphed independently by their own deltas", "Meshes: morph targets (Specification.adoc l.1832-1834, l.1939)", { note: "clients MAY ignore morphed TEXCOORD_n (l.1939); the spec still defines the result for those that support it" }),
  b("morph-normals-applied", "Morph targets", "NORMAL deltas are applied to the original normals (A' = A + sum w_i * delta_i)", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1961-1966)", { note: "lit: the plate is green only when the morphed normal faces the harness's sun" }),
  b("morph-normals-intact-without-delta", "Morph targets", "A primitive with NORMAL whose morph target has no NORMAL deltas keeps its normals intact (they are not recomputed from the morphed positions)", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1992)"),
  b("morph-normals-flat-when-absent", "Morph targets", "A primitive without NORMAL has implicit flat normals at every morph state: they follow the MORPHED positions", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1990)"),
  b("morph-tangents-ignored-without-normals", "Morph targets", "When normals are absent the provided TANGENT attribute and its morph deltas are ignored; tangents are generated from the morphed positions, normals and UVs", "Meshes: morph targets, Applying Morph Data (Specification.adoc l.1801, l.1994)"),
  b("sparse-without-bufferview-zero-filled", "Accessors & Buffers", "Sparse accessor without a base bufferView starts as all zeros", "Accessors: sparse"),
  b("sparse-substitution", "Accessors & Buffers", "Sparse values replace the base values at the listed indices", "Accessors: sparse"),
  b("normalized-integer-decoding", "Accessors & Buffers", "Normalized integers decode to [0,1] / [-1,1] floats", "Accessors: normalized"),
  b("data-uri", "Accessors & Buffers", "Base64 data URIs are valid buffer and image sources", "Uniform resource identifiers"),
  b("external-uri", "Accessors & Buffers", "Relative external .bin / image files resolve against the .gltf", "Uniform resource identifiers"),
  b("glb-container", "Accessors & Buffers", "GLB header, 4-byte aligned JSON and BIN chunks; BIN chunk is buffer 0", "Binary glTF", { note: "every asset ships as GLB, but no mutant isolates container parsing" }),
  b("default-material", "Materials", "A primitive without a material renders with the default material", "Default material"),
  b("vertex-color-multiplication", "Materials", "COLOR_0 multiplies baseColor (factor x texture x vertex colour)", "Metallic-roughness material"),
  b("alpha-source-product", "Materials", "Alpha = factor.a x texture.a x COLOR_0.a", "Alpha coverage"),
  b("srgb-color-textures", "Materials", "baseColor and emissive textures are sRGB; all other textures are linear", "Metallic-roughness material"),
  b("backface-normal-flip", "Materials", "Back faces of a double-sided material are shaded with the flipped normal", "Double sided", { note: "needs lighting; the render harness has golden screenshots only" }),
  b("texture-origin-top-left", "Textures/Images/Samplers", "Texture coordinate (0,0) is the top-left texel", "Images"),
  b("default-sampler", "Textures/Images/Samplers", "A texture without a sampler repeats (REPEAT/REPEAT)", "Samplers"),
  b("mipmap-generation", "Textures/Images/Samplers", "Mipmap minFilters require the viewer to generate mipmaps", "Samplers"),
  b("skinning-joint-matrices", "Skins", "Joint matrix = inverse(mesh node world) * joint world * inverseBindMatrix; vertices blend by weights", "Skins"),
  b("animation-interpolation-math", "Animations", "STEP, LINEAR (slerp for rotation) and CUBICSPLINE (tangent layout) interpolation", "Animations"),
  b("animation-time-clamping", "Animations", "Time outside the keyframe range clamps to the first / last keyframe", "Animations"),
  b("animation-rotation-slerp", "Animations", "LINEAR rotation is spherical interpolation along the shortest path (negate v_k+1 when the dot product is negative)", "Animations"),
  b("animation-cubic-tangents", "Animations", "CUBICSPLINE: per key in-tangent / value / out-tangent elements, Hermite basis, tangents scaled by the key interval t_d, rotation renormalised", "Animations"),
  b("animation-normalized-outputs", "Animations", "Rotation and weights outputs may be normalized 8/16-bit integers and decode to floats", "Animations"),
  b("animation-multiple-channels", "Animations", "Every channel of a playing animation applies, and channels may share samplers and input accessors", "Animations"),
  b("animation-hierarchy", "Animations", "Animated parent and child transforms compose (child world = animated parent world * animated local)", "Animations"),
  b("animation-morph-weights", "Animations", "A weights channel animates the morph target weights of the node's mesh (n values per key, layout k*n+j)", "Animations"),
  b("animation-skin-joints", "Animations", "Animating joint nodes (or their ancestors) deforms the skinned mesh", "Animations"),
  b("camera-projection", "Cameras", "Perspective (incl. infinite zfar) and orthographic projections; node transform is the camera pose", "Cameras"),
  b("camera-view-matrix", "Cameras", "The camera looks down its node's local -Z; the view matrix uses the global rotation and translation only (scale is dropped)", "Cameras"),
  b("camera-infinite-projection", "Cameras", "A perspective camera without zfar uses an infinite projection (no far clipping)", "Projection Matrices"),
  b("camera-aspect-ratio", "Cameras", "Effective aspect ratio = aspectRatio when present, else the viewport's", "Projection Matrices"),
  b("unknown-extensions-ignored", "Extensions/Extras", "Unknown optional extensions are ignored; unsupported extensionsRequired refuses the asset", "Specifying extensions")
];

/** Areas whose items are in the plan's follow-ups, not done yet. Cameras and Animations have left this list. */
export const PLANNED_AREAS: SpecItem["area"][] = [];
export const PLANNED_NOTE = "planned: see the plan's follow-ups";
