/**
 * Uncompressed sources of the compression tests (KHR_draco_mesh_compression, KHR_meshopt_compression): the data the Node-side
 * generator (scripts/gen-compressed.ts) encodes into the committed blobs (src/features/khr/blobs/*), the DECOY data the optional
 * (fallback) form of the assets carries, and the stream tables both modules read. Browser-safe, no encoder in here.
 *
 * The test object is the ✓ plate of the occlusion family (src/features/geom/common.ts): a quad of 4 vertices / 2 triangles at layer 2 that
 * covers the red X plate (layer 1). Its geometry exists ONLY in the compressed data. A viewer that cannot decode (or ignores the
 * extension) falls back to the DECOY: the fallback accessors / buffer views of the optional form describe a plate that draws nothing
 * (positions collapsed onto the diagonal, or indices wound clockwise and culled) or textures / lights / colours the plate wrongly
 * (the X tile, a normal facing away, a white vertex colour on an orange tile). The red X then stays visible. The spec asks real files
 * for equivalent fallback data (draco README l.141, meshopt l.159: "non-normative"); an intentionally different fallback is still valid glTF
 * (the validator checks only accessor bounds against the fallback bytes, which the decoy keeps exact) and is the only way to prove which data the viewer used.
 */
import { CHECK_BL, CHECK_SIZE, CHECK_Z, X_TR, corners, cornerUvs, type UvWin } from "../geom/common";

export type V3 = [number, number, number];

/** Atlas flavours of the plate: the plain check atlas (ATLAS_BL) or the tinted one (orange check x COLOR_0 (0,1,1) = green; src/features/khr/dracoCompression.ts). */
export type Look = "plain" | "tinted";
/** Check window of the tinted atlas: tile 3 (bottom-right) of a 2x2 atlas, inset like the other check windows (geom/common.ts INSET). Not tile 0, so that missing UVs (texel 0,0) land on an X. */
export const CHECK_BR_WIN: UvWin = { u: [0.5 + 0.006, 1 - 0.006], v: [0.5 + 0.006, 1 - 0.006] };

export const PLATE_SIZE = CHECK_SIZE;
const P = corners(CHECK_SIZE, CHECK_Z); // BL, BR, TR, TL
export const POSITIONS: number[] = P.flat();
export const POS_MIN: V3 = [-CHECK_SIZE / 2, -CHECK_SIZE / 2, CHECK_Z].map(Math.fround) as V3;
export const POS_MAX: V3 = [CHECK_SIZE / 2, CHECK_SIZE / 2, CHECK_Z].map(Math.fround) as V3;
export const INDICES = [0, 1, 2, 0, 2, 3];
/** Clockwise winding of the same triangles: back faces, culled by every viewer's default (single sided materials). */
export const INDICES_CW = [0, 2, 1, 0, 3, 2];
export const NORMALS: number[] = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
export const NORMALS_AWAY: number[] = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
export const COLORS3: number[] = [0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1];
export const COLORS3_WHITE: number[] = Array.from({ length: 12 }, () => 1);
/** Decoy positions: all four vertices on the BL-TR diagonal (same bounds, so the accessor min / max stay exact; no area, draws nothing). */
/** The plate rotated by -90 degrees about Z (vertex (x, y) -> (y, -x)): the QUATERNION case's animation rotates the node by +90 degrees back to upright. */
export const POSITIONS_ROT: number[] = Array.from({ length: 4 }, (_, i) => [POSITIONS[3 * i + 1], -POSITIONS[3 * i], POSITIONS[3 * i + 2]]).flat();
export const POSITIONS_DECOY: number[] = [...P[0], ...P[2], ...P[0], ...P[2]];

