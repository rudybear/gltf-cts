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
  // ---- P1 texture / material gaps (spec audit G25, G42, G44, G50, G52, G54): Specification.adoc line numbers of the local 2.0 copy
  b("png-greyscale-expansion", "Textures/Images/Samplers", "Greyscale and greyscale + alpha PNGs give R = G = B = the grey sample at every bit depth", "Images, PNG Support (l.2468)"),
  b("png-grey-alpha", "Textures/Images/Samplers", "A greyscale + alpha PNG's alpha channel is the texel's alpha", "Images, PNG Support (l.2468)"),
  b("png-trns-alpha", "Textures/Images/Samplers", "A PNG without an alpha channel but with a tRNS chunk takes its alpha from the chunk (palette entries, grey / RGB colour key)", "Images, PNG Support (l.2464)"),
  b("png-bit-depths", "Textures/Images/Samplers", "All PNG bit depths (1, 2, 4, 8, 16) are supported and scaled to the full range", "Images, PNG Support (l.2470)"),
  b("png-all-colour-types", "Textures/Images/Samplers", "Every PNG colour type decodes (greyscale, RGB, palette, greyscale + alpha, RGBA)", "Images, PNG Support (l.2462-2470)"),
  b("png-embedded-colour-ignored", "Textures/Images/Samplers", "Colour space data embedded in a PNG (iCCP, gAMA, cHRM, sRGB chunks) MUST be ignored: the texels are used as stored", "Images (l.2447), PNG Support (l.2478-2480)"),
  b("jpeg-icc-ignored", "Textures/Images/Samplers", "An ICC profile embedded in a JPEG MUST be ignored", "Images (l.2447), JPEG Support (l.2534)"),
  b("jpeg-exif-ignored", "Textures/Images/Samplers", "Exif data of a JPEG, including its orientation tag, SHOULD be ignored: the image is not rotated or mirrored", "JPEG Support (l.2535)"),
  b("texcoord-emissive-slot", "Materials", "emissiveTexture.texCoord selects the TEXCOORD_n set of the emissive slot", "Reference: textureInfo (l.2665)"),
  b("texcoord-normal-slot", "Materials", "normalTexture.texCoord selects the TEXCOORD_n set of the normal slot", "Reference: textureInfo (l.2665)"),
  b("texcoord-occlusion-slot", "Materials", "occlusionTexture.texCoord selects the TEXCOORD_n set of the occlusion slot", "Reference: textureInfo (l.2665)"),
  b("texcoord-metallic-roughness-slot", "Materials", "metallicRoughnessTexture.texCoord selects the TEXCOORD_n set of the metallic-roughness slot", "Reference: textureInfo (l.2665)"),
  b("emissive-alpha-ignored", "Materials", "The alpha channel of the emissive texture is ignored: RGB is not premultiplied and a texel with alpha 0 still emits", "Emissive (l.2791)"),
  b("metallic-roughness-red-alpha-ignored", "Materials", "The red and alpha channels of the metallic-roughness texture are ignored (green = roughness, blue = metalness)", "Metallic-roughness (l.2740)"),
  b("normal-alpha-ignored", "Materials", "The alpha channel of the normal texture is ignored: a texel with alpha 0 still carries its normal", "Normal texture (l.2871)"),
  b("occlusion-gba-ignored", "Materials", "Only the red channel of the occlusion texture is read: green, blue and alpha are ignored", "Occlusion texture (l.2889)"),
  b("emissive-factor-default-zero", "Materials", "emissiveFactor defaults to (0, 0, 0): an emissiveTexture alone has no effect", "Emissive (l.2808)"),
  b("vertex-color-linear", "Materials", "COLOR_0 is linear and used as is (no sRGB decoding) as a multiplier of the base colour", "Metallic-roughness material (l.2705)"),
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
