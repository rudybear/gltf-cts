import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSite } from "../scripts/build-site";
import { createHandler } from "../src/server/handler";
import { featuresJson } from "../src";

let out: string;
let server: http.Server;

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-site-"));
  await buildSite(out);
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
    for (const rel of [GLB, "assets/Texture_Sampler/Texture_Sampler_03/glTF-Embedded/Texture_Sampler_03.gltf", "assets/Texture_Sampler/Texture_Sampler_Sheet/glTF-Binary/Texture_Sampler_Sheet.glb", "assets/Texture_Sampler/Texture_Sampler_03/metadata.json"]) {
      const disk = new Uint8Array(fs.readFileSync(path.join(out, rel)));
      expect(Buffer.compare(disk, await get(`/${rel}`)), rel).toBe(0);
    }
  });

  it("api json equals the server's endpoints", async () => {
    for (const [file, url] of [["features.json", "/api/features"], ["manifest.json", "/api/manifest.json"], ["test-index.json", "/api/test-index.json"], ["coverage.json", "/api/coverage.json"]])
      expect(Buffer.compare(new Uint8Array(fs.readFileSync(path.join(out, "api", file))), await get(url)), file).toBe(0);
    expect(Buffer.compare(featuresJson(), fs.readFileSync(path.join(out, "api/features.json")))).toBe(0);
  }, 300_000); // the handler generates the whole suite for the manifest and coverage endpoints
});
