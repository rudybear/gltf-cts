import { compact, concat, dataUri, f32, padTo, pretty, u16 } from "./bytes";
import { glb2, T_BIN, T_JSON } from "./glb";

export const GENERATOR = "gltf-cts 0.1.0";
/** glTF componentType constants. */
export const CT = { i8: 5120, u8: 5121, i16: 5122, u16: 5123, u32: 5125, f32: 5126 } as const;

export type Format = "glTF" | "glTF-Binary" | "glTF-Embedded";
export const FORMATS: Format[] = ["glTF", "glTF-Binary", "glTF-Embedded"];

/** Append-only binary buffer; every view starts 4-byte aligned. */
class BinWriter {
  parts: Uint8Array[] = [];
  len = 0;
  add(bytes: Uint8Array): number {
    const pad = (4 - (this.len % 4)) % 4;
    if (pad) {
      this.parts.push(new Uint8Array(pad));
      this.len += pad;
    }
    const off = this.len;
    this.parts.push(bytes);
    this.len += bytes.length;
    return off;
  }
  bytes(): Uint8Array {
    return padTo(concat(this.parts), 4);
  }
  clone(): BinWriter {
    const c = new BinWriter();
    c.parts = [...this.parts];
    c.len = this.len;
    return c;
  }
}

/** Container-level knobs of the glTF-Binary rendition (container tests only; defaults give the plain, minimal GLB). */
export interface GlbOptions {
  /** JSON chunk padding: `extra` bytes beyond the minimum, made of these characters (cycled; default a space). `atLeast1` forces a non-empty padding. */
  jsonPad?: { extra?: number; chars?: string; atLeast1?: boolean };
  /** The glTF buffer is this many bytes longer than the data (unreferenced tail), so its byteLength is not a multiple of 4 and the BIN chunk is zero-padded. */
  binTail?: number;
  /** BIN chunk is this many bytes longer than the buffer's byteLength (multiple of 4; filled with 0xAA, never referenced): the chunk may be larger than the buffer (Specification.adoc l.3877). */
  binSlack?: number;
  /** Chunks appended after the BIN chunk (any other chunk type MAY follow, l.3839). */
  trailingChunks?: { type: number; bytes: Uint8Array }[];
}

export interface DocImage {
  name: string;
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/ktx2" | (string & {});
  /** Exact `uri` string for the image in every format that writes it as a uri (data URL variants): overrides `source`; never used inside a GLB bufferView. */
  uriOverride?: string;
  /** Extra JSON properties of the `images[]` entry (extras, unknown properties). */
  props?: Record<string, unknown>;
  /** File name of the sidecar written in the `glTF` folder layout (default `<name>.png|jpg|ktx2`): fixtures of media types derived from the first bytes (no extension, a misleading one). */
  fileName?: string;
  /**
   * Force how the image is referenced: "uri" (separate file; only honoured in the `glTF` folder
   * layout), "bufferView", or "dataUri" (not honoured inside a GLB). Where a forced source cannot be
   * honoured, or when unset, the container default applies.
   */
  source?: "uri" | "bufferView" | "dataUri";
  /**
   * An external file in EVERY output format (also glTF-Binary and glTF-Embedded): `uri` is the exact string written to the glTF JSON,
   * `file` the path of the file inside the format directory (they differ when the uri is percent-encoded). Overrides `source`.
   */
  external?: { uri: string; file: string };
  /** Extension objects to put on the glTF `images[]` entry (e.g. KHR_xmp_json_ld). */
  extensions?: Record<string, unknown>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * glTF document builder: one buffer, helpers for views/accessors, images that
 * are materialised as uri / bufferView / data URI depending on the output format.
 */
export class Doc {
  json: Record<string, any>;
  private w = new BinWriter();
  images: DocImage[] = [];
  /** Additional buffers (index 1..): always emitted as data-URI buffers, in every format. */
  private extraBuffers: Uint8Array[] = [];
  /** Extra JSON of an additional buffer (index = position in extraBuffers): `placeholder` = no uri (a buffer that carries no data), `extensions` etc. */
  private extraBufferExtra = new Map<number, { placeholder?: boolean; json?: Record<string, unknown>; external?: { uri: string; file: string; fileTail?: number } }>();
  /** Container variations of the glTF-Binary rendition. */
  glb: GlbOptions = {};
  /**
   * Raw JSON text rewrite applied to the serialized JSON of every output format (and to the JSON chunk of the GLB): the normal serializer cannot write
   * `4.0` or duplicate keys, so modules that test them post-process the text. Must work on any formatting (pretty or compact).
   */
  textRewrite?: (text: string) => string;
  /** The glTF JSON of the last finish() call, before serialization (the render harness regenerates raw text from it after applying a mutant). */
  lastJson?: Record<string, any>;
  /** Extra JSON properties of buffer 0 (extras, unknown properties, extensions) in every format. */
  buffer0Props?: Record<string, unknown>;
  /** Buffer 0 as an external file in every format (`uri` as written, `file` in the format directory); in glTF-Binary the BIN chunk is then omitted. */
  buffer0External?: { uri: string; file: string };
  /** Extra files next to the asset in every format (never referenced by uri, or referenced by a mutant): decoys. Keys are paths inside the format directory. */
  extraFiles = new Map<string, Uint8Array>();

