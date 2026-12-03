/**
 * Mesh_Primitives (mesh.primitives): several primitives per mesh and the vertex attributes that decide how a primitive is read
 * (gap-audit rows G23, G24, G26, G27). Specification.adoc line numbers are those of the local copy used by the audit.
 *
 *   four-prims        l.1590-1601  ONE mesh, four primitives, each with its own material, mode, indices and attributes: a plate made of four quadrants
 *                                  (BL: indexed list, atlas A / BR: NON-indexed list, atlas B with its check in the other corner / TR: indexed TRIANGLE_STRIP,
 *                                  atlas A / TL: list with COLOR_0 (0,1,1) over an orange-on-black tile that only the vertex colour turns green). A primitive
 *                                  that is missing, drawn with a neighbour's material, indices or colours shows the red X below it.
 *   shared-material   l.1590-1601  two primitives of one mesh SHARE one material but differ in attributes: the left half has COLOR_0 (white), the right half
 *                                  has none. Engines that key a shader variant to the material read the missing colour of the second primitive as black.
 *   no-position-first / -last  l.1816  SHOULD: a primitive WITHOUT POSITION is skipped (indexed or not). The mesh's other primitive must still draw. A viewer that
 *                                  fails the whole mesh, or stops at the bad primitive, loses the check. (The spec says SHOULD skip: a viewer that supplies
 *                                  positions by other means is allowed; nothing here is a MUST beyond "the sibling primitive still draws".)
 *   vec3-alpha-<mode>-<type>  l.1837  a VEC3 COLOR_0 has alpha 1.0, also as unorm8 / unorm16, on a BLEND or MASK (cutoff 0.5) material: the plate stays an
 *                                  opaque keeper over the X. A viewer that reads the missing alpha as 0 (or garbage) makes it vanish.
 *   color1-decoy      l.2705       only COLOR_0 multiplies the base colour: COLOR_1 (1,0,0) must be ignored next to COLOR_0 (0,1,1)
 *   color1-neutral    l.2705       the same with a NEUTRAL COLOR_0 (1,1,1) over the green check: COLOR_1 (1,0,0) must not tint the plate
 *                                  (COLOR_1 without COLOR_0 would be invalid: indexed semantics must be continuous, MESH_PRIMITIVE_INDEXED_SEMANTIC_CONTINUITY)
 *
 * Mutants are baked JSON rewrites of what a broken viewer computes (the CPU evaluator, sceneEval.ts, plus the alpha rules of tests/p2geom.test.ts, proves red).
 */
import { dataUri, u16, u8 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { b64decode } from "../../oracle/sceneEval";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, ATLAS_TL, bounds, CHECK_BL, CHECK_SIZE, CHECK_TL, CHECK_Z, FULL, mutant, TINTED, type UvWin } from "./common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import type { SamplePoint } from "../../oracle/types";

type V3 = [number, number, number];
const H = CHECK_SIZE / 2;

/** One primitive of a plate made of several: positions (unique, in draw order for non-indexed), optional indices, mode, material, extra attributes. */
export interface PrimDef {
  positions: V3[];
  uv: [number, number][];
  indices?: number[];
  mode: number;
  material: number;
  attributes?: Record<string, number>;
}

/** Texture coordinates of a world position inside the plate (x, y in [-H, H]) for a UV window. */
export const uvAt = (win: UvWin, x: number, y: number): [number, number] => [win.u[0] + ((x + H) / CHECK_SIZE) * (win.u[1] - win.u[0]), win.v[1] - ((y + H) / CHECK_SIZE) * (win.v[1] - win.v[0])];

