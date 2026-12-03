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
}

export interface DocImage {
  name: string;
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/ktx2";
  /** File name of the sidecar written in the `glTF` folder layout (default `<name>.png|jpg|ktx2`): fixtures of media types derived from the first bytes (no extension, a misleading one). */
  fileName?: string;
  /** Media type written into the data URI header (default `mimeType`; "" omits it: `data:;base64,...`): the header of a data URI that does not name the image type. */
  dataMime?: string;
  /**
   * Force how the image is referenced: "uri" (separate file; only honoured in the `glTF` folder
   * layout), "bufferView", or "dataUri" (not honoured inside a GLB). Where a forced source cannot be
   * honoured, or when unset, the container default applies.
   */
  source?: "uri" | "bufferView" | "dataUri";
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
  private extraBufferExtra = new Map<number, { placeholder?: boolean; json?: Record<string, unknown> }>();
  /** Container variations of the glTF-Binary rendition. */
  glb: GlbOptions = {};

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
  addBuffer(bytes: Uint8Array, opts?: { placeholder?: boolean; json?: Record<string, unknown> }): number {
    this.extraBuffers.push(padTo(bytes, 4));
    if (opts) this.extraBufferExtra.set(this.extraBuffers.length - 1, opts);
    return this.extraBuffers.length;
  }
  private appendExtraBuffers(json: Record<string, any>): void {
    this.extraBuffers.forEach((b, i) => {
      const x = this.extraBufferExtra.get(i);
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

  /** Legacy-style single document with an embedded/external buffer uri (images must be absent). */
  finishGltf(bufferUri: string | null = null): Uint8Array {
    const bin = this.bin();
    const json = structuredClone(this.json);
    if (bin.length) json.buffers = [{ byteLength: bin.length, uri: bufferUri ?? dataUri(bin) }];
    return pretty(json);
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
        const withExt = (o: Record<string, unknown>) => (img.extensions ? { ...o, extensions: structuredClone(img.extensions) } : o);
        // "uri" needs the glTF folder layout; a data URI inside a GLB is discouraged (validator warning)
        const src = (img.source === "uri" && format !== "glTF") || (img.source === "dataUri" && format === "glTF-Binary") ? undefined : img.source;
        if (src === "bufferView" || (!src && format === "glTF-Binary")) {
          const byteOffset = w.add(img.bytes);
          (json.bufferViews ??= []).push({ buffer: 0, byteOffset, byteLength: img.bytes.length });
          return withExt({ name: img.name, bufferView: json.bufferViews.length - 1, mimeType: img.mimeType });
        }
        if (src === "dataUri" || (!src && format === "glTF-Embedded")) return withExt({ name: img.name, uri: dataUri(img.bytes, img.dataMime ?? img.mimeType) });
        const file = img.fileName ?? `${img.name}.${img.mimeType === "image/png" ? "png" : img.mimeType === "image/ktx2" ? "ktx2" : "jpg"}`;
        sidecars.push([file, img.bytes]);
        return withExt({ name: img.name, uri: file });
      });
    }
    let bin = w.bytes();
    if (format === "glTF-Binary") {
      const tail = this.glb.binTail ?? 0;
      if (tail) bin = padTo(concat([...w.parts, new Uint8Array(tail)]), 4);
      if (bin.length) json.buffers = [{ byteLength: tail ? w.len + tail : bin.length }];
      this.appendExtraBuffers(json);
      const text = compact(json);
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
      out.set(`${base}.glb`, glb2([{ type: T_JSON, bytes: jsonChunk }, ...(bin.length ? [{ type: T_BIN, bytes: bin }] : [])]));
    } else if (format === "glTF-Embedded") {
      if (bin.length) json.buffers = [{ byteLength: bin.length, uri: dataUri(bin) }];
      this.appendExtraBuffers(json);
      out.set(`${base}.gltf`, pretty(json));
    } else {
      if (bin.length) json.buffers = [{ byteLength: bin.length, uri: `${base}.bin` }];
      this.appendExtraBuffers(json);
      out.set(`${base}.gltf`, pretty(json));
      if (bin.length) out.set(`${base}.bin`, bin);
      for (const [f, b] of sidecars) out.set(f, b);
    }
    return out;
  }
}