export const uvOf = (look: Look): number[] => cornerUvs(look === "tinted" ? CHECK_BR_WIN : CHECK_BL).flat();
/** The decoy UVs: the top-right tile of either atlas, a red X. */
export const uvDecoyOf = (): number[] => cornerUvs(X_TR).flat();

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
export const uvRounded = (look: Look): number[] => uvOf(look).map(round6);
export const uvDecoyRounded = (): number[] => uvDecoyOf().map(round6);

// ------------------------------------------------------------------------------------------------------------- Draco
export type DracoSemantic = "POSITION" | "NORMAL" | "TEXCOORD_0" | "COLOR_0";
/** Attribute sets that go into the Draco stream. Each uncompressed attribute of the primitive that is not in the set keeps its real data in a plain buffer view. */
export const DRACO_SETS: Record<string, DracoSemantic[]> = {
  pos: ["POSITION"],
  posUv: ["POSITION", "TEXCOORD_0"],
  posNormalUv: ["POSITION", "NORMAL", "TEXCOORD_0"],
  posUvColor: ["POSITION", "TEXCOORD_0", "COLOR_0"],
  all: ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0"]
};
/** All attributes the primitive carries (the set of the compressed ones is a subset: draco README l.109). */
export const DRACO_PRIMITIVE_ATTRS = (set: string): DracoSemantic[] => (set === "pos" ? ["POSITION", "TEXCOORD_0"] : DRACO_SETS[set]);
export const dracoLook = (set: string): Look => (DRACO_SETS[set].includes("COLOR_0") ? "tinted" : "plain");
/** Quantization bits per attribute (the encoder's SetAttributeQuantization). */
export const DRACO_QUANT: Record<string, Record<DracoSemantic, number>> = {
  fine: { POSITION: 14, NORMAL: 10, TEXCOORD_0: 12, COLOR_0: 8 },
  coarse: { POSITION: 8, NORMAL: 8, TEXCOORD_0: 8, COLOR_0: 8 }
};
/** Insertion order of the attributes into the Draco mesh = their attribute ids: "encoder" order (POSITION first, as exporters write) or reversed (a viewer that assumes id == position in the semantic list fails). */
export const dracoOrder = (set: string, ids: string): DracoSemantic[] => (ids === "reversed" ? [...DRACO_SETS[set]].reverse() : DRACO_SETS[set]);
/** Every blob the generator writes: [set, quant, ids] (reversed ids only where there is more than one attribute). */
export function dracoCombos(): { set: string; quant: string; ids: string }[] {
  const out: { set: string; quant: string; ids: string }[] = [];
  for (const set of Object.keys(DRACO_SETS)) for (const quant of Object.keys(DRACO_QUANT)) for (const ids of ["encoder", "reversed"]) if (!(set === "pos" && ids === "reversed") && !(quant === "coarse" && ids === "reversed")) out.push({ set, quant, ids });
  return out;
}
export const dracoKey = (set: string, quant: string, ids: string): string => `${set}.${quant}.${ids}`;
/** Real (non-decoy) data of one semantic for the plate of the given look. */
export function dracoData(sem: DracoSemantic, look: Look): { values: number[]; comps: number } {
  switch (sem) {
    case "POSITION": return { values: POSITIONS, comps: 3 };
    case "NORMAL": return { values: NORMALS, comps: 3 };
    case "TEXCOORD_0": return { values: uvRounded(look), comps: 2 };
    case "COLOR_0": return { values: COLORS3, comps: 3 };
  }
}
export function dracoDecoy(sem: DracoSemantic): number[] {
  switch (sem) {
    case "POSITION": return POSITIONS_DECOY;
    case "NORMAL": return NORMALS_AWAY;
    case "TEXCOORD_0": return uvDecoyRounded();
    case "COLOR_0": return COLORS3_WHITE;
  }
}

// ----------------------------------------------------------------------------------------------------------- meshopt
export type MeshoptMode = "ATTRIBUTES" | "TRIANGLES" | "INDICES";
export type MeshoptFilter = "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR";