/** Add the mesh (one entry per primitive) and a node under the cell. Returns the mesh index. */
export function addPrimMesh(cell: CellBuilder, prims: PrimDef[], name = "check.plate"): number {
  const doc = cell.scene.doc;
  const primitives = prims.map((pd) => {
    const b = bounds(pd.positions);
    const attributes: Record<string, number> = { POSITION: doc.addPositions(pd.positions.flat(), b.min, b.max), TEXCOORD_0: doc.addTexCoords(pd.uv.flat()), ...(pd.attributes ?? {}) };
    const prim: Record<string, unknown> = { attributes, material: pd.material, mode: pd.mode };
    if (pd.indices) prim.indices = doc.addIndices16(pd.indices);
    return prim;
  });
  const mesh = doc.push("meshes", { name, primitives });
  cell.addChild(cell.scene.node({ name, mesh }));
  return mesh;
}

/** VEC3 / VEC4 colour accessor in the requested component type. */
function colorAccessor(cell: CellBuilder, rows: number[][], type: "f32" | "u8" | "u16"): number {
  const doc = cell.scene.doc;
  const n = rows[0].length;
  const flat = rows.flat();
  if (type === "f32") return doc.addFloats(flat, n === 3 ? "VEC3" : "VEC4");
  const bytes = type === "u8" ? u8(flat.map((x) => Math.round(x * 255))) : u16(flat.map((x) => Math.round(x * 65535)));
  // vertex attribute data must start on 4-byte boundaries and a VEC3 of unorm8 / unorm16 needs a byteStride padded to 4 bytes
  const elem = n * (type === "u8" ? 1 : 2);
  const stride = Math.ceil(elem / 4) * 4;
  const padded = new Uint8Array(rows.length * stride);
  rows.forEach((_, i) => padded.set(bytes.subarray(i * elem, (i + 1) * elem), i * stride));
  const view = doc.addView(padded, { target: 34962, ...(stride !== elem ? { byteStride: stride } : {}) });
  return doc.addAccessor({ bufferView: view, componentType: type === "u8" ? CT.u8 : CT.u16, normalized: true, count: rows.length, type: n === 3 ? "VEC3" : "VEC4" });
}

/** Append an accessor to buffer 0 of an embedded glTF (mutants). */
function appendAccessor(j: GltfJson, bytes: Uint8Array, fields: Record<string, unknown>): number {
  const old = b64decode(/^data:[^,]*,(.*)$/.exec(j.buffers[0].uri)![1]);
  const off = Math.ceil(old.length / 4) * 4;
  const grown = new Uint8Array(off + Math.ceil(bytes.length / 4) * 4);
  grown.set(old);
  grown.set(bytes, off);
  j.buffers[0] = { byteLength: grown.length, uri: dataUri(grown) };
  const bv = j.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.length, target: 34962 }) - 1;
  return j.accessors.push({ bufferView: bv, ...fields }) - 1;
}
const floatBytes = (rows: number[][]): Uint8Array => new Uint8Array(Float32Array.from(rows.flat()).buffer);

/* ---------------------------------------------------------------- cases */
export const CASES = [
  "four-prims", "shared-material", "no-position-first", "no-position-last",
  "vec3-alpha-BLEND-f32", "vec3-alpha-BLEND-u8", "vec3-alpha-BLEND-u16", "vec3-alpha-MASK-f32", "vec3-alpha-MASK-u8", "vec3-alpha-MASK-u16",
  "color1-decoy", "color1-neutral"
] as const;
type Case = (typeof CASES)[number];
const caseOf = (p: Params) => String(p.case) as Case;
const isAlpha = (c: Case) => c.startsWith("vec3-alpha");
const isNoPos = (c: Case) => c.startsWith("no-position");
const isColor1 = (c: Case) => c.startsWith("color1");

/** Samples in every quadrant (frame bands and strokes): the plate is judged where EACH primitive of four-prims draws. */
const QUAD_SAMPLES: SamplePoint[] = [
  { s: 0.08, t: 0.25 }, { s: 0.92, t: 0.25 }, { s: 0.08, t: 0.75 }, { s: 0.92, t: 0.75 }, { s: 0.398, t: 0.655 }, { s: 0.55, t: 0.54 }, { s: 0.59, t: 0.49 }
];

