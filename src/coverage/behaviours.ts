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
  b("skinning-joint-matrices", "Skins", "Skin matrix = joint world * inverseBindMatrix; vertices blend by weights; the mesh node's own transform is not part of it (see skin-ignores-mesh-node-transform)", "Skins"),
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
  // --- skins, instancing and morph order (P1 audit rows G18, G33, G34, G40; spec line numbers are those of the vendored Specification.adoc) ---
  b("skin-ignores-mesh-node-transform", "Skins", "A skinned primitive ignores the global transform of the node that instantiates it, and of that node's ancestors (l.2261, l.2281-2287; Sample-Assets #263)", "Skins"),
  b("skin-zero-scale-not-culled", "Skins", "A skinned mesh whose node (or an ancestor) has zero scale on all axes is still drawn unless every joint is scaled to zero (l.993)", "Transformations"),
  b("skin-winding-from-skeleton-determinant", "Skins", "Winding of a skinned primitive follows the determinant of the global transform of skin.skeleton (l.2254-2257; Sample-Assets #312)", "Skins"),
  b("skin-winding-from-lca-determinant", "Skins", "Without skin.skeleton, the winding of a skinned primitive follows the determinant of the joints' lowest common ancestor (l.2254-2257; Sample-Assets #312)", "Skins"),
  b("skin-winding-ignores-mesh-node", "Skins", "The determinant of the instantiating node plays no part in the winding of a skinned primitive (l.2254, l.2261; Sample-Assets #312)", "Skins"),
  b("skin-attributes-without-skin-rigid", "Skins", "A primitive with JOINTS_n / WEIGHTS_n instantiated by a node without `skin` is rigid: the attributes are ignored and the node's transform and determinant apply (l.2205)", "Skins"),
  b("morph-before-skin", "Morph targets", "Morph target displacements are applied before skinning and node transforms (l.2005)", "Meshes: morph targets"),
  b("skin-shared-instances", "Skins", "One mesh may be instantiated by several nodes with different skins, or skinned on one node and rigid on another, without sharing skin state (l.2176)", "Instantiation"),
  b("mesh-instancing-transforms", "Meshes & Primitives", "One mesh instantiated by several nodes keeps each node's own transform (l.2176)", "Instantiation"),
  b("mesh-instancing-weights", "Morph targets", "One mesh instantiated by several nodes: each node's weights override the mesh default independently; a node without weights uses the mesh default; an explicit zero overrides (l.2176, l.2221)", "Instantiation"),
  b("animation-per-instance-weights", "Animations", "A weights channel animates only the node it targets: other instances of the same mesh keep their own weights (l.2176, l.2221)", "Animations"),
  b("unknown-extensions-ignored", "Extensions/Extras", "Unknown optional extensions are ignored; unsupported extensionsRequired refuses the asset", "Specifying extensions")
];

/** Areas whose items are in the plan's follow-ups, not done yet. Cameras and Animations have left this list. */
export const PLANNED_AREAS: SpecItem["area"][] = [];
export const PLANNED_NOTE = "planned: see the plan's follow-ups";
