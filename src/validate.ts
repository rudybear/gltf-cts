/** Node-only validator wrapper around the Khronos glTF-Validator npm package. */
import validator from "gltf-validator";

export interface Issue {
  code: string;
  message: string;
  pointer?: string;
  severity: 0 | 1 | 2 | 3; // error, warning, info, hint
}
export interface ValidationResult {
  name: string;
  errors: Issue[];
  warnings: Issue[];
  infos: Issue[];
}

/** Validate one .gltf/.glb. `readExternal` resolves relative resources (.bin/.png). */
export async function validateAsset(
  name: string,
  bytes: Uint8Array,
  readExternal: (uri: string) => Uint8Array | undefined
): Promise<ValidationResult> {
  const report = await validator.validateBytes(bytes, {
    uri: name,
    maxIssues: 0,
    externalResourceFunction: async (uri: string) => {
      const b = readExternal(decodeURIComponent(uri));
      if (!b) throw new Error(`missing external resource ${uri}`);
      return b;
    }
  });
  const msgs: Issue[] = report.issues.messages;
  return {
    name,
    errors: msgs.filter((m) => m.severity === 0),
    warnings: msgs.filter((m) => m.severity === 1),
    infos: msgs.filter((m) => m.severity >= 2)
  };
}

/** Validate every .gltf/.glb in an in-memory tree (relPath -> bytes). */
export async function validateTree(files: Map<string, Uint8Array>): Promise<ValidationResult[]> {
  const out: ValidationResult[] = [];
  for (const [rel, bytes] of [...files].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!/\.(gltf|glb)$/.test(rel)) continue;
    const dir = rel.slice(0, rel.lastIndexOf("/") + 1);
    out.push(await validateAsset(rel, bytes, (uri) => files.get(dir + uri)));
  }
  return out;
}

/**
 * Documented validator limitations / deliberate test conditions: errors and warnings that are expected for specific
 * assets. Shared by the CLI (`gltf-cts validate`, the CI gate) and tests/validator.test.ts so the two never disagree.
 * Returns the reason, or undefined when the issue is NOT accepted.
 */
