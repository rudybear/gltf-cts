import { describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { validateTree } from "../src/validate";

describe("gltf-validator over the generated suite", () => {
  it("every .gltf/.glb validates with 0 errors and 0 warnings", async () => {
    const results = await validateTree(generateSuite().files);
    expect(results.length).toBeGreaterThanOrEqual(33); // every registered module: assets x formats
    for (const r of results) {
      expect(r.errors, r.name).toEqual([]);
      // Documented exception: Lit_Shading tangentGeneration cells deliberately use a normalTexture WITHOUT TANGENT (that is the behaviour under test,
      // Specification.adoc l.1809); the validator says so with MESH_PRIMITIVE_GENERATED_TANGENT_SPACE. No other warning is allowed.
      // INCOMPLETE_EXTENSION_SUPPORT: the validator does not validate KHR_animation_pointer channels (Interactivity_Ptr_Animation tests animation/start on them).
      expect(r.warnings.filter((w) => !(w.code === "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE" && /Lit_Shading/.test(r.name)) && !(w.code === "INCOMPLETE_EXTENSION_SUPPORT" && /Interactivity_Ptr_Animation/.test(r.name))), r.name).toEqual([]);
      // Allowed INFOs: UNUSED_MESH_WEIGHTS is inherent to the Mesh_Morph "node.weights override
      // mesh.weights" cases; UNUSED_OBJECT comes from the intentional TEXCOORD decoys in Material_Base (and the unreferenced decoy node of Extensions_Unknown); UNSUPPORTED_EXTENSION is the
      // UNUSED_MESH_TANGENT on Material_Anisotropy / Material_Clearcoat: the specs require tangents (anisotropy l.76, coat normal l.80) although the validator only sees a normal texture as a use;
      // validator saying it cannot validate the made-up CTS_* extensions of Extensions_Unknown / Extensions_Required, which is the point of those tests.
      expect(r.infos.filter((i) => i.code !== "UNUSED_MESH_WEIGHTS" && i.code !== "UNUSED_OBJECT" && i.code !== "UNSUPPORTED_EXTENSION" && !(i.code === "INCOMPLETE_EXTENSION_SUPPORT" && /Interactivity_Ptr_Animation/.test(r.name)) && !(i.code === "NODE_EMPTY" && /Interactivity_/.test(r.name)) && (i.code !== "UNUSED_MESH_TANGENT" || !/(Material_(Anisotropy|Clearcoat)|Interactivity_Ptr_)/.test(r.name))), r.name).toEqual([]);
    }
  }, 120_000);
});
