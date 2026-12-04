/**
 * Node-side encoders / decoders of the compression tests (draco3d, meshoptimizer; both pinned in package.json devDependencies).
 * Used by scripts/gen-compressed.ts (writes src/features/khr/blobs/*.ts, `--check` verifies them) and tests/compressedBlobs.test.ts.
 * The core (src/) never imports this: it only embeds the committed bytes.
 *
 * Determinism (verified, see tests/compressedBlobs.test.ts): draco3d 1.5.9 (wasm) and meshoptimizer 1.3.0 (wasm) produce byte-identical
 * output for the same input, within a process and across runs (single threaded, no timestamps / random state in either bitstream).
 */
import draco3d from "draco3d";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { b64 } from "../src/builder/bytes";
import { DRACO_QUANT, DRACO_SETS, MESHOPT_STREAMS, allMeshoptKeys, dracoCombos, dracoData, dracoKey, dracoOrder, type DracoSemantic, type Look, type MeshoptStream } from "../src/features/khr/compressedSources";
import { INDICES } from "../src/features/khr/compressedSources";
import { MS_STREAMS, MS_UV, baseOf, type MsUse } from "../src/features/khr/compressedMorphSkinSources";

/* eslint-disable @typescript-eslint/no-explicit-any */
let encM: any, decM: any;
async function modules(): Promise<{ enc: any; dec: any }> {
  encM ??= await draco3d.createEncoderModule({});
  decM ??= await draco3d.createDecoderModule({});
  return { enc: encM, dec: decM };
}

export interface DracoBlobData { b64: string; ids: Record<string, number>; bytes: Uint8Array; order: number[] }

export async function encodeDraco(set: string, quant: string, ids: string): Promise<DracoBlobData> {
  const { enc: m } = await modules();
  const look: Look = DRACO_SETS[set].includes("COLOR_0") ? "tinted" : "plain";
  const mesh = new m.Mesh();
  const mb = new m.MeshBuilder();
  mb.AddFacesToMesh(mesh, 2, new Uint32Array(INDICES));
  const type: Record<DracoSemantic, any> = { POSITION: m.POSITION, NORMAL: m.NORMAL, TEXCOORD_0: m.TEX_COORD, COLOR_0: m.COLOR };
  const idOf: Record<string, number> = {};
  for (const sem of dracoOrder(set, ids)) {
    const d = dracoData(sem, look);
    idOf[sem] = mb.AddFloatAttributeToMesh(mesh, type[sem], 4, d.comps, new Float32Array(d.values));
  }
  const e = new m.Encoder();
  e.SetSpeedOptions(5, 5);
  e.SetEncodingMethod(m.MESH_EDGEBREAKER_ENCODING);
  for (const sem of Object.keys(idOf) as DracoSemantic[]) e.SetAttributeQuantization(type[sem], DRACO_QUANT[quant][sem]);
  const buf = new m.DracoInt8Array();
  const n = e.EncodeMeshToDracoBuffer(mesh, buf);
  if (n <= 0) throw new Error("draco encode failed");
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = buf.GetValue(i) & 255;
  m.destroy(buf);
  m.destroy(e);
  m.destroy(mb);
  m.destroy(mesh);
  // Draco reorders the vertices: `order[i]` = the source vertex that decoded vertex i is (plain attributes beside the stream must follow the DECODED order, README l.141)
  const dec = await decodeDraco(bytes, idOf);
  const src = dracoData("POSITION", look).values;
  const order = Array.from({ length: dec.numPoints }, (_, i) => {
    const j = [0, 1, 2, 3].find((k) => [0, 1, 2].every((a) => Math.abs(dec.attributes.POSITION[3 * i + a] - src[3 * k + a]) < 2e-3));
    if (j === undefined) throw new Error("cannot match decoded vertex " + i);
    return j;
  });
  return { b64: b64(bytes), ids: idOf, bytes, order };
}

