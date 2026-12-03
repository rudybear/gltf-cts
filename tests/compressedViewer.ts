/**
 * Reference viewers for the compression tests: they read the generated asset JSON the way the specs say a loader must (decode the compressed
 * data with the REAL decoders draco3d / meshoptimizer) and return a PLAIN glTF (accessors with data) that the CPU scene evaluator can draw.
 * Mutants are applied to the JSON first (Mutant.rewrite), so a mutant proves "a viewer that reads the rewritten asset correctly shows red".
 */
import { dataUri, f32, fromDataUri, u16, u32 } from "../src/builder/bytes";
import { decodeDraco } from "../scripts/compressedCodec";
import { MeshoptDecoder } from "meshoptimizer";
import type { GltfJson } from "../src/features/khr/compressedCommon";
import { platePrimitive } from "../src/features/khr/compressedCommon";

const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Append a buffer of `bytes` (data URI) and return its index. */
function addBuffer(json: GltfJson, bytes: Uint8Array): number {
  json.buffers.push({ byteLength: bytes.length, uri: dataUri(bytes) });
  return json.buffers.length - 1;
}
const bytesOfBuffer = (json: GltfJson, index: number): Uint8Array => {
  const b = json.buffers[index];
  if (!b?.uri) throw new Error(`buffer ${index} has no data (placeholder): a viewer cannot read it`);
  return fromDataUri(b.uri);
};

/** KHR_draco_mesh_compression, spec l.127-133: decode first, fill indices and the attributes named by the extension from the decoded geometry; other attributes as usual. */
export async function dracoReference(src: GltfJson): Promise<GltfJson> {
  const json = structuredClone(src);
  const prim = platePrimitive(json);
  const ext = prim.extensions?.KHR_draco_mesh_compression;
  if (!ext) return json;
  const view = json.bufferViews[ext.bufferView];
  const all = bytesOfBuffer(json, view.buffer);
  const stream = all.slice(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  const out = await decodeDraco(stream, ext.attributes);
  for (const [sem, id] of Object.entries<number>(prim.attributes)) {
    if (!(sem in ext.attributes)) continue;
    const acc = json.accessors[id];
    const n = TYPE_N[acc.type];
    const have = out.attributes[sem].length / out.numPoints; // components the stream stores for this attribute id
    const values: number[] = [];
    for (let i = 0; i < out.numPoints; i++) for (let c = 0; c < n; c++) values.push(c < have ? out.attributes[sem][i * have + c] : 0);
    const buf = addBuffer(json, f32(values));
    json.bufferViews.push({ buffer: buf, byteLength: values.length * 4 });
    acc.bufferView = json.bufferViews.length - 1;
    delete acc.byteOffset;
    acc.count = out.numPoints;
    if (sem === "POSITION") {
      acc.min = [0, 1, 2].map((a) => Math.min(...values.filter((_, k) => k % 3 === a)));
      acc.max = [0, 1, 2].map((a) => Math.max(...values.filter((_, k) => k % 3 === a)));
    }
  }
  const idx = json.accessors[prim.indices];
  const wide = out.numPoints > 65535;
  const buf = addBuffer(json, wide ? u32(out.faces) : u16(out.faces));
  json.bufferViews.push({ buffer: buf, byteLength: out.faces.length * (wide ? 4 : 2) });
  Object.assign(idx, { bufferView: json.bufferViews.length - 1, count: out.faces.length, componentType: wide ? 5125 : 5123 });
  delete idx.byteOffset;
  return json;
}

export interface MeshoptReadOptions { /** record violations of the extension's validity rules (l.79-89) */ problems?: string[] }
/** KHR_meshopt_compression, spec l.37-119: every view with the extension is decompressed (bitstream, then filter) into the layout of its parent view. */
export async function meshoptReference(src: GltfJson, opts: MeshoptReadOptions = {}): Promise<GltfJson> {
  await MeshoptDecoder.ready;
  const json = structuredClone(src);
  const bad = (m: string) => opts.problems?.push(m);
  for (const [vi, view] of (json.bufferViews as GltfJson[]).entries()) {
    const ext = view.extensions?.KHR_meshopt_compression ?? view.extensions?.EXT_meshopt_compression;
    if (!ext) continue;
    const { mode, count, byteStride } = ext;
    const filter = ext.filter ?? "NONE";
    if (view.byteLength !== byteStride * count) bad(`view ${vi}: parent byteLength ${view.byteLength} != byteStride ${byteStride} x count ${count}`);
    if (mode === "ATTRIBUTES" && !(byteStride % 4 === 0 && byteStride >= 4 && byteStride <= 256)) bad(`view ${vi}: ATTRIBUTES stride ${byteStride}`);
    if (mode === "TRIANGLES" && count % 3) bad(`view ${vi}: TRIANGLES count ${count}`);
    if (mode !== "ATTRIBUTES" && ![2, 4].includes(byteStride)) bad(`view ${vi}: ${mode} stride ${byteStride}`);
    if (mode !== "ATTRIBUTES" && filter !== "NONE") bad(`view ${vi}: ${mode} with filter ${filter}`);
    if (filter === "OCTAHEDRAL" && ![4, 8].includes(byteStride)) bad(`view ${vi}: OCTAHEDRAL stride ${byteStride}`);
    if (filter === "QUATERNION" && byteStride !== 8) bad(`view ${vi}: QUATERNION stride ${byteStride}`);
    if (filter === "EXPONENTIAL" && byteStride % 4) bad(`view ${vi}: EXPONENTIAL stride ${byteStride}`);
    if (filter === "COLOR" && ![4, 8].includes(byteStride)) bad(`view ${vi}: COLOR stride ${byteStride}`);
    const compressed = bytesOfBuffer(json, ext.buffer).slice(ext.byteOffset ?? 0, (ext.byteOffset ?? 0) + ext.byteLength);
    const out = new Uint8Array(count * byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, count, byteStride, compressed, mode, filter === "NONE" ? undefined : filter);
    view.buffer = addBuffer(json, out);
    view.byteOffset = 0;
    delete view.extensions;
    // the layout the parent view describes now has real data; the (decoy / placeholder) fallback buffers are no longer referenced
  }
  return json;
}

/** Strip the `fallback` placeholders so the evaluator (which loads every buffer) accepts the JSON. */
export function dropDeadBuffers(json: GltfJson): GltfJson {
  const used = new Set<number>();
  for (const v of json.bufferViews ?? []) used.add(v.buffer);
  json.buffers.forEach((b: GltfJson, i: number) => { if (!b.uri) b.uri = dataUri(new Uint8Array(b.byteLength)); void used; });
  return json;
}
