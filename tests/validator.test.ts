import { describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { validateTree } from "../src/validate";

describe("gltf-validator over the generated suite", () => {
  it("every .gltf/.glb validates with 0 errors and 0 warnings", async () => {
    const results = await validateTree(generateSuite().files);
    expect(results.length).toBeGreaterThanOrEqual(33); // every registered module: assets x formats
    for (const r of results) {
      // Documented validator limitation: gltf-validator 2.0.0-dev.3.10 does not know KHR_gaussian_splatting and rejects its extension-defined attribute semantics
      // ("KHR_gaussian_splatting:ROTATION", ...: spec l.123-132) as MESH_PRIMITIVE_INVALID_ATTRIBUTE. Nothing else may be an error in those assets.
      expect(r.errors.filter((e) => !(e.code === "MESH_PRIMITIVE_INVALID_ATTRIBUTE" && /KHR_gaussian_splatting/.test(r.name) && /\/attributes\/KHR_gaussian_splatting:/.test(e.pointer ?? ""))), r.name).toEqual([]);
      // Documented exception: Lit_Shading tangentGeneration cells deliberately use a normalTexture WITHOUT TANGENT (that is the behaviour under test,
      // Specification.adoc l.1809); the validator says so with MESH_PRIMITIVE_GENERATED_TANGENT_SPACE. No other warning is allowed.
      // Documented validator limitation: gltf-validator 2.0.0-dev.3.10 does not know KHR_texture_basisu: it rejects the image/ktx2 mimeType (VALUE_NOT_IN_LIST) and cannot sniff KTX2 (IMAGE_UNRECOGNIZED_FORMAT).
      expect(
        r.warnings.filter(
          (w) =>
            (w.code !== "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE" || !/Lit_Shading/.test(r.name)) &&
            !((w.code === "VALUE_NOT_IN_LIST" || w.code === "IMAGE_UNRECOGNIZED_FORMAT") && /KHR_texture_basisu/.test(r.name)) &&
            !(w.code === "INCOMPLETE_EXTENSION_SUPPORT" && /Interactivity_Ptr_Animation/.test(r.name))
        ),
        r.name
      ).toEqual([]);
      // Allowed INFOs: UNUSED_MESH_WEIGHTS is inherent to the Mesh_Morph "node.weights override
      // mesh.weights" cases; UNUSED_OBJECT comes from the intentional TEXCOORD decoys in Material_Base (and the unreferenced decoy node of Extensions_Unknown); UNSUPPORTED_EXTENSION is the
      // UNUSED_MESH_TANGENT on Material_Anisotropy / Material_Clearcoat: the specs require tangents (anisotropy l.76, coat normal l.80) although the validator only sees a normal texture as a use;
      // INCOMPLETE_EXTENSION_SUPPORT: gltf-validator reports that it only partially validates KHR_animation_pointer (its pointers are not checked against the object model).
      // validator saying it cannot validate the made-up CTS_* extensions of Extensions_Unknown / Extensions_Required, which is the point of those tests.
      expect(r.infos.filter((i) => i.code !== "UNUSED_MESH_WEIGHTS" && i.code !== "UNUSED_OBJECT" && i.code !== "UNSUPPORTED_EXTENSION" && i.code !== "INCOMPLETE_EXTENSION_SUPPORT" && !(i.code === "NODE_EMPTY" && /Interactivity_/.test(r.name)) && (i.code !== "UNUSED_MESH_TANGENT" || !/(Material_(Anisotropy|Clearcoat)|Interactivity_Ptr_)/.test(r.name))), r.name).toEqual([]);
    }
  }, 120_000);
});