/** A POSITION + TEXCOORD_0 Draco stream of the morph / skin plate's base positions (14 bit) and UVs (12 bit); `order[i]` = the source vertex decoded vertex i is. */
export async function encodeDracoBase(use: MsUse): Promise<DracoBlobData> {
  const { enc: m } = await modules();
  const src = baseOf(use);
  const mesh = new m.Mesh();
  const mb = new m.MeshBuilder();
  mb.AddFacesToMesh(mesh, 2, new Uint32Array(INDICES));
  const id = mb.AddFloatAttributeToMesh(mesh, m.POSITION, 4, 3, new Float32Array(src));
  const uvId = mb.AddFloatAttributeToMesh(mesh, m.TEX_COORD, 4, 2, new Float32Array(MS_UV));
  const e = new m.Encoder();
  e.SetSpeedOptions(5, 5);
  e.SetEncodingMethod(m.MESH_EDGEBREAKER_ENCODING);
  e.SetAttributeQuantization(m.POSITION, 14);
  e.SetAttributeQuantization(m.TEX_COORD, 12);
  const buf = new m.DracoInt8Array();
  const n = e.EncodeMeshToDracoBuffer(mesh, buf);
  if (n <= 0) throw new Error("draco encode failed");
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = buf.GetValue(i) & 255;
  m.destroy(buf);
  m.destroy(e);
  m.destroy(mb);
  m.destroy(mesh);
  const dec = await decodeDraco(bytes, { POSITION: id, TEXCOORD_0: uvId });
  const order = Array.from({ length: dec.numPoints }, (_, i) => {
    const j = [0, 1, 2, 3].find((k) => [0, 1, 2].every((a) => Math.abs(dec.attributes.POSITION[3 * i + a] - src[3 * k + a]) < 2e-3));
    if (j === undefined) throw new Error("cannot match decoded vertex " + i);
    return j;
  });
  return { b64: b64(bytes), ids: { POSITION: id, TEXCOORD_0: uvId }, bytes, order };
}

export interface DracoDecoded { numPoints: number; numFaces: number; attributes: Record<string, number[]>; faces: number[] }
/** Decode a Draco stream; `ids` maps semantic -> attribute (unique) id. */
export async function decodeDraco(bytes: Uint8Array, ids: Record<string, number>): Promise<DracoDecoded> {
  const { dec: m } = await modules();
  const d = new m.Decoder();
  const mesh = new m.Mesh();
  const st = d.DecodeArrayToMesh(bytes, bytes.length, mesh);
  if (!st.ok()) throw new Error("draco decode failed: " + st.error_msg());
  const attributes: Record<string, number[]> = {};
  const numPoints = mesh.num_points();
  for (const [sem, id] of Object.entries(ids)) {
    const a = d.GetAttributeByUniqueId(mesh, id);
    const arr = new m.DracoFloat32Array();
    d.GetAttributeFloatForAllPoints(mesh, a, arr);
    attributes[sem] = Array.from({ length: arr.size() }, (_, i) => arr.GetValue(i));
    m.destroy(arr);
  }
  const faces: number[] = [];
  const fa = new m.DracoInt32Array();
  const numFaces = mesh.num_faces();
  for (let f = 0; f < numFaces; f++) {
    d.GetFaceFromMesh(mesh, f, fa);
    for (let k = 0; k < 3; k++) faces.push(fa.GetValue(k));
  }
  m.destroy(fa);
  m.destroy(mesh);
  m.destroy(d);
  return { numPoints, numFaces, attributes, faces };
}

// ----------------------------------------------------------------------------------------------------------- meshopt
export async function encodeMeshopt(s: MeshoptStream, version: 0 | 1): Promise<Uint8Array> {
  await MeshoptEncoder.ready;
  let source: Uint8Array;
  if (s.filter === "NONE") source = s.raw!;
  else {
    const f = new Float32Array(s.filterInput!.floats);
    const bits = s.filterInput!.bits;
    source = s.filter === "OCTAHEDRAL" ? MeshoptEncoder.encodeFilterOct(f, s.count, s.stride, bits)
      : s.filter === "QUATERNION" ? MeshoptEncoder.encodeFilterQuat(f, s.count, s.stride, bits)
      : s.filter === "COLOR" ? MeshoptEncoder.encodeFilterColor(f, s.count, s.stride, bits)
      : MeshoptEncoder.encodeFilterExp(f, s.count, s.stride, bits, "SharedVector");
  }
  return MeshoptEncoder.encodeGltfBuffer(source, s.count, s.stride, s.mode, version);
}
/** Decode a stream exactly as a loader would: the bitstream, then the filter. Returns the bytes of the parent bufferView layout. */
export async function decodeMeshopt(s: MeshoptStream, compressed: Uint8Array): Promise<Uint8Array> {
  await MeshoptDecoder.ready;
  const out = new Uint8Array(s.count * s.stride);
  MeshoptDecoder.decodeGltfBuffer(out, s.count, s.stride, compressed, s.mode, s.filter === "NONE" ? undefined : s.filter);
  return out;
}