/** One compressed buffer view: what the decoder must produce (`raw`, the layout the parent bufferView describes) and what the encoder is fed. */
export interface MeshoptStream {
  name: string;
  mode: MeshoptMode;
  filter: MeshoptFilter;
  /** Stride of one element in bytes (`byteStride` of the extension and, for vertex data, of the parent view). */
  stride: number;
  count: number;
  /** Filters: the float elements (4 floats per element for OCTAHEDRAL / QUATERNION / COLOR, stride / 4 for EXPONENTIAL) the filter encoder is fed, and its bit parameter. */
  filterInput?: { floats: number[]; bits: number };
  /** NONE filter: the bytes the decoder must produce. Filters: the exact bytes of the (lossy) filter OUTPUT are in the blob; the decoder test compares floats. */
  raw?: Uint8Array;
}

const bytesOf = (a: ArrayBufferView): Uint8Array => new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
const f32b = (v: number[]) => bytesOf(new Float32Array(v));
const u16b = (v: number[]) => bytesOf(new Uint16Array(v));
const u32b = (v: number[]) => bytesOf(new Uint32Array(v));
/** Interleave: element i = concat of every stream's element i (all float32 arrays with their component counts). */
export function interleave(streams: { values: number[]; comps: number }[], count = 4): Uint8Array {
  const parts: number[] = [];
  for (let i = 0; i < count; i++) for (const s of streams) parts.push(...s.values.slice(i * s.comps, (i + 1) * s.comps));
  return f32b(parts);
}

/** The octahedral / color filters take 4 floats per element (x, y, z, w). */
const vec4 = (v3: number[], w: number): number[] => Array.from({ length: 4 }, (_, i) => [v3[3 * i], v3[3 * i + 1], v3[3 * i + 2], w]).flat();

/** All streams; the key is the name (bitstream version is a separate dimension of the blob key). */
export const MESHOPT_STREAMS: Record<string, (look: Look) => MeshoptStream> = {
  pos: () => ({ name: "pos", mode: "ATTRIBUTES", filter: "NONE", stride: 12, count: 4, raw: f32b(POSITIONS) }),
  uv: (look) => ({ name: `uv.${look}`, mode: "ATTRIBUTES", filter: "NONE", stride: 8, count: 4, raw: f32b(uvRounded(look)) }),
  posUv: (look) => ({ name: `posUv.${look}`, mode: "ATTRIBUTES", filter: "NONE", stride: 20, count: 4, raw: interleave([{ values: POSITIONS, comps: 3 }, { values: uvRounded(look), comps: 2 }]) }),
  idx16Tri: () => ({ name: "idx16Tri", mode: "TRIANGLES", filter: "NONE", stride: 2, count: 6, raw: u16b(INDICES) }),
  idx32Tri: () => ({ name: "idx32Tri", mode: "TRIANGLES", filter: "NONE", stride: 4, count: 6, raw: u32b(INDICES) }),
  idx16Seq: () => ({ name: "idx16Seq", mode: "INDICES", filter: "NONE", stride: 2, count: 6, raw: u16b(INDICES) }),
  idx32Seq: () => ({ name: "idx32Seq", mode: "INDICES", filter: "NONE", stride: 4, count: 6, raw: u32b(INDICES) }),
  posExp: () => ({ name: "posExp", mode: "ATTRIBUTES", filter: "EXPONENTIAL", stride: 12, count: 4, filterInput: { floats: POSITIONS, bits: 15 } }),
  nrm8Oct: () => ({ name: "nrm8Oct", mode: "ATTRIBUTES", filter: "OCTAHEDRAL", stride: 4, count: 4, filterInput: { floats: vec4(NORMALS, 1), bits: 8 } }),
  nrm16Oct: () => ({ name: "nrm16Oct", mode: "ATTRIBUTES", filter: "OCTAHEDRAL", stride: 8, count: 4, filterInput: { floats: vec4(NORMALS, 1), bits: 12 } }),
  col8: () => ({ name: "col8", mode: "ATTRIBUTES", filter: "COLOR", stride: 4, count: 4, filterInput: { floats: vec4(COLORS3, 1), bits: 8 } }),
  // two keys of the same rotation, +90 degrees about Z, as a QUATERNION-filtered snorm16 VEC4 animation output (stride 8)
  quat: () => ({ name: "quat", mode: "ATTRIBUTES", filter: "QUATERNION", stride: 8, count: 2, filterInput: { floats: [0, 0, Math.SQRT1_2, Math.SQRT1_2, 0, 0, Math.SQRT1_2, Math.SQRT1_2], bits: 16 } }),
  col16: () => ({ name: "col16", mode: "ATTRIBUTES", filter: "COLOR", stride: 8, count: 4, filterInput: { floats: vec4(COLORS3, 1), bits: 12 } })
};