const quadList = (x0: number, x1: number, y0: number, y1: number, win: UvWin, indexed: boolean): PrimDef => {
  const c: V3[] = [[x0, y0, CHECK_Z], [x1, y0, CHECK_Z], [x1, y1, CHECK_Z], [x0, y1, CHECK_Z]];
  const uv = (v: V3) => uvAt(win, v[0], v[1]);
  if (indexed) return { positions: c, uv: c.map(uv), indices: [0, 1, 2, 0, 2, 3], mode: 4, material: -1 };
  const seq = [0, 1, 2, 0, 2, 3].map((i) => c[i]);
  return { positions: seq, uv: seq.map(uv), mode: 4, material: -1 };
};

function build(p: Params, cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const c = caseOf(p);
  addXPlate(cell);
  if (c === "four-prims") {
    const A = atlasMaterial(cell, ATLAS_TL);
    const B = atlasMaterial(cell, ATLAS_BL);
    const T = atlasMaterial(cell, TINTED);
    const bl = { ...quadList(-H, 0, -H, 0, CHECK_TL, true), material: A };
    const br = { ...quadList(0, H, -H, 0, CHECK_BL, false), material: B };
    // top-right as a strip [TL, BL, TR, BR]
    const sc: V3[] = [[0, H, CHECK_Z], [0, 0, CHECK_Z], [H, H, CHECK_Z], [H, 0, CHECK_Z]];
    const tr: PrimDef = { positions: sc, uv: sc.map((v) => uvAt(CHECK_TL, v[0], v[1])), indices: [0, 1, 2, 3], mode: 5, material: A };
    // top-left: the whole tile (FULL window) times COLOR_0 (0,1,1)
    const tl = quadList(-H, 0, 0, H, FULL, true);
    // the quadrant shows the matching quarter of the tile (the FULL window spans the whole plate)
    tl.uv = tl.positions.map((v) => uvAt(FULL, v[0], v[1]));
    tl.material = T;
    tl.attributes = { COLOR_0: doc.addFloats(tl.positions.flatMap(() => [0, 1, 1, 1]), "VEC4") };
    addPrimMesh(cell, [bl, br, tr, tl]);
    addCheckMarker(cell, { samples: QUAD_SAMPLES });
  } else if (c === "shared-material") {
    const A = atlasMaterial(cell, ATLAS_TL);
    const left = { ...quadList(-H, 0, -H, H, CHECK_TL, true), material: A };
    left.attributes = { COLOR_0: doc.addFloats(left.positions.flatMap(() => [1, 1, 1, 1]), "VEC4") };
    const right = { ...quadList(0, H, -H, H, CHECK_TL, true), material: A };
    addPrimMesh(cell, [left, right]);
    addCheckMarker(cell, { samples: QUAD_SAMPLES });
  } else if (isNoPos(c)) {
    const A = atlasMaterial(cell, ATLAS_TL);
    const good = { ...quadList(-H, H, -H, H, CHECK_TL, true), material: A };
    // a primitive without POSITION: a decoy red X material, TEXCOORD_0 and indices only
    const bad = { positions: [], uv: [[0, 0], [1, 0], [1, 1]] as [number, number][], mode: 4, material: atlasMaterial(cell, ATLAS_TL, "x.decoy") } as PrimDef;
    const mk = (pd: PrimDef) => {
      const attributes: Record<string, number> = { TEXCOORD_0: doc.addTexCoords(pd.uv.flat()) };
      return { attributes, indices: doc.addIndices16([0, 1, 2]), material: pd.material, mode: 4 };
    };
    const b = bounds(good.positions);
    const goodPrim = { attributes: { POSITION: doc.addPositions(good.positions.flat(), b.min, b.max), TEXCOORD_0: doc.addTexCoords(good.uv.flat()) }, indices: doc.addIndices16(good.indices!), material: A, mode: 4 };
    const prims = c === "no-position-first" ? [mk(bad), goodPrim] : [goodPrim, mk(bad)];
    const mesh = doc.push("meshes", { name: "check.plate", primitives: prims });
    cell.addChild(cell.scene.node({ name: "check.plate", mesh }));
    addCheckMarker(cell);
  } else if (isAlpha(c)) {
    const [, , mode, type] = c.split("-") as [string, string, "BLEND" | "MASK", "f32" | "u8" | "u16"];
    const pd = quadList(-H, H, -H, H, CHECK_TL, true);
    pd.material = atlasAlphaMaterial(cell, mode);
    pd.attributes = { COLOR_0: colorAccessor(cell, pd.positions.map(() => [1, 1, 1]), type) };
    addPrimMesh(cell, [pd]);
    addCheckMarker(cell);
  } else {
    // colour-set cases: COLOR_0 (0,1,1) over the orange tile, or neutral COLOR_0 over the green check; COLOR_1 (1,0,0) is the decoy
    const decoy = c === "color1-decoy";
    const pd = quadList(-H, H, -H, H, decoy ? FULL : CHECK_TL, true);
    pd.material = atlasMaterial(cell, decoy ? TINTED : ATLAS_TL);
    pd.attributes = {
      COLOR_0: doc.addFloats(pd.positions.flatMap(() => (decoy ? [0, 1, 1, 1] : [1, 1, 1, 1])), "VEC4"),
      COLOR_1: doc.addFloats(pd.positions.flatMap(() => [1, 0, 0, 1]), "VEC4")
    };
    addPrimMesh(cell, [pd]);
    addCheckMarker(cell);
  }
}

