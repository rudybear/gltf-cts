import { describe, expect, it } from "vitest";
import { condense, engineEntries, explain, matrixTables, short, type PairsFile } from "../scripts/matrix-tables";

const file: PairsFile = {
  renderers: ["three", "babylon"],
  pairs: {
    "matrix.node|/nodes/{}/translation|static": { three: { pass: 1, fail: 0 }, babylon: { pass: 1, fail: 0 } },
    "matrix.node|/nodes/{}/translation|anim.step": { three: { pass: 0, fail: 1 }, babylon: { pass: 1, fail: 0 } },
    "matrix.node|/nodes/{}/weights/[]|anim.step": { three: { pass: 0, fail: 1 }, babylon: { pass: 0, fail: 2 } },
    "matrix.material.core|/materials/{}/alphaCutoff|ia.set": { three: { pass: 1, fail: 0 }, babylon: { pass: 1, fail: 0 } }
  }
};
const expected = {
  _doc: "x",
  "three.js r187 GLTFLoader": [{ rule: { feature: "matrix.*", params: { writer: "anim.*" } }, expect: "fail", reason: "three.js has no KHR_animation_pointer. More text." }],
  "Babylon.js 9.38.1": [{ rule: { feature: "matrix.node", params: { writer: "anim.*" }, cells: "*weights/[]" }, expect: "fail", reason: "Babylon.js skips one morph weight element." }],
  "Babylon.js 9.38.1 glTF loader": [{ featureId: "matrix.node", reason: "must not be used for matrix entries" }]
};

describe("matrix-tables", () => {
  it("counts passing / total real cells per family and writer", () => {
    const md = matrixTables(file, expected, "babylon");
    expect(md).toContain("| `matrix.node` | 1/1 | 1/3 |");
    expect(md).toContain("**3/5**");
  });
  it("explains a failing group with the covering rule of the engine and names unexplained ones", () => {
    const md = matrixTables(file, expected, "three");
    expect(md).toContain("three.js has no KHR_animation_pointer.");
    expect(md).toContain("`node`");
    const babylon = matrixTables(file, expected, "babylon");
    expect(babylon).toContain("skips one morph weight element");
    const none = matrixTables(file, { _doc: "x" }, "three");
    expect(none).toContain("unexplained");
  });
  it("matches a rule on feature, writer and probe id, per engine", () => {
    const b = engineEntries(expected, "babylon");
    expect(b).toHaveLength(1); // the glTF loader list is not a matrix source
    expect(explain(b, "matrix.node", "/nodes/{}/weights/[]", "anim.cubic")).toBeDefined();
    expect(explain(b, "matrix.node", "/nodes/{}/translation", "anim.cubic")).toBeUndefined();
    expect(explain(b, "matrix.node", "/nodes/{}/weights/[]", "ia.set")).toBeUndefined();
  });
  it("shortens probe ids and condenses reasons at a sentence", () => {
    expect(short("/materials/{}/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/offset")).toBe("KHR_materials_clearcoat/clearcoatTexture/tt.offset");
    expect(condense("A long first sentence that goes on and on for a while to pass the limit. Second sentence.", 80)).toBe("A long first sentence that goes on and on for a while to pass the limit.");
  });
});