/** Streams that depend on the look (the UV window differs between the atlases). */
export const LOOK_DEPENDENT = new Set(["uv", "posUv"]);
export const meshoptKey = (stream: string, look: Look, version: 0 | 1): string => `${stream}.${LOOK_DEPENDENT.has(stream) ? look : "plain"}.v${version}`;

export const MESHOPT_VERSIONS: (0 | 1)[] = [0, 1];
/** Every (stream, look, version) blob the generator writes. */
export function allMeshoptKeys(): { key: string; stream: MeshoptStream; version: 0 | 1 }[] {
  const out: { key: string; stream: MeshoptStream; version: 0 | 1 }[] = [];
  for (const [name, make] of Object.entries(MESHOPT_STREAMS)) {
    for (const look of (LOOK_DEPENDENT.has(name) ? ["plain", "tinted"] : ["plain"]) as Look[]) {
      for (const version of MESHOPT_VERSIONS) out.push({ key: meshoptKey(name, look, version), stream: make(look), version });
    }
  }
  return out;
}

// ---- decoy bytes of the fallback buffer views (what an optional form holds instead of the real data) ----
/** Fallback data per stream: same layout as `raw`, different content. */
export function meshoptDecoy(name: string, look: Look): Uint8Array {
  switch (name) {
    case "pos": case "posExp": return f32b(POSITIONS_DECOY);
    case "uv": return f32b(uvDecoyRounded());
    case "posUv": return interleave([{ values: POSITIONS_DECOY, comps: 3 }, { values: uvDecoyRounded(), comps: 2 }]);
    case "idx16Tri": case "idx16Seq": return u16b(INDICES_CW);
    case "idx32Tri": case "idx32Seq": return u32b(INDICES_CW);
    case "nrm8Oct": return bytesOf(Int8Array.from(Array.from({ length: 4 }, () => [0, 0, -127, 0]).flat()));
    case "nrm16Oct": return bytesOf(Int16Array.from(Array.from({ length: 4 }, () => [0, 0, -32767, 0]).flat()));
    // decoy rotation: +45 degrees about Z (the plate then stays 45 degrees off: the corners of the X plate stick out)
    case "quat": return bytesOf(Int16Array.from(Array.from({ length: 2 }, () => [0, 0, 12540, 30274]).flat()));
    case "col8": return bytesOf(Uint8Array.from(Array.from({ length: 4 }, () => [255, 255, 255, 255]).flat()));
    case "col16": return bytesOf(Uint16Array.from(Array.from({ length: 4 }, () => [65535, 65535, 65535, 65535]).flat()));
  }
  throw new Error(`no decoy for stream ${name} (${look})`);
}
/** Real uncompressed data (the layout the parent view describes) of a NONE-filter stream, or of a filter stream as the exact values the decoder is expected to approximate. */
export const meshoptTruth = (name: string, look: Look): Uint8Array | number[] => {
  const s = MESHOPT_STREAMS[name](look);
  return s.raw ?? s.filterInput!.floats;
};
