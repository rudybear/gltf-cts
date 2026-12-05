import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSite, siteManifest, siteTests } from "../scripts/build-site";
import { createHandler } from "../src/server/handler";
import { featuresJson } from "../src";
import { manifestFor } from "../src/core";
import { manifestJson, testIndexJson } from "../src/emit";
import { assetPath } from "../src/api";
import { getFeature } from "../src/features/registry";
import { isPublished } from "../src/publish";

let out: string;
let server: http.Server;
let published: ReturnType<typeof manifestFor>; // computed before the server starts: the synchronous generation would otherwise outlast the keep-alive of a fetch connection

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-site-"));
  await buildSite(out);
  published = manifestFor({}).filter(isPublished); // the server generates everything on demand, the site hosts the published tiers only
  server = http.createServer(createHandler());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
}, 300_000);
afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(out, { recursive: true, force: true });
});

const GLB = "assets/Texture_Sampler/Texture_Sampler_03/glTF-Binary/Texture_Sampler_03.glb";
const get = async (p: string) => new Uint8Array(await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${p}`)).arrayBuffer());

describe("static site build", () => {
  it("writes pages, api json, .nojekyll and a bundle with relative URLs", () => {
    for (const f of ["index.html", "generate.html", "coverage.html", "api/coverage.json", "api/features.json", "api/manifest.json", "api/test-index.json", ".nojekyll", GLB]) expect(fs.existsSync(path.join(out, f)), f).toBe(true);
    for (const page of ["index.html", "generate.html", "coverage.html"]) {
      const html = fs.readFileSync(path.join(out, page), "utf8");
      expect(html).not.toMatch(/(src|href)="\//);
    }
    expect(fs.readdirSync(path.join(out, "bundle")).some((f) => f.endsWith(".js"))).toBe(true);
  });

  it("asset bytes equal what the server handler returns for the same path", async () => {
    for (const rel of [GLB, "assets/Texture_Sampler/Texture_Sampler_Sheet/glTF-Binary/Texture_Sampler_Sheet.glb", "assets/Texture_Sampler/Texture_Sampler_03/metadata.json"]) {
      const disk = new Uint8Array(fs.readFileSync(path.join(out, rel)));
      expect(Buffer.compare(disk, await get(`/${rel}`)), rel).toBe(0);
    }
    // the 1 GB Pages budget: one container per test, the GLB where it exists
    for (const f of ["glTF-Embedded", "glTF"]) expect(fs.existsSync(path.join(out, "assets/Texture_Sampler/Texture_Sampler_03", f)), f).toBe(false);
  });

  it("api json equals the server's endpoints (manifest and test index: the published tests of them)", async () => {
    for (const [file, url] of [["features.json", "/api/features"], ["manifest.json", "/api/manifest.json"], ["test-index.json", "/api/test-index.json"], ["coverage.json", "/api/coverage.json"]]) {
      const served = await get(url);
      // the hosted manifest lists only the files the site serves (siteManifest drops glTF-Embedded where a GLB exists)
      const want = file === "manifest.json" ? siteManifest(manifestJson(published)) : file === "test-index.json" ? testIndexJson(siteTests(published)) : served;
      expect(Buffer.compare(new Uint8Array(fs.readFileSync(path.join(out, "api", file))), want), file).toBe(0);
      if (file === "manifest.json") expect(JSON.parse(new TextDecoder().decode(served)).tests.length).toBeGreaterThan(published.length); // the server still lists the whole matrix
    }
    expect(Buffer.compare(featuresJson(), fs.readFileSync(path.join(out, "api/features.json")))).toBe(0);
  }, 300_000); // the handler generates the whole suite for the manifest and coverage endpoints
});

describe("one container per test (1 GB Pages budget)", () => {
  const manifest = () => JSON.parse(fs.readFileSync(path.join(out, "api/manifest.json"), "utf8")).tests as ({ name: string; featureId: string; external?: string; files: Record<string, string> })[];
  it("no test hosts both glTF-Binary and glTF unless its subject is the separate-file form", () => {
    const both = manifest().filter((t) => t.files["glTF-Binary"] && t.files["glTF"]);
    // the exception set: external-file tests (render harness loads the glTF folder) and tests covering behaviour.external-uri
    for (const t of both) expect(t.external === "glTF" || getFeature(t.featureId)?.covers?.includes("behaviour.external-uri"), t.name).toBe(true);
    expect(both.length).toBeLessThan(manifest().length / 10);
    expect(manifest().some((t) => t.files["glTF-Binary"] && !t.files["glTF"])).toBe(true);
    for (const t of manifest()) expect(t.files["glTF-Embedded"] && t.files["glTF-Binary"], t.name).toBeFalsy();
  });
  it("every file the manifest and the test index link exists on disk; dropped formats are not on disk", () => {
    for (const t of manifest()) {
      for (const f of Object.values(t.files)) expect(fs.existsSync(path.join(out, assetPath(f!))), f).toBe(true);
    }
    const index = JSON.parse(fs.readFileSync(path.join(out, "api/test-index.json"), "utf8")) as { name: string; variants: Record<string, string> }[];
    for (const e of index) for (const f of Object.values(e.variants)) expect(fs.existsSync(path.join(out, assetPath(f))), f).toBe(true);
  });
});

describe("publishing tiers", () => {
  // matrix modules publish "examples": the first sheet of every writer; every other sheet is generated and rendered by CI, never hosted
  const matrix = () => manifestFor({ features: ["matrix.material.clearcoat", "matrix.node"] });
  it("hosts the assets of the examples and none of the other matrix sheets", () => {
    const all = matrix();
    const hidden = all.filter((t) => !isPublished(t));
    expect(hidden.length).toBeGreaterThan(0);
    expect(all.length - hidden.length).toBeGreaterThan(0);
    for (const t of all) {
      const glb = path.join(out, "assets", t.group, t.name, "glTF-Binary", `${t.name}.glb`);
      expect(fs.existsSync(glb), t.name).toBe(isPublished(t));
      expect(fs.existsSync(path.join(out, "assets", t.group, t.name, "metadata.json")), t.name).toBe(isPublished(t));
    }
  });
  it("lists only the hosted tests in the manifest and the test index; modules of tier all are complete", () => {
    const names = new Set(matrix().filter(isPublished).map((t) => t.name));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "api/manifest.json"), "utf8")).tests as { name: string; featureId: string }[];
    const index = JSON.parse(fs.readFileSync(path.join(out, "api/test-index.json"), "utf8")) as { name: string }[];
    const matrixNames = (xs: { name: string }[]) => new Set(xs.filter((x) => x.name.startsWith("Matrix_")).map((x) => x.name));
    expect(matrixNames(manifest).size).toBeGreaterThan(0);
    for (const n of matrixNames(manifest)) expect(matrixNames(index).has(n), n).toBe(true);
    expect([...names].filter((n) => !matrixNames(manifest).has(n))).toEqual([]);
    const hosted = manifestFor({ features: ["matrix.material.clearcoat", "matrix.node"] }).filter((t) => matrixNames(manifest).has(t.name));
    expect(hosted.every(isPublished)).toBe(true);
    expect(manifest.some((t) => !t.featureId.startsWith("matrix."))).toBe(true);
  });
});

