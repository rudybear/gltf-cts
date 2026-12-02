import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { readTree, writeTree } from "../src/node/disk";
import { createHandler, Lru } from "../src/server/handler";
import { validateAsset } from "../src/validate";

let server: http.Server;
let base: string;
let tmp: string;

beforeAll(async () => {
  server = http.createServer(createHandler());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-"));
  writeTree(tmp, generateSuite({ features: ["sampler.wrap"] }).files);
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Raw request so the path is NOT normalised by fetch/URL. */
function raw(p: string, method = "GET", headers: Record<string, string> = {}): Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path: p, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

const GLB = "/assets/Texture_Sampler/Texture_Sampler_03/glTF-Binary/Texture_Sampler_03.glb";
const GLB_DISK = "Positive/Texture_Sampler/Texture_Sampler_03/glTF-Binary/Texture_Sampler_03.glb";

describe("server", () => {
  it("GET /api/coverage.json serves the coverage matrix", async () => {
    const r = await fetch(`${base}/api/coverage.json`);
    expect(r.status).toBe(200);
    const j = (await r.json()) as { summary: { items: number }; items: { id: string }[] };
    expect(j.items).toHaveLength(j.summary.items);
    expect(j.items.map((i) => i.id)).toContain("sampler.wrapS=33648");
  });

  it("GET /api/features lists features, axes, value domains and counts", async () => {
    const r = await fetch(`${base}/api/features`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/json");
    const j = (await r.json()) as { features: { id: string; axes: { name: string; values: string[] }[]; counts: Record<string, number> }[] };
    const f = j.features.find((x) => x.id === "sampler.wrap")!;
    expect(f.axes.map((a) => a.name)).toEqual(["wrapS", "wrapT", "samplerPresent"]);
    expect(f.axes[0].values).toEqual(["REPEAT", "CLAMP_TO_EDGE", "MIRRORED_REPEAT"]);
    expect(f.counts).toMatchObject({ cartesian: 18, full: 10, pairwise: 10 });
  });

  it("GLB fetch is byte-identical to `generate --out` and passes gltf-validator", async () => {
    const r = await fetch(base + GLB);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("model/gltf-binary");
    const bytes = new Uint8Array(await r.arrayBuffer());
    const onDisk = fs.readFileSync(path.join(tmp, GLB_DISK));
    expect(Buffer.from(bytes).equals(onDisk)).toBe(true);
    const v = await validateAsset("x.glb", bytes, () => undefined);
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
  });

  it("serves the whole on-disk tree as a mirror (gltf + bin + png, embedded, sheet, metadata)", async () => {
    const tree = readTree(tmp);
    const sample = [...tree.keys()].filter((k) => k.startsWith("Positive/") && !k.endsWith("README.md"));
    expect(sample.length).toBeGreaterThan(80);
    for (const rel of sample) {
      const r = await fetch(`${base}/assets/${rel.replace(/^Positive\//, "")}`);
      expect(r.status, rel).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(tree.get(rel)!)), rel).toBe(true);
    }
    const png = await fetch(`${base}/assets/Texture_Sampler/Texture_Sampler_03/glTF/wrap_atlas.png`);
    expect(png.headers.get("content-type")).toBe("image/png");
    const bin = await fetch(`${base}/assets/Texture_Sampler/Texture_Sampler_03/glTF/Texture_Sampler_03.bin`);
    expect(bin.headers.get("content-type")).toBe("application/octet-stream");
    const gltf = await fetch(`${base}/assets/Texture_Sampler/Texture_Sampler_Sheet/glTF-Embedded/Texture_Sampler_Sheet.gltf`);
    expect(gltf.headers.get("content-type")).toBe("model/gltf+json");
    expect((await fetch(`${base}/assets/Texture_Sampler/Texture_Sampler_99/glTF-Binary/x.glb`)).status).toBe(404);
  });

  it("/asset?... returns a single permutation by parameters", async () => {
    const q = "feature=sampler.wrap&wrapS=REPEAT&wrapT=CLAMP_TO_EDGE&samplerPresent=true";
    const r = await fetch(`${base}/asset?${q}&format=glb`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("model/gltf-binary");
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.equals(fs.readFileSync(path.join(tmp, GLB_DISK)))).toBe(true);
    const e = await fetch(`${base}/asset?${q}&format=embedded`);
    expect(e.headers.get("content-type")).toBe("model/gltf+json");
    expect(Buffer.from(await e.arrayBuffer()).equals(fs.readFileSync(path.join(tmp, GLB_DISK.replace("glTF-Binary", "glTF-Embedded").replace(".glb", ".gltf"))))).toBe(true);
    // default format is glb
    expect((await fetch(`${base}/asset?${q}`)).headers.get("content-type")).toBe("model/gltf-binary");
    const absent = await fetch(`${base}/asset?feature=sampler.wrap&wrapS=REPEAT&wrapT=REPEAT&samplerPresent=false`);
    expect(absent.status).toBe(200);
  });

  it("returns 400 with the constraint reason for an invalid combination, and 400 for unknown axis/value", async () => {
    const bad = await fetch(`${base}/asset?feature=sampler.wrap&wrapS=CLAMP_TO_EDGE&wrapT=REPEAT&samplerPresent=false`);
    expect(bad.status).toBe(400);
    const j = (await bad.json()) as { error: string; reason: string };
    expect(j.reason).toMatch(/REPEAT/);
    const axis = await fetch(`${base}/asset?feature=sampler.wrap&wrapS=REPEAT&wrapT=REPEAT&samplerPresent=true&bogus=1`);
    expect(axis.status).toBe(400);
    expect(((await axis.json()) as { error: string }).error).toMatch(/unknown axis/);
    const val = await fetch(`${base}/asset?feature=sampler.wrap&wrapS=DIAGONAL&wrapT=REPEAT&samplerPresent=true`);
    expect(val.status).toBe(400);
    expect(((await val.json()) as { error: string }).error).toMatch(/unknown value/);
    expect((await fetch(`${base}/asset?feature=nope`)).status).toBe(400);
    expect((await fetch(`${base}/asset?wrapS=REPEAT`)).status).toBe(400);
  });

  it("ETag is the sha256 of the bytes; a matching If-None-Match gets 304", async () => {
    const r = await fetch(base + GLB);
    const etag = r.headers.get("etag")!;
    const bytes = new Uint8Array(await r.arrayBuffer());
    const { createHash } = await import("node:crypto");
    expect(etag).toBe(`"${createHash("sha256").update(bytes).digest("hex")}"`);
    const again = await raw(GLB, "GET", { "If-None-Match": etag });
    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
    expect(again.headers.etag).toBe(etag);
    expect(again.headers["access-control-allow-origin"]).toBe("*");
    expect((await raw(GLB, "GET", { "If-None-Match": '"nope"' })).status).toBe(200);
  });

  it("sends CORS headers and answers OPTIONS preflight", async () => {
    const r = await fetch(base + GLB);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const pre = await raw(GLB, "OPTIONS", { Origin: "https://example.org", "Access-Control-Request-Method": "GET" });
    expect(pre.status).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe("*");
    expect(pre.headers["access-control-allow-methods"]).toContain("GET");
    const err = await fetch(`${base}/asset?feature=nope`);
    expect(err.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("rejects path traversal", async () => {
    for (const p of [
      "/assets/../../etc/passwd",
      "/assets/%2e%2e/%2e%2e/etc/passwd",
      "/assets/Texture_Sampler/..%2f..%2fetc/passwd",
      "/assets/Texture_Sampler/Texture_Sampler_03/glTF/..%5c..%5csecret",
      "/assets/Texture_Sampler/Texture_Sampler_03/glTF/%2e%2e/%2e%2e/manifest.json",
      "/assets/Texture_Sampler/Texture_Sampler_03/glTF/a%00b",
      "/api/../etc/passwd"
    ]) {
      const r = await raw(p);
      expect(r.status, p).toBe(400);
      expect(r.body.toString()).not.toContain("root:");
    }
  });

  it("api/tests, manifest.json and test-index.json follow the query and match the generator", async () => {
    const t = (await (await fetch(`${base}/api/tests?feature=sampler.wrap&where=wrapS=MIRRORED_REPEAT;wrapT=REPEAT,CLAMP_TO_EDGE&layout=cells`)).json()) as { tests: { name: string; params: Record<string, unknown> }[] };
    expect(t.tests.map((x) => x.name)).toEqual(["Texture_Sampler_08", "Texture_Sampler_09"]);
    const pw = (await (await fetch(`${base}/api/tests?feature=sampler.wrap&coverage=pairwise&layout=cells`)).json()) as { tests: unknown[] };
    expect(pw.tests).toHaveLength(10);
    const m = await (await fetch(`${base}/api/manifest.json?feature=sampler.wrap`)).text();
    expect(m).toBe(Buffer.from(generateSuite({ features: ["sampler.wrap"] }).files.get("manifest.json")!).toString());
    const idx = (await (await fetch(`${base}/api/test-index.json?feature=sampler.wrap`)).json()) as { name: string }[];
    expect(idx[0].name).toBe("Texture_Sampler_01");
    expect((await fetch(`${base}/api/tests?where=bogus=1`)).status).toBe(400);
    expect((await fetch(`${base}/api/tests?coverage=weird`)).status).toBe(400);
  });

  it("GET / lists tests with Khronos Sample Viewer links", async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain("Texture_Sampler_03");
    expect(html).toContain("View in Khronos Sample Viewer");
    expect(html).toContain("https://github.khronos.org/glTF-Sample-Viewer-Release/?model=" + encodeURIComponent(base + GLB));
  });

  it("only GET/HEAD/OPTIONS are allowed", async () => {
    expect((await raw(GLB, "POST")).status).toBe(405);
    const head = await raw(GLB, "HEAD");
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
  });
});

describe("Lru", () => {
  it("is bounded and evicts the least recently used entry", () => {
    const l = new Lru<number>(2);
    l.set("a", 1);
    l.set("b", 2);
    l.get("a");
    l.set("c", 3);
    expect(l.size).toBe(2);
    expect(l.get("b")).toBeUndefined();
    expect(l.get("a")).toBe(1);
  });
});
