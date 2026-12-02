import fs from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
const src = (f: string) => fs.readFileSync(`site/viewers/${f}.ts`, "utf8");

describe("site viewers", () => {
  it.each([
    ["three", "three"],
    ["babylon", "@babylonjs/core"],
    ["khronos", "@khronosgroup/gltf-viewer"],
    ["modelviewer", "@google/model-viewer"]
  ])("%s: version shown in the caption equals the exact pinned dependency", (file, dep) => {
    const pinned = pkg.dependencies[dep];
    expect(pinned, `${dep} pinned exactly`).toMatch(/^\d+\.\d+\.\d+$/);
    expect(src(file)).toContain(`version = "${pinned}"`);
  });

  it("babylon loaders are pinned to the same version as core", () => {
    expect(pkg.dependencies["@babylonjs/loaders"]).toBe(pkg.dependencies["@babylonjs/core"]);
  });
});