// ------------------------------------------------------------------------------------------------------- the blob files
const HEAD = "// GENERATED by scripts/gen-compressed.ts (draco3d 1.5.9, meshoptimizer 1.3.0). Do not edit: `pnpm gen:compressed` rewrites it, `pnpm gen:compressed --check` verifies it.\n";
function chunk(s: string): string {
  return s;
}
export async function generateFiles(): Promise<Record<string, string>> {
  const draco: string[] = [HEAD, "export interface DracoBlob {\n  /** Base64 of the Draco bitstream. */\n  b64: string;\n  /** Attribute (unique) ids by glTF semantic. */\n  ids: Record<string, number>;\n  /** Decoded vertex i is source vertex order[i] (Draco reorders vertices). */\n  order: number[];\n}\n", "export const DRACO_BLOBS: Record<string, DracoBlob> = {\n"];
  for (const c of dracoCombos()) {
    const r = await encodeDraco(c.set, c.quant, c.ids);
    draco.push(`  ${JSON.stringify(dracoKey(c.set, c.quant, c.ids))}: { ids: ${JSON.stringify(r.ids)}, order: ${JSON.stringify(r.order)}, b64: ${JSON.stringify(chunk(r.b64))} },\n`);
  }
  draco.push("};\n");
  const mo: string[] = [HEAD, "/** Base64 of the compressed bitstream of every stream (key = stream.look.vVERSION, see compressedSources.ts). */\n", "export const MESHOPT_BLOBS: Record<string, string> = {\n"];
  for (const { key, stream, version } of allMeshoptKeys()) mo.push(`  ${JSON.stringify(key)}: ${JSON.stringify(b64(await encodeMeshopt(stream, version)))},\n`);
  mo.push("};\n");
  const ms: string[] = [HEAD, "/** Draco POSITION streams of the morph / skin base plates (ext.compressedMorphSkin) and meshopt v1 streams of their data. */\n", "export const MS_DRACO: Record<string, { ids: Record<string, number>; order: number[]; b64: string }> = {\n"];
  for (const use of ["morph", "skin"] as MsUse[]) {
    const r = await encodeDracoBase(use);
    ms.push(`  ${JSON.stringify(use)}: { ids: ${JSON.stringify(r.ids)}, order: ${JSON.stringify(r.order)}, b64: ${JSON.stringify(r.b64)} },\n`);
  }
  ms.push("};\nexport const MS_MESHOPT: Record<string, string> = {\n");
  for (const s of Object.values(MS_STREAMS)) ms.push(`  ${JSON.stringify(s.name)}: ${JSON.stringify(b64(await MeshoptEncoder.encodeGltfBuffer(s.raw, s.count, s.stride, "ATTRIBUTES", 1)))},\n`);
  ms.push("};\n/** The same streams as the v0 bitstream (the multi-vendor EXT_meshopt_compression control). */\nexport const MS_MESHOPT0: Record<string, string> = {\n");
  for (const s of Object.values(MS_STREAMS)) ms.push(`  ${JSON.stringify(s.name)}: ${JSON.stringify(b64(await MeshoptEncoder.encodeGltfBuffer(s.raw, s.count, s.stride, "ATTRIBUTES", 0)))},\n`);
  ms.push("};\n");
  return { "src/features/khr/blobs/draco.ts": draco.join(""), "src/features/khr/blobs/meshopt.ts": mo.join(""), "src/features/khr/blobs/morphSkin.ts": ms.join("") };
}
export { MESHOPT_STREAMS };