  constructor(opts: { version?: string; minVersion?: string } = {}) {
    this.json = { asset: { version: opts.version ?? "2.0", generator: GENERATOR } };
    if (opts.minVersion) this.json.asset.minVersion = opts.minVersion;
  }

  addView(bytes: Uint8Array, extra: Record<string, unknown> = {}): number {
    const byteOffset = this.w.add(bytes);
    return this.push("bufferViews", { buffer: 0, byteOffset, byteLength: bytes.length, ...extra });
  }
  /** Append bytes to the main buffer (4-byte aligned) WITHOUT creating a bufferView; returns the byte offset (compressed streams: the extension names its own range). */
  addRaw(bytes: Uint8Array): number {
    return this.w.add(bytes);
  }
  addAccessor(acc: Record<string, unknown>): number {
    return this.push("accessors", acc);
  }
  /** float32 POSITION accessor (min/max are required for POSITION). */
  addPositions(values: number[], min: number[], max: number[]): number {
    const bv = this.addView(f32(values), { target: 34962 });
    return this.addAccessor({ bufferView: bv, componentType: CT.f32, count: values.length / 3, type: "VEC3", min, max });
  }
  /** float32 vertex attribute accessor (NORMAL, TEXCOORD_n...). */
  addFloats(values: number[], type: "VEC2" | "VEC3" | "VEC4"): number {
    const n = { VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const bv = this.addView(f32(values), { target: 34962 });
    return this.addAccessor({ bufferView: bv, componentType: CT.f32, count: values.length / n, type });
  }
  /** float32 TEXCOORD_0 helper (flat [u,v,u,v,...]). */
  addTexCoords(values: number[]): number {
    return this.addFloats(values, "VEC2");
  }
  addIndices16(values: number[]): number {
    const bv = this.addView(u16(values), { target: 34963 });
    return this.addAccessor({ bufferView: bv, componentType: CT.u16, count: values.length, type: "SCALAR" });
  }
  /** Register an additional buffer (index >= 1, data URI in every format; GLB only allows buffer 0 as BIN chunk). */
  addBuffer(bytes: Uint8Array, opts?: { placeholder?: boolean; json?: Record<string, unknown>; external?: { uri: string; file: string; fileTail?: number } }): number {
    this.extraBuffers.push(padTo(bytes, 4));
    if (opts) this.extraBufferExtra.set(this.extraBuffers.length - 1, opts);
    return this.extraBuffers.length;
  }
  private appendExtraBuffers(json: Record<string, any>, out: Map<string, Uint8Array>): void {
    this.extraBuffers.forEach((b, i) => {
      const x = this.extraBufferExtra.get(i);
      if (x?.external) {
        (json.buffers ??= []).push({ byteLength: b.length, uri: x.external.uri, ...x.json });
        // the file may be longer than the buffer: only bytes [0, byteLength) belong to it (Specification.adoc l.1029)
        out.set(x.external.file, x.external.fileTail ? concat([b, new Uint8Array(x.external.fileTail).fill(0xaa)]) : b);
        return;
      }
      (json.buffers ??= []).push(x?.placeholder ? { byteLength: b.length, ...x.json } : { byteLength: b.length, uri: dataUri(b), ...x?.json });
    });
  }
  push(key: string, obj: unknown): number {
    const arr = (this.json[key] ??= []) as unknown[];
    arr.push(obj);
    return arr.length - 1;
  }
  /** Register an image; its glTF `images[]` entry is produced at finish() per output format. */
  addImage(name: string, bytes: Uint8Array, mimeType: DocImage["mimeType"] = "image/png", source?: DocImage["source"]): number {
    if (this.images.some((i) => i.name === name)) throw new Error(`duplicate image name ${name}`);
    this.images.push(source ? { name, bytes, mimeType, source } : { name, bytes, mimeType });
    return this.images.length - 1;
  }
  bin(): Uint8Array {
    return this.w.bytes();
  }

  private applyBuffer0Props(json: Record<string, any>): void {
    if (this.buffer0Props && json.buffers?.[0]) json.buffers[0] = { ...json.buffers[0], ...structuredClone(this.buffer0Props) };
  }

  /** Serialize glTF JSON (pretty or compact) and apply `textRewrite`. */
  serialize(json: unknown, compactText = false): Uint8Array {
    const bytes = compactText ? compact(json) : pretty(json);
    if (!this.textRewrite) return bytes;
    return new TextEncoder().encode(this.textRewrite(new TextDecoder().decode(bytes)));
  }

  /** Legacy-style single document with an embedded/external buffer uri (images must be absent). */
  finishGltf(bufferUri: string | null = null): Uint8Array {
    const bin = this.bin();
    const json = structuredClone(this.json);
    if (bin.length) json.buffers = [{ byteLength: bin.length, uri: bufferUri ?? dataUri(bin) }];
    return this.serialize(json);
  }

  /**
   * Render the document for one output format. Returns files keyed by their name
   * inside the format directory (e.g. `Foo.gltf`, `Foo.bin`, `atlas.png`).
   */
  finish(format: Format, base: string): Map<string, Uint8Array> {
    const json = structuredClone(this.json);
    const w = this.w.clone();
    const out = new Map<string, Uint8Array>();
    const sidecars: [string, Uint8Array][] = [];

    if (this.images.length) {
      json.images = this.images.map((img) => {
        const withExt = (o: Record<string, unknown>) => ({ ...o, ...(img.props ? structuredClone(img.props) : {}), ...(img.extensions ? { extensions: structuredClone(img.extensions) } : {}) });
        if (img.uriOverride !== undefined) return withExt({ name: img.name, uri: img.uriOverride });
        if (img.external) {
          out.set(img.external.file, img.bytes);
          return withExt({ name: img.name, uri: img.external.uri });
        }
        // "uri" needs the glTF folder layout; a data URI inside a GLB is discouraged (validator warning)
        const src = (img.source === "uri" && format !== "glTF") || (img.source === "dataUri" && format === "glTF-Binary") ? undefined : img.source;
        if (src === "bufferView" || (!src && format === "glTF-Binary")) {
          const byteOffset = w.add(img.bytes);
          (json.bufferViews ??= []).push({ buffer: 0, byteOffset, byteLength: img.bytes.length });
          return withExt({ name: img.name, bufferView: json.bufferViews.length - 1, mimeType: img.mimeType });
        }
        if (src === "dataUri" || (!src && format === "glTF-Embedded")) return withExt({ name: img.name, uri: dataUri(img.bytes, img.mimeType) });
        const file = img.fileName ?? `${img.name}.${img.mimeType === "image/png" ? "png" : img.mimeType === "image/ktx2" ? "ktx2" : img.mimeType === "image/jpeg" ? "jpg" : "bin"}`;
        sidecars.push([file, img.bytes]);
        return withExt({ name: img.name, uri: file });
      });
    }
    let bin = w.bytes();
    const ext0 = this.buffer0External;
    if (format === "glTF-Binary") {
      const tail = this.glb.binTail ?? 0;
      if (tail) bin = padTo(concat([...w.parts, new Uint8Array(tail)]), 4);
      if (ext0) {
        if (bin.length) json.buffers = [{ byteLength: bin.length, uri: ext0.uri }];
        out.set(ext0.file, bin);
      } else if (bin.length) json.buffers = [{ byteLength: tail ? w.len + tail : bin.length }];
      this.appendExtraBuffers(json, out);
      this.applyBuffer0Props(json);
      this.lastJson = json;
      const text = this.serialize(json, true);
      const jp = this.glb.jsonPad;
      const jsonChunk = jp
        ? (() => {
            const min = (4 - (text.length % 4)) % 4;
            const pad = min + (jp.atLeast1 && min === 0 ? 4 : 0) + (jp.extra ?? 0);
            const chars = jp.chars ?? " ";
            const o = new Uint8Array(text.length + pad);
            o.set(text);
            for (let i = 0; i < pad; i++) o[text.length + i] = chars.charCodeAt(i % chars.length);
            return o;
          })()
        : text;
      const slack = this.glb.binSlack ?? 0;
      const binChunk = slack ? concat([bin, new Uint8Array(slack).fill(0xaa)]) : bin;
      out.set(
        `${base}.glb`,
        glb2([{ type: T_JSON, bytes: jsonChunk }, ...(bin.length && !ext0 ? [{ type: T_BIN, bytes: binChunk }] : []), ...(this.glb.trailingChunks ?? [])])
      );
    } else {
      const embedded = format === "glTF-Embedded";
      if (bin.length) json.buffers = [{ byteLength: bin.length, uri: ext0 ? ext0.uri : embedded ? dataUri(bin) : `${base}.bin` }];
      this.appendExtraBuffers(json, out);
      this.applyBuffer0Props(json);
      this.lastJson = json;
      out.set(`${base}.gltf`, this.serialize(json));
      if (bin.length && (ext0 || !embedded)) out.set(ext0 ? ext0.file : `${base}.bin`, bin);
      if (!embedded) for (const [f, b] of sidecars) out.set(f, b);
    }
    for (const [f, b] of this.extraFiles) out.set(f, b);
    return out;
  }
}