/** The atlas material with an alpha mode: BLEND, or MASK with the default cutoff 0.5 written explicitly. */
function atlasAlphaMaterial(cell: CellBuilder, mode: "BLEND" | "MASK"): number {
  const idx = atlasMaterial(cell, ATLAS_TL, `atlas-${mode}`);
  const m = cell.scene.doc.json.materials[idx];
  m.alphaMode = mode;
  if (mode === "MASK") m.alphaCutoff = 0.5;
  return idx;
}

/* ---------------------------------------------------------------- mutants */
const checkPrims = (j: GltfJson): GltfJson[] => j.meshes.find((m: GltfJson) => m.name === "check.plate").primitives;
const forPlates = (j: GltfJson, f: (pr: GltfJson) => void) => j.meshes.filter((m: GltfJson) => m.name === "check.plate").forEach((m: GltfJson) => m.primitives.forEach(f));
const is = (...cs: Case[]) => (p: Params) => cs.includes(caseOf(p));

const mutants = [
  mutant({
    id: "primitives-use-first-material", description: "Viewer draws every primitive of a mesh with the first primitive's material",
    effective: is("four-prims"), rewrite: (j, p) => is("four-prims")(p) && forPlates(j, (pr) => (pr.material = checkPrims(j)[0].material))
  }),
  mutant({
    id: "only-first-primitive", description: "Viewer draws only the first primitive of a mesh",
    effective: is("four-prims", "shared-material", "no-position-first"),
    rewrite: (j, p) => is("four-prims", "shared-material", "no-position-first")(p) && j.meshes.filter((m: GltfJson) => m.name === "check.plate").forEach((m: GltfJson) => (m.primitives = [m.primitives[0]]))
  }),
  mutant({
    id: "only-last-primitive", description: "Viewer draws only the last primitive of a mesh",
    effective: is("four-prims", "shared-material", "no-position-last"),
    rewrite: (j, p) => is("four-prims", "shared-material", "no-position-last")(p) && j.meshes.filter((m: GltfJson) => m.name === "check.plate").forEach((m: GltfJson) => (m.primitives = [m.primitives[m.primitives.length - 1]]))
  }),
  mutant({
    id: "indices-shared-across-primitives", description: "Viewer reads the first primitive's index buffer for the primitive that has none (a non-indexed primitive is drawn with a neighbour's indices)",
    effective: is("four-prims"), rewrite: (j, p) => is("four-prims")(p) && (checkPrims(j)[1].indices = checkPrims(j)[0].indices)
  }),
  mutant({
    id: "strip-drawn-as-list", description: "Viewer draws a TRIANGLE_STRIP primitive of a multi-primitive mesh as a triangle list",
    effective: is("four-prims"), rewrite: (j, p) => is("four-prims")(p) && forPlates(j, (pr) => pr.mode === 5 && (pr.mode = 4))
  }),
  mutant({
    id: "color0-ignored", description: "Viewer ignores COLOR_0",
    effective: is("four-prims"), rewrite: (j, p) => is("four-prims")(p) && forPlates(j, (pr) => delete pr.attributes.COLOR_0)
  }),
  mutant({
    id: "missing-color-read-as-black", description: "Viewer enables the vertex-colour variant for the whole shared material, so the primitive WITHOUT COLOR_0 reads (0, 0, 0, 1)",
    effective: is("shared-material"),
    rewrite: (j, p) => {
      if (!is("shared-material")(p)) return;
      const second = checkPrims(j)[1];
      second.attributes.COLOR_0 = appendAccessor(j, floatBytes([[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]]), { componentType: CT.f32, count: 4, type: "VEC4" });
    }
  }),
  mutant({
    id: "mesh-dropped-for-bad-primitive", description: "Viewer drops the whole mesh when one primitive has no POSITION",
    effective: is("no-position-first", "no-position-last"),
    rewrite: (j, p) => is("no-position-first", "no-position-last")(p) && j.meshes.filter((m: GltfJson) => m.name === "check.plate").forEach((m: GltfJson) => (m.primitives = m.primitives.filter((pr: GltfJson) => pr.attributes.POSITION === undefined)))
  }),
  mutant({
    id: "stops-at-primitive-without-position", description: "Viewer stops reading a mesh's primitives at the first one without POSITION",
    effective: is("no-position-first"),
    rewrite: (j, p) => is("no-position-first")(p) && j.meshes.filter((m: GltfJson) => m.name === "check.plate").forEach((m: GltfJson) => (m.primitives = m.primitives.filter((pr: GltfJson) => pr.attributes.POSITION === undefined)))
  }),
  mutant({
    id: "vec3-colour-alpha-zero", description: "Viewer gives a VEC3 COLOR_0 an alpha of 0 (the spec: 1.0): the BLEND / MASK plate vanishes",
    effective: (p) => isAlpha(caseOf(p)),
    rewrite: (j, p) => isAlpha(caseOf(p)) && j.materials.forEach((m: GltfJson) => m.alphaMode && ((m.pbrMetallicRoughness ??= {}).baseColorFactor = [1, 1, 1, 0]))
  }),
  mutant({
    id: "colour-set-1-used-as-colour-0", description: "Viewer takes COLOR_1 as the vertex colour (the spec: only COLOR_0 multiplies the base colour)",
    effective: (p) => isColor1(caseOf(p)),
    rewrite: (j, p) => isColor1(caseOf(p)) && forPlates(j, (pr) => ((pr.attributes.COLOR_0 = pr.attributes.COLOR_1), delete pr.attributes.COLOR_1))
  }),
  mutant({
    id: "colour-set-1-multiplied-in", description: "Viewer multiplies every COLOR_n set into the base colour (COLOR_0 * COLOR_1)",
    effective: (p) => isColor1(caseOf(p)),
    rewrite: (j, p) => isColor1(caseOf(p)) && forPlates(j, (pr) => (pr.attributes.COLOR_0 = appendAccessor(j, floatBytes([0, 1, 2, 3].map(() => (caseOf(p) === "color1-decoy" ? [0, 0, 0, 1] : [1, 0, 0, 1]))), { componentType: CT.f32, count: 4, type: "VEC4" })))
  })
];

