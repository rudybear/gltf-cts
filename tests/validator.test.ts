import { describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { acceptedIssue, validateTree } from "../src/validate";

describe("gltf-validator over the generated suite", () => {
  it("every .gltf/.glb validates with 0 errors and 0 warnings", async () => {
    const results = await validateTree(generateSuite().files);
    expect(results.length).toBeGreaterThanOrEqual(33); // every registered module: assets x formats
    for (const r of results) {
      // Errors and warnings: only the documented, shared exceptions (acceptedIssue in src/validate.ts, also used by `gltf-cts validate`).
      expect(r.errors.filter((e) => !acceptedIssue(r.name, e)), r.name).toEqual([]);
      expect(r.warnings.filter((w) => !acceptedIssue(r.name, w)), r.name).toEqual([]);
      // Allowed INFOs: UNUSED_MESH_WEIGHTS is inherent to the Mesh_Morph "node.weights override
      // mesh.weights" cases; UNUSED_OBJECT comes from the intentional TEXCOORD decoys in Material_Base (and the unreferenced decoy node of Extensions_Unknown); UNSUPPORTED_EXTENSION is the
      // UNUSED_MESH_TANGENT on Material_Anisotropy / Material_Clearcoat: the specs require tangents (anisotropy l.76, coat normal l.80) although the validator only sees a normal texture as a use;
      // Material_LightGates: the iridescence gates ir-thick-max / ir-thick-minmax set a thickness minimum without a thickness texture on purpose (README l.86, l.88: the maximum is used, the minimum MAY exceed it);
      // INCOMPLETE_EXTENSION_SUPPORT: gltf-validator reports that it only partially validates KHR_animation_pointer (its pointers are not checked against the object model).
      // IMAGE_NPOT_DIMENSIONS: the 96 x 160 atlas of Texture_WrapExtra is non-power-of-two on purpose (spec l.2636-2647).
      // NON_OBJECT_EXTRAS: Json_Extras puts extras of every JSON type on every object (Specification.adoc l.3722: extras may be any JSON type).
      // URI_GLB: Container_GLB_External / Container_GLB_Slack deliberately use external files next to a GLB (Specification.adoc l.1040-1063).
      // validator saying it cannot validate the made-up CTS_* extensions of Extensions_Unknown / Extensions_Required, which is the point of those tests.
      expect(r.infos.filter((i) => i.code !== "UNUSED_MESH_WEIGHTS" && i.code !== "UNUSED_OBJECT" && i.code !== "UNSUPPORTED_EXTENSION" && i.code !== "INCOMPLETE_EXTENSION_SUPPORT" && i.code !== "IMAGE_NPOT_DIMENSIONS" && !(i.code === "NODE_EMPTY" && /Interactivity_/.test(r.name)) && !(i.code === "NON_OBJECT_EXTRAS" && /Json_Extras/.test(r.name)) && !(i.code === "URI_GLB" && /Container_GLB_(External|Slack)/.test(r.name)) && (i.code !== "UNUSED_MESH_TANGENT" || !/(Material_(Anisotropy|Clearcoat|LightGates)|Interactivity_Ptr_|Matrix_)/.test(r.name)) && !(i.code === "KHR_MATERIALS_IRIDESCENCE_THICKNESS_RANGE_WITHOUT_TEXTURE" && /(Material_LightGates|Interactivity_Ptr_Iridescence|Matrix_Material_Iridescence)/.test(r.name))), r.name).toEqual([]);
    }
  }, 120_000);
});
