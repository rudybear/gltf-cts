/** Node-only HTTP layer (node:http, no framework) on top of the pure generator core. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { sha256hex } from "../builder/bytes";
import type { Format } from "../builder/doc";
import { apiManifestJson, apiTestIndexJson, coverageJson, featuresJson, testsJson } from "../api";
import {
  FORMAT_ALIASES, generateOne, manifestFor, planTests, queryFromParams, renderSheet, renderTest,
  sheetName, type Query, type TestPlan
} from "../core";
import { type ManifestEntry } from "../emit";
import { listFeatures } from "../features/registry";
import { QueryError } from "../permute";

export const VIEWER = "https://github.khronos.org/glTF-Sample-Viewer-Release/";

const TYPES: Record<string, string> = {
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  png: "image/png",
  json: "application/json",
  md: "text/markdown; charset=utf-8"
};
const contentType = (name: string) => TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

interface Blob {
  bytes: Uint8Array;
  etag: string;
}
const blob = (bytes: Uint8Array): Blob => ({ bytes, etag: `"${sha256hex(bytes)}"` });

/** Bounded LRU keyed by string. */
export class Lru<V> {
  private m = new Map<string, V>();
  constructor(readonly max: number) {}
  get(k: string): V | undefined {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k: string, v: V): void {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
  get size(): number {
    return this.m.size;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly detail?: unknown) {
    super(message);
  }
}

export interface HandlerOptions {
  /** Max cached rendered tests (each holds all three formats). */
  cacheEntries?: number;
}

export function createHandler(opts: HandlerOptions = {}): (req: IncomingMessage, res: ServerResponse) => void {
  const testCache = new Lru<Map<string, Blob>>(opts.cacheEntries ?? 64);
  const oneCache = new Lru<Blob>(opts.cacheEntries ?? 64);
  let planIndex: Map<string, TestPlan> | undefined;
  const plans = (): Map<string, TestPlan> => (planIndex ??= new Map(planTests({}).map((p) => [p.name, p])));

  /** All files of a test or sheet, keyed relative to the output root. */
  function filesFor(group: string, name: string): Map<string, Blob> | undefined {
    const key = `${group}/${name}`;
    let hit = testCache.get(key);
    if (hit) return hit;
    const f = listFeatures().find((x) => x.group === group);
    if (!f) return undefined;
    let rendered;
    if (name === sheetName(f) && f.sheet !== false) rendered = renderSheet(f, planTests({ features: [f.id] }));
    else {
      const plan = plans().get(name);
      if (!plan || plan.feature !== f) return undefined;
      rendered = renderTest(plan);
    }
    hit = new Map([...rendered.files].map(([k, v]) => [k, blob(v)]));
    testCache.set(key, hit);
    return hit;
  }

  function send(req: IncomingMessage, res: ServerResponse, status: number, type: string, b: Blob | Uint8Array | string, extra: Record<string, string> = {}) {
    const bl = typeof b === "string" ? blob(new TextEncoder().encode(b)) : b instanceof Uint8Array ? blob(b) : b;
    const headers: Record<string, string> = { ...corsHeaders, "Content-Type": type, ETag: bl.etag, "Cache-Control": "public, max-age=0, must-revalidate", ...extra };
    if (req.headers["if-none-match"]?.split(",").map((s) => s.trim()).some((t) => t === bl.etag || t === `W/${bl.etag}` || t === "*") && status === 200) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    headers["Content-Length"] = String(bl.bytes.length);
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? undefined : bl.bytes);
  }
  const json = (req: IncomingMessage, res: ServerResponse, status: number, body: unknown) =>
    send(req, res, status, "application/json", JSON.stringify(body, null, 2) + "\n");