export const meshPrimitives: FeatureModule = registerFeature({
  id: "mesh.primitives",
  group: "Mesh_Primitives",
  summary:
    "Several primitives per mesh (own material, mode, indices, attributes; a shared material over different attribute sets), SHOULD: a primitive without POSITION is skipped, a VEC3 COLOR_0 has alpha 1 on BLEND / MASK (float, unorm8, unorm16), and only COLOR_0 tints the base colour.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "occlude",
  covers: [
    "mesh.primitive.material", "mesh.primitive.mode", "mesh.primitive.indices", "mesh.primitive.attributes=COLOR_0", "mesh.primitive.attributes=COLOR_1", "mesh.primitive.mode=TRIANGLE_STRIP",
    "material.alphaMode=BLEND", "material.alphaMode=MASK", "material.alphaCutoff", "accessor.componentType=5121", "accessor.componentType=5123",
    "behaviour.mesh-multiple-primitives", "behaviour.shared-material-different-attributes", "behaviour.primitive-without-position-skipped", "behaviour.vec3-colour-alpha-one", "behaviour.only-colour-0-multiplies"
  ],
  coverWhere: {
    "mesh.primitive.material": { case: ["four-prims", "shared-material"] },
    "mesh.primitive.mode": { case: ["four-prims"] },
    "mesh.primitive.indices": { case: ["four-prims", "shared-material", "no-position-first", "no-position-last"] },
    "mesh.primitive.mode=TRIANGLE_STRIP": { case: ["four-prims"] },
    "mesh.primitive.attributes=COLOR_0": { case: ["four-prims", "shared-material", "color1-decoy", "color1-neutral", "vec3-alpha-BLEND-f32", "vec3-alpha-BLEND-u8", "vec3-alpha-BLEND-u16", "vec3-alpha-MASK-f32", "vec3-alpha-MASK-u8", "vec3-alpha-MASK-u16"] },
    "mesh.primitive.attributes=COLOR_1": { case: ["color1-decoy", "color1-neutral"] },
    "material.alphaMode=BLEND": { case: ["vec3-alpha-BLEND-f32", "vec3-alpha-BLEND-u8", "vec3-alpha-BLEND-u16"] },
    "material.alphaMode=MASK": { case: ["vec3-alpha-MASK-f32", "vec3-alpha-MASK-u8", "vec3-alpha-MASK-u16"] },
    "material.alphaCutoff": { case: ["vec3-alpha-MASK-f32", "vec3-alpha-MASK-u8", "vec3-alpha-MASK-u16"] },
    "accessor.componentType=5121": { case: ["vec3-alpha-BLEND-u8", "vec3-alpha-MASK-u8"] },
    "accessor.componentType=5123": { case: ["vec3-alpha-BLEND-u16", "vec3-alpha-MASK-u16"] },
    "behaviour.mesh-multiple-primitives": { case: ["four-prims", "shared-material"] },
    "behaviour.shared-material-different-attributes": { case: ["shared-material"] },
    "behaviour.primitive-without-position-skipped": { case: ["no-position-first", "no-position-last"] },
    "behaviour.vec3-colour-alpha-one": { case: ["vec3-alpha-BLEND-f32", "vec3-alpha-BLEND-u8", "vec3-alpha-BLEND-u16", "vec3-alpha-MASK-f32", "vec3-alpha-MASK-u8", "vec3-alpha-MASK-u16"] },
    "behaviour.only-colour-0-multiplies": { case: ["color1-decoy", "color1-neutral"] }
  },
  coverNotes: {
    "behaviour.primitive-without-position-skipped": "SHOULD in the spec (l.1816): skipping is the recommendation; the cell only requires that the other primitive of the mesh still draws"
  },
  build,
  mutants
});
