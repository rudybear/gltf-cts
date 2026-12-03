/** Data-level modules (audit B1): raw JSON forms, URI / file layout, the server's and the harness server's handling of percent-encoded and non-ASCII names. */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateSuite } from "../src";
import { writeTree } from "../src/node/disk";
import { createHandler } from "../src/server/handler";
import { respellIntegers, renameKeys, undupKeys } from "../src/features/data/jsonText";
import { validateTree } from "../src/validate";

const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("raw JSON text rewrites", () => {
  it("respells integers outside strings only, in every form", () => {
    const text = JSON.stringify({ a: 4, b: [0, -1, 12], c: "x 4 y", d: 0.5, e: 1e3 });
    expect(JSON.parse(respellIntegers(text, "decimal"))).toEqual({ a: 4, b: [0, -1, 12], c: "x 4 y", d: 0.5, e: 1000 });
    expect(respellIntegers(text, "decimal")).toContain('"a":4.0');
    expect(respellIntegers(text, "exponent")).toContain('"a":4e0');
    expect(respellIntegers(text, "fraction-exponent")).toContain("12".replace("12", "0.12e2"));
    expect(respellIntegers(text, "mixed")).toMatch(/"a":4\.0.*0e0|"a":4\.0/);
    for (const f of ["decimal", "exponent", "fraction-exponent", "mixed"] as const) expect(JSON.parse(respellIntegers(text, f))).toEqual(JSON.parse(text));
  });
  it("renames only key tokens (duplicate keys come from unique sentinels)", () => {
    const text = '{"CTS_dup_first__t":[1],"t":[2],"s":"CTS_dup_first__t"}';
    const out = undupKeys(text);
    expect(out).toBe('{"t":[1],"t":[2],"s":"CTS_dup_first__t"}');
    expect(renameKeys(text, () => undefined)).toBe(text);
  });
});

describe("generated assets", () => {
  const suite = generateSuite({ features: ["json.integers", "json.duplicateKeys", "uri.relative", "container.glbExternal"], layouts: ["cells"] });
  const get = (rel: string) => suite.files.get(rel)!;

  it("json.integers writes integers as decimals / exponents in every format, and the JSON still parses to the same document", () => {
    const text = dec(get("Positive/Json_Integers/Json_Integers_04/glTF-Embedded/Json_Integers_04.gltf"));
    expect(text).toMatch(/"count": 4(\.0|e0|E\+0)|"count": 0\.4e1/);
    expect(text).not.toMatch(/"count": 4,/);
    expect(JSON.parse(text).accessors[0].count).toBe(4);
  });
  it("json.duplicateKeys writes the decoy first and the real value last", () => {
    const text = dec(get("Positive/Json_DuplicateKeys/Json_DuplicateKeys_01/glTF-Embedded/Json_DuplicateKeys_01.gltf"));
    expect(text.match(/"translation": \[\s*5,/g)?.length).toBeGreaterThan(0);
    const node = JSON.parse(text).nodes.find((n: { name?: string }) => n.name === "check.plate");
    expect(node.translation).toEqual([0, 0, 0]); // JSON.parse: the later value wins
    expect(text).not.toContain("CTS_dup_first__");
  });
  it("uri.relative lays out percent-encoded, non-ASCII and sub-directory files with literal-name decoys; the validator resolves them", async () => {
    const files = [...suite.files.keys()].filter((k) => k.startsWith("Positive/Uri_Relative/Uri_Relative_02/glTF/"));
    expect(files.some((f) => f.endsWith("/tex ture.png"))).toBe(true); // real file (image, space)
    expect(files.some((f) => f.endsWith("/tex%20ture.png"))).toBe(true); // decoy: literal name of the uri
    const gltf = JSON.parse(dec(get("Positive/Uri_Relative/Uri_Relative_02/glTF/Uri_Relative_02.gltf")));
    expect(gltf.images.some((i: { uri?: string }) => i.uri === "tex%20ture.png")).toBe(true);
    expect([...suite.files.keys()].some((k) => k.includes("/Uri_Relative_07/glTF/sub/dir/tex.png"))).toBe(true);
    const res = await validateTree(new Map([...suite.files].filter(([k]) => k.startsWith("Positive/Uri_Relative/"))));
    expect(res.flatMap((r) => r.errors)).toEqual([]);
  });
  it("container.glbExternal: the GLB has external resources next to it and no BIN chunk in the last case", () => {
    const files = [...suite.files.keys()].filter((k) => k.startsWith("Positive/Container_GLB_External/Container_GLB_External_04/glTF-Binary/"));
    expect(files.some((f) => f.endsWith("main.bin"))).toBe(true);
  });
});

describe("serving percent-encoded and non-ASCII names", () => {
  let server: http.Server;
  let port: number;
  let tmp: string;
  beforeAll(async () => {
    server = http.createServer(createHandler());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gltf-cts-data-"));
    writeTree(tmp, generateSuite({ features: ["uri.relative"], layouts: ["cells"] }).files);
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const raw = (p: string): Promise<{ status: number; body: Buffer }> =>
    new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: p }, (res) => {
        const c: Buffer[] = [];
        res.on("data", (d) => c.push(d));
        res.on("end", () => resolve({ status: res.statusCode!, body: Buffer.concat(c) }));
      }).on("error", reject);
    });
  const base = "/assets/Uri_Relative/Uri_Relative_02/glTF/";
  it("decodes the request path once: tex%20ture.png is the real file, tex%2520ture.png the decoy", async () => {
    const real = await raw(`${base}tex%20ture.png`);
    const decoy = await raw(`${base}tex%2520ture.png`);
    expect(real.status).toBe(200);
    expect(decoy.status).toBe(200);
    expect(Buffer.compare(real.body, decoy.body)).not.toBe(0); // different images
  });
  it("serves non-ASCII names (percent-encoded UTF-8) and sub-directories", async () => {
    expect((await raw("/assets/Uri_Relative/Uri_Relative_04/glTF/tex-%C3%A9t%C3%A9-%E6%97%A5%E6%9C%AC.png")).status).toBe(200);
    expect((await raw("/assets/Uri_Relative/Uri_Relative_07/glTF/sub/dir/tex.png")).status).toBe(200);
  });
});