  function indexPage(origin: string): string {
    const tests = manifestFor({});
    const groups = new Map<string, ManifestEntry[]>();
    for (const t of tests) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
    const rows = (t: ManifestEntry) => {
      const p = (f: Format) => `/assets/${t.group}/${t.name}/${f}/${t.files[f]?.split("/").pop()}`;
      const link = (f: Format, label: string) => (t.files[f] ? `<a href="${p(f)}">${label}</a>` : "");
      // some permutations cannot be carried by GLB (e.g. a second buffer): fall back to the embedded glTF for the viewer link
      const viewFmt: Format = t.files["glTF-Binary"] ? "glTF-Binary" : "glTF-Embedded";
      const view = `${VIEWER}?model=${encodeURIComponent(origin + p(viewFmt))}`;
      const params = t.layout === "sheet" ? `sheet of ${t.cells?.length} cells` : Object.entries(t.params).map(([k, v]) => `${k}=${v}`).join(", ");
      return `<tr><td>${esc(t.name)}</td><td>${esc(params)}</td><td>${[link("glTF-Binary", "GLB"), link("glTF-Embedded", "glTF (embedded)"), link("glTF", "glTF")].filter(Boolean).join(" · ")} · <a href="/assets/${t.group}/${t.name}/metadata.json">metadata</a></td><td><a href="${esc(view)}">View in Khronos Sample Viewer</a></td></tr>`;
    };
    const body = [...groups].map(([g, ts]) => `<h2>${esc(g)}</h2><table><tr><th>Test</th><th>Parameters</th><th>Download</th><th>Viewer</th></tr>${ts.map(rows).join("")}</table>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>gltf-cts</title><style>body{font:14px system-ui;margin:2em}td,th{padding:2px 10px;text-align:left}</style></head><body><h1>gltf-cts</h1><p>Self-verifying glTF conformance assets: green check = pass, red X = fail. API: <a href="/api/features">/api/features</a>, <a href="/api/tests">/api/tests</a>, <a href="/api/manifest.json">/api/manifest.json</a>, <a href="/api/test-index.json">/api/test-index.json</a>, <a href="/api/coverage.json">/api/coverage.json</a>.</p>${body}</body></html>`;
  }

  function route(req: IncomingMessage, res: ServerResponse): void {
    const rawUrl = req.url ?? "/";
    const qi = rawUrl.indexOf("?");
    const rawPath = qi < 0 ? rawUrl : rawUrl.slice(0, qi);
    const search = new URLSearchParams(qi < 0 ? "" : rawUrl.slice(qi + 1));
    // Path-traversal guard: look at the RAW path (before any normalisation).
    const segs = rawPath.split("/").slice(1);
    const decoded = segs.map((s) => {
      let d: string;
      try {
        d = decodeURIComponent(s);
      } catch {
        throw new HttpError(400, "bad percent-encoding in path");
      }
      if (d === ".." || d === "." || /[\\/\0]/.test(d))
        throw new HttpError(400, "path traversal rejected");
      return d;
    });
    if (decoded.length > 1 && decoded[decoded.length - 1] === "") decoded.pop();
    const host = req.headers.host ?? "localhost";
    const origin = `${String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]}://${host}`;
    const get = (k: string) => search.getAll(k);

    if (rawPath === "/" || rawPath === "/index.html") return send(req, res, 200, "text/html; charset=utf-8", indexPage(origin));
    if (decoded[0] === "api") {
      const what = decoded.slice(1).join("/");
      if (what === "features") return send(req, res, 200, "application/json", featuresJson());
      if (what === "coverage.json" || what === "coverage") return send(req, res, 200, "application/json", coverageJson());
      const q: Query = queryFromParams(get);
      if (what === "tests") return send(req, res, 200, "application/json", testsJson(q));
      if (what === "manifest.json") return send(req, res, 200, "application/json", apiManifestJson(q));
      if (what === "test-index.json") return send(req, res, 200, "application/json", apiTestIndexJson(q));
      throw new HttpError(404, "not found");
    }
    if (decoded[0] === "assets") {
      const [, group, name, fmt, ...rest] = decoded;
      if (!group || !name) throw new HttpError(404, "not found");
      const files = filesFor(group, name);
      if (!files) throw new HttpError(404, `no such test ${group}/${name}`);
      const rel = fmt === "metadata.json" && rest.length === 0 ? `Positive/${group}/${name}/metadata.json` : `Positive/${group}/${name}/${[fmt, ...rest].join("/")}`;
      const b = files.get(rel);
      if (!b || !fmt) throw new HttpError(404, "no such file");
      return send(req, res, 200, contentType(rel), b);
    }
    if (decoded[0] === "asset" && decoded.length === 1) {
      const featureId = search.get("feature");
      if (!featureId) throw new HttpError(400, 'missing "feature"');
      const fmtParam = search.get("format") ?? "glb";
      const fmt = FORMAT_ALIASES[fmtParam];
      if (!fmt || fmt === "glTF") throw new HttpError(400, `format must be glb or embedded (got "${fmtParam}"); use /assets/... for multi-file glTF`, { formats: ["glb", "embedded"] });
      const params: Record<string, string> = {};
      for (const [k, v] of search) if (k !== "feature" && k !== "format") params[k] = v;
      // axis values arrive as strings: generateOne matches them by String(value)
      const key = `${featureId}|${fmt}|${JSON.stringify(Object.entries(params).sort())}`;
      let b = oneCache.get(key);
      if (!b) {
        const f = listFeatures().find((x) => x.id === featureId);
        const typed = Object.fromEntries(
          Object.entries(params).map(([k, v]) => [k, f?.axes.find((a) => a.name === k)?.values.find((x) => String(x) === v) ?? v])
        );
        const one = generateOne(featureId, typed, fmt);
        b = blob(one.bytes);
        oneCache.set(key, b);
      }
      const file = fmt === "glTF-Binary" ? "model.glb" : "model.gltf";
      return send(req, res, 200, fmt === "glTF-Binary" ? "model/gltf-binary" : "model/gltf+json", b, { "Content-Disposition": `inline; filename="${file}"` });
    }
    throw new HttpError(404, "not found");
  }

  return (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, { ...corsHeaders, "Content-Length": "0" });
        res.end();
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method not allowed");
      route(req, res);
    } catch (e) {
      if (e instanceof HttpError) json(req, res, e.status, { error: e.message, ...(e.detail ? { detail: e.detail } : {}) });
      else if (e instanceof QueryError) json(req, res, 400, { error: e.message, ...(e.detail as object | undefined) });
      else {
        json(req, res, 500, { error: "internal error" });
        console.error(e);
      }
    }
  };
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "If-None-Match, Content-Type, Range",
  "Access-Control-Expose-Headers": "ETag, Content-Length, Content-Type",
  "Access-Control-Max-Age": "86400"
};