export function acceptedIssue(asset: string, issue: Issue): string | undefined {
  if (issue.severity === 0) {
    // gltf-validator 2.0.0-dev.3.10 does not know KHR_gaussian_splatting and rejects its extension-defined attribute
    // semantics ("KHR_gaussian_splatting:ROTATION", ...: spec l.123-132).
    if (issue.code === "MESH_PRIMITIVE_INVALID_ATTRIBUTE" && /KHR_gaussian_splatting/.test(asset) && /\/attributes\/KHR_gaussian_splatting:/.test(issue.pointer ?? ""))
      return "validator does not know KHR_gaussian_splatting attribute semantics";
    return undefined;
  }
  if (issue.severity === 1) {
    // Lit_Shading tangent-generation cells deliberately omit TANGENT with a normalTexture (the behaviour under test, Specification.adoc l.1809).
    if (issue.code === "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE" && /Lit_Shading|Lit_NormalGate/.test(asset)) return "tangent generation is the behaviour under test";
    // Lit_NormalGate flat-tangents-ignored: TANGENT without NORMAL is the behaviour under test (Specification.adoc l.1818: the tangents must be ignored).
    if (issue.code === "MESH_PRIMITIVE_TANGENT_WITHOUT_NORMAL" && /Lit_NormalGate/.test(asset)) return "tangents provided without normals must be ignored (the behaviour under test)";
    // Texture_EmbeddedColour images deliberately carry colour-space data (iCCP / cHRM chunks; spec l.2478-2480 says it SHOULD NOT be present and MUST be ignored): the behaviour under test.
    if (issue.code === "IMAGE_FEATURES_UNSUPPORTED" && /Texture_EmbeddedColour/.test(asset)) return "embedded colour-space data is the behaviour under test";
    // Mesh_MorphNormals case tangentsIgnored (glTF-Sample-Assets issue #301, lexaknyazev): a primitive WITHOUT NORMAL that carries a TANGENT attribute and TANGENT morph
    // deltas, and a normalTexture without usable tangents. The spec says those tangents SHOULD NOT be present and are ignored (Specification.adoc l.1801, l.1994);
    // ignoring them and generating the tangent space is the behaviour under test, so the validator's two warnings are inherent to that one cell.
    if ((issue.code === "MESH_PRIMITIVE_TANGENT_WITHOUT_NORMAL" || issue.code === "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE") && /Mesh_MorphNormals_05/.test(asset))
      return "tangents without normals are ignored and the tangent space is generated: the behaviour under test";
    // gltf-validator 2.0.0-dev.3.10 does not know KHR_texture_basisu: rejects image/ktx2 and cannot sniff KTX2.
    if ((issue.code === "VALUE_NOT_IN_LIST" || issue.code === "IMAGE_UNRECOGNIZED_FORMAT") && /KHR_texture_basisu/.test(asset))
      return "validator does not know KHR_texture_basisu / KTX2";
    // Interactivity_Ptr_Animation tests animation/start on KHR_animation_pointer channels, which the validator only partially validates.
    if (issue.code === "INCOMPLETE_EXTENSION_SUPPORT" && /Interactivity_Ptr_Animation/.test(asset)) return "validator validates KHR_animation_pointer only partially";
    // Skin_MeshNode: a skinned primitive ignores the transform of its mesh node and of that node's ancestors (Specification.adoc
    // l.2261, l.2281-2287; Sample-Assets #263). Giving the node a transform / a parent is the behaviour under test; the validator
    // only warns that the transform "will not affect a skinned mesh", which is exactly what the cell asserts.
    // Skin_Winding gives the skinned mesh node a negative scale: its determinant must NOT decide the winding (l.2254-2257, #312).
    if ((issue.code === "NODE_SKINNED_MESH_NON_ROOT" || issue.code === "NODE_SKINNED_MESH_LOCAL_TRANSFORMS") && /Skin_MeshNode/.test(asset))
      return "the mesh node's transform / parent is deliberately ignored by skinning (spec l.2261): the behaviour under test";
    if (issue.code === "NODE_SKINNED_MESH_LOCAL_TRANSFORMS" && /Skin_Winding/.test(asset))
      return "the skinned mesh node's mirror must not decide the winding (spec l.2254-2261, Sample-Assets #312): the behaviour under test";
    // Skin_Winding / Mesh_Instancing: a mesh whose primitives carry JOINTS_n / WEIGHTS_n is instantiated by a node WITHOUT `skin`: the
    // skin attributes are then ignored and the mesh is drawn rigidly under the node rule (spec l.2205, l.2176).
    if (issue.code === "NODE_SKINNED_MESH_WITHOUT_SKIN" && /Skin_Winding|Mesh_Instancing/.test(asset))
      return "a mesh with skin attributes instantiated without `skin` is rigid (spec l.2205): the behaviour under test";
    // Mesh_Primitives no-position cells: a primitive WITHOUT POSITION is the behaviour under test ("client implementations SHOULD skip rendering the primitive",
    // Specification.adoc l.1816); the validator's MESH_PRIMITIVE_NO_POSITION warning is inherent to that cell.
    if (issue.code === "MESH_PRIMITIVE_NO_POSITION" && /Mesh_Primitives/.test(asset)) return "a primitive without POSITION is the behaviour under test (spec l.1816: SHOULD be skipped)";
    // Skin_Weights zero-weight-middle: components with ZERO weight carry the index of a decoy joint (non-zero index). The spec says unused components SHOULD be set to
    // zero (an authoring recommendation), but also that zero-weight components do not contribute whatever their joint index (l.2040, l.2062): the behaviour under test.
    if (issue.code === "ACCESSOR_JOINTS_USED_ZERO_WEIGHT" && /Skin_Weights/.test(asset)) return "zero-weight components pointing at a decoy joint are the behaviour under test (spec l.2040, l.2062)";
    return undefined;
  }
  return undefined;
}
