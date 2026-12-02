/**
 * Lit_Shading (lit.shading): behaviours that only show under lighting. Every cell has a reference swatch (left) that
 * spells out what the test swatch (right) leaves implicit, and the render harness compares their mean colours in the
 * LIT staging (a fixed directional light plus dim ambient, src/oracle/lit.ts). Oracle: comparePair, so these items are
 * "weak" in the coverage matrix by design (a pair proves two renders agree, it cannot say what they agree on); the
 * mutants are JSON rewrites that make a correct viewer render what the broken viewer would, and each changes the pair.
 *
 * behaviour=flatNormals       spec "Using Primitive Data" (Specification.adoc l.1801): without NORMAL the primitive has implicit
 *                             flat normals. a: an indexed roof (two slopes sharing the ridge vertices, so SMOOTH normals would
 *                             differ on the dark slope); b: one planar quad tilted 50 degrees (a viewer that assumes +Z normals
 *                             differs). Reference: the same triangles, non-indexed, with explicit face normals. A MUST in the spec.
 * behaviour=tangentGeneration l.1809: without TANGENT and with a normalTexture the tangents are generated with MikkTSpace from the
 *                             positions, normals and the normal texture's UVs. The quad's UVs are rotated (u runs along +Y), so a viewer
 *                             that assumes tangent = +X shows a different shading; b mirrors v (tangent w = -1), so a viewer that always
 *                             uses bitangent = cross(N, T) does too. Reference: explicit TANGENT (0,1,0,w). The spec says SHOULD
 *                             and "default MikkTSpace", so viewers may differ on degenerate UV layouts; this one is regular.
 * behaviour=backfaceFlip      l.2948: a doubleSided material negates the normals of back-facing triangles before lighting. The test
 *                             quad is wound clockwise (its back faces the camera) with normals n' = -n; the reference is a normal
 *                             front-facing quad with normal n. Both are doubleSided.
 */
import type { CellBuilder } from "../../cell/cell";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { dataUri, f32, fromDataUri } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { add3, cross3, dot3, LIT_TOL, litIntensity, norm3, scale3, type V3 } from "../../oracle/lit";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { FULL_UV, NEAREST_CLAMP } from "../materialCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

const BEHAVIOURS = ["flatNormals", "tangentGeneration", "backfaceFlip"] as const;
const HW = 0.215; // half width of a swatch
const HH = 0.215;
const SW_Y = 0.05;
const BASE: [number, number, number, number] = [0.9, 0.9, 0.9, 1];
const rad = (d: number) => (d * Math.PI) / 180;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const q8 = (x: number) => Math.round(x * 255);

interface Geo {
  positions: V3[];
  normals?: V3[];
  uvs?: [number, number][];
  tangents?: [number, number, number, number][];
  indices?: number[];
}

/** What the harness pair marker and the simulator need to know about the design. */
interface LitSim {
  behaviour: (typeof BEHAVIOURS)[number];
  variant: "a" | "b";
}

/* ---- flat normals ---- */
function roof(): { pos: V3[]; idx: number[] } {
  const zp = 2 * HW; // 63 degree slopes: the shared ridge makes SMOOTH normals differ a lot on the slope facing away from the sun
  return {
    pos: [[-HW, -HH, 0], [0, -HH, zp], [HW, -HH, 0], [-HW, HH, 0], [0, HH, zp], [HW, HH, 0]],
    idx: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]
  };
}
const TILT = Math.tan(rad(50));
function tiltedQuad(): { pos: V3[]; idx: number[] } {
  const z = (x: number) => r6(x * TILT); // plane z = k x: normal (-k, 0, 1), tilted toward -X, away from the sun
  return { pos: [[-HW, -HH, z(-HW)], [HW, -HH, z(HW)], [HW, HH, z(HW)], [-HW, HH, z(-HW)]], idx: [0, 1, 2, 0, 2, 3] };
}
const faceNormal = (a: V3, b: V3, c: V3): V3 => norm3(cross3([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));

function flatGeo(variant: "a" | "b"): { test: Geo; ref: Geo; markerBox: { x: [number, number]; y: [number, number] } } {
  const { pos, idx } = variant === "a" ? roof() : tiltedQuad();
  const test: Geo = { positions: pos, indices: idx };
  // reference: non-indexed, explicit face normals
  const positions: V3[] = [];
  const normals: V3[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [pos[idx[t]], pos[idx[t + 1]], pos[idx[t + 2]]];
    const n = faceNormal(tri[0], tri[1], tri[2]);
    for (const v of tri) (positions.push(v), normals.push(n));
  }
  // marker: the slope that faces away from the sun (left half of the roof; the whole quad for b)
  return { test, ref: { positions, normals }, markerBox: { x: variant === "a" ? [-HW, 0] : [-HW, HW], y: [-HH, HH] } };
}
const smoothNormals = (pos: V3[], idx: number[]): V3[] => {
  const acc: V3[] = pos.map(() => [0, 0, 0] as V3);
  for (let t = 0; t < idx.length; t += 3) {
    const n = faceNormal(pos[idx[t]], pos[idx[t + 1]], pos[idx[t + 2]]);
    for (let k = 0; k < 3; k++) acc[idx[t + k]] = add3(acc[idx[t + k]], n);
  }
  return acc.map(norm3);
};

/* ---- tangent generation ---- */
const TS = (deg: number, dx: number, dy: number): V3 => norm3([Math.sin(rad(deg)) * dx, Math.sin(rad(deg)) * dy, Math.cos(rad(deg))]);
/** Tangent-space normal in the texture: a: tilted 50 degrees along +bitangent; b: -bitangent (and a little along +tangent) so the mirrored tangent frame matters. */
const tsNormal = (variant: "a" | "b"): V3 => (variant === "a" ? TS(50, 0, 1) : norm3([0.2, -0.77, 0.6]));
const texelOf = (n: V3): V3 => [q8((n[0] + 1) / 2), q8((n[1] + 1) / 2), q8((n[2] + 1) / 2)];
const decodeTexel = (t: V3): V3 => norm3(t.map((c) => (2 * c) / 255 - 1) as V3);
const tangentW = (variant: "a" | "b"): 1 | -1 => (variant === "a" ? 1 : -1);
/** UVs of BL, BR, TR, TL: u runs along +Y; v along +X (a) or -X (b). */
function rotatedUvs(variant: "a" | "b"): [number, number][] {
  const v = (x: number) => (variant === "a" ? (x + HW) / (2 * HW) : 1 - (x + HW) / (2 * HW));
  const u = (y: number) => (y + HH) / (2 * HH);
  return [[u(-HH), v(-HW)], [u(-HH), v(HW)], [u(HH), v(HW)], [u(HH), v(-HW)]];
}
const QUAD: V3[] = [[-HW, -HH, 0], [HW, -HH, 0], [HW, HH, 0], [-HW, HH, 0]];

/* ---- back faces ---- */
const BACK_N = (variant: "a" | "b"): V3 => (variant === "a" ? norm3([-Math.sin(rad(50)), 0, Math.cos(rad(50))]) : norm3([0.2, 0.55, 0.8]));

function addGeo(cell: CellBuilder, name: string, x: number, g: Geo, mat: MatSpec): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const p = g.positions;
  const min = [0, 1, 2].map((i) => Math.min(...p.map((v) => v[i])));
  const max = [0, 1, 2].map((i) => Math.max(...p.map((v) => v[i])));
  const attributes: Record<string, number> = { POSITION: doc.addPositions(p.flat(), min, max) };
  if (g.normals) attributes.NORMAL = doc.addFloats(g.normals.flat(), "VEC3");
  if (g.uvs) attributes.TEXCOORD_0 = doc.addTexCoords(g.uvs.flat());
  if (g.tangents) attributes.TANGENT = doc.addFloats(g.tangents.flat(), "VEC4");
  const prim: Record<string, unknown> = { attributes, material: materialIndex(scene, mat), mode: 4 };
  if (g.indices) prim.indices = doc.addIndices16(g.indices);
  const mesh = doc.push("meshes", { name, primitives: [prim] });
  cell.addChild(scene.node({ name, mesh, translation: [x, SW_Y, 0.01] }));
}

const flatImg = (c: V3): RGBAImage => new RGBAImage(8, 8, [c[0], c[1], c[2], 255]);

export function build(p: Params, cell: CellBuilder): void {
  const variant = p.variant as "a" | "b";
  const beh = p.behaviour as LitSim["behaviour"];
  const baseMat = (name: string, extra: Partial<MatSpec> = {}): MatSpec => ({ name, baseColorFactor: BASE, metallicFactor: 0, roughnessFactor: 1, ...extra });
  const X = { ref: -0.235, test: 0.235 };
  let box: { x: [number, number]; y: [number, number] } = { x: [-HW, HW], y: [-HH, HH] };
  if (beh === "flatNormals") {
    const g = flatGeo(variant);
    addGeo(cell, "reference", X.ref, g.ref, baseMat("reference"));
    addGeo(cell, "test", X.test, g.test, baseMat("test"));
    box = g.markerBox;
  } else if (beh === "tangentGeneration") {
    const texel = texelOf(tsNormal(variant));
    const nrm = { img: { name: "normal_tex", image: flatImg(texel) }, sampler: NEAREST_CLAMP };
    const n: V3[] = QUAD.map(() => [0, 0, 1]);
    const uvs = rotatedUvs(variant);
    const w = tangentW(variant);
    addGeo(cell, "reference", X.ref, { positions: QUAD, normals: n, uvs, tangents: QUAD.map(() => [0, 1, 0, w] as [number, number, number, number]), indices: [0, 1, 2, 0, 2, 3] }, baseMat("reference", { normalTex: nrm }));
    addGeo(cell, "test", X.test, { positions: QUAD, normals: n, uvs, indices: [0, 1, 2, 0, 2, 3] }, baseMat("test", { normalTex: nrm }));
  } else {
    const n = BACK_N(variant);
    const nFlip = scale3(n, -1);
    addGeo(cell, "reference", X.ref, { positions: QUAD, normals: QUAD.map(() => n), indices: [0, 1, 2, 0, 2, 3] }, baseMat("reference", { doubleSided: true }));
    // clockwise winding: the camera sees the back face
    addGeo(cell, "test", X.test, { positions: QUAD, normals: QUAD.map(() => nFlip), indices: [0, 2, 1, 0, 3, 2] }, baseMat("test", { doubleSided: true }));
  }
  const sw = (x: number) => cell.boxOf([x + (box.x[0] + box.x[1]) / 2, SW_Y + (box.y[0] + box.y[1]) / 2], [box.x[1] - box.x[0], box.y[1] - box.y[0]], 1);
  cell.addMarker({ id: "reference", oracle: "comparePair", box: sw(X.ref), expected: "green" });
  cell.addMarker({ id: "test", oracle: "comparePair", pairWith: "reference", box: sw(X.test), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { behaviour: beh, variant } satisfies LitSim });
}

/* ---- CPU model: mean Lambert intensity of both swatches under the viewer's semantics ---- */
function meanIntensity(n: (s: number, t: number) => V3): number {
  let sum = 0;
  const N = 8;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) sum += litIntensity(n((i + 0.5) / N, (j + 0.5) / N));
  return sum / (N * N);
}

export function simulatePair(sim: LitSim, viewer: Params): { ref: number; test: number } {
  const { behaviour, variant } = sim;
  if (behaviour === "flatNormals") {
    const g = flatGeo(variant);
    const refN = g.ref.normals!;
    const flat = (tri: number): V3 => refN[tri * 3];
    // left slope of the roof = triangles 0,1 (variant a); the whole quad (b)
    const ref = meanIntensity(() => flat(0));
    const mode = String(viewer.absentNormals ?? "flat");
    if (mode === "flat") return { ref, test: meanIntensity(() => flat(0)) };
    if (mode === "up") return { ref, test: meanIntensity(() => [0, 0, 1]) };
    // smooth: interpolate the averaged vertex normals across the left slope: L edge (x = -HW) .. ridge (x = 0)
    const s = smoothNormals(g.test.positions, g.test.indices!);
    return { ref, test: meanIntensity((a) => (variant === "a" ? norm3(add3(scale3(s[0], 1 - a), scale3(s[1], a))) : s[0])) };
  }
  if (behaviour === "tangentGeneration") {
    const n = tsNormal(variant);
    const N: V3 = [0, 0, 1];
    const frame = (T: V3, w: number) => {
      const B = scale3(cross3(N, T), w);
      return norm3(add3(scale3(T, n[0]), scale3(B, n[1]), scale3(N, n[2])));
    };
    const ref = frame([0, 1, 0], tangentW(variant));
    const mode = String(viewer.tangent ?? "mikk");
    const test = mode === "mikk" ? ref : mode === "xAxis" ? frame([1, 0, 0], 1) : frame([0, 1, 0], -tangentW(variant));
    return { ref: litIntensity(ref), test: litIntensity(test) };
  }
  const n = BACK_N(variant);
  const shown = viewer.flipBackNormals === false ? scale3(n, -1) : n;
  return { ref: litIntensity(n), test: litIntensity(shown) };
}

function simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
  return markers.map((m) => {
    if (!m.sim) return ["green"] as Colour[];
    const r = simulatePair(m.sim as LitSim, viewer);
    return [Math.abs(r.ref - r.test) <= LIT_TOL ? "green" : "red"] as Colour[];
  });
}

/** The test mesh of the cell (node "test"). */
const testPrim = (j: GltfJson): any => j.meshes.find((m: any) => m.name === "test").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
const bufBytes = (j: GltfJson): Uint8Array => fromDataUri(j.buffers[0].uri);
const setBuf = (j: GltfJson, bytes: Uint8Array): void => {
  j.buffers[0].uri = dataUri(bytes);
  j.buffers[0].byteLength = bytes.length;
};
/** Append a float accessor to the embedded buffer and attach it to the test primitive. */
const addAttr = (j: GltfJson, name: string, rows: number[][], type: "VEC3" | "VEC4"): void => {
  const bytes = f32(rows.flat());
  const prev = bufBytes(j);
  const at = Math.ceil(prev.length / 4) * 4;
  const all = new Uint8Array(at + bytes.length);
  all.set(prev);
  all.set(bytes, at);
  setBuf(j, all);
  j.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, target: 34962 });
  j.accessors.push({ bufferView: j.bufferViews.length - 1, componentType: CT.f32, count: rows.length, type });
  testPrim(j).attributes[name] = j.accessors.length - 1;
};

const mutants: Mutant[] = [
  {
    id: "smooth-normals-when-absent", covers: ["behaviour.flat-normals-when-absent"],
    description: "viewer computes smooth (vertex-averaged) normals when NORMAL is absent instead of flat face normals", mutate: (p) => ({ ...p, absentNormals: "smooth" }),
    rewrite: (j) => {
      const pr = testPrim(j);
      const pos = readVec3(j, pr.attributes.POSITION);
      const idx = readIdx(j, pr.indices);
      addAttr(j, "NORMAL", smoothNormals(pos, idx), "VEC3");
    },
    appliesTo: (p) => p.behaviour === "flatNormals" && p.variant === "a"
  },
  {
    id: "plus-z-normals-when-absent", covers: ["behaviour.flat-normals-when-absent"],
    description: "viewer shades with a constant +Z normal when NORMAL is absent", mutate: (p) => ({ ...p, absentNormals: "up" }),
    rewrite: (j) => addAttr(j, "NORMAL", readVec3(j, testPrim(j).attributes.POSITION).map(() => [0, 0, 1]), "VEC3"),
    appliesTo: (p) => p.behaviour === "flatNormals"
  },
  {
    id: "tangent-assumed-x-axis", covers: ["behaviour.tangent-generation", "mesh.primitive.attributes=TANGENT"],
    description: "viewer ignores the texture coordinates when generating tangents and uses T = +X, B = +Y", mutate: (p) => ({ ...p, tangent: "xAxis" }),
    rewrite: (j) => addAttr(j, "TANGENT", [0, 1, 2, 3].map(() => [1, 0, 0, 1]), "VEC4"),
    appliesTo: (p) => p.behaviour === "tangentGeneration" && p.variant === "a"
  },
  {
    id: "tangent-handedness-ignored", covers: ["behaviour.tangent-generation", "mesh.primitive.attributes=TANGENT"],
    description: "viewer generates the right tangent direction but always takes bitangent = cross(N, T) (ignores that mirrored UVs flip it)", mutate: (p) => ({ ...p, tangent: "noHandedness" }),
    rewrite: (j) => addAttr(j, "TANGENT", [0, 1, 2, 3].map(() => [0, 1, 0, 1]), "VEC4"),
    appliesTo: (p) => p.behaviour === "tangentGeneration" && p.variant === "b"
  },
  {
    id: "back-face-normals-not-flipped", covers: ["behaviour.backface-normal-flip", "material.doubleSided"],
    description: "viewer lights back faces of a double-sided material with the un-negated normal", mutate: (p) => ({ ...p, flipBackNormals: false }),
    rewrite: (j) => {
      const acc = j.accessors[testPrim(j).attributes.NORMAL];
      const view = j.bufferViews[acc.bufferView];
      const bytes = bufBytes(j);
      const f = new Float32Array(bytes.buffer, bytes.byteOffset + view.byteOffset + (acc.byteOffset ?? 0), acc.count * 3);
      for (let i = 0; i < f.length; i++) f[i] = -f[i];
      setBuf(j, bytes);
    },
    appliesTo: (p) => p.behaviour === "backfaceFlip"
  }
];

function readVec3(j: GltfJson, accIdx: number): V3[] {
  const acc = j.accessors[accIdx];
  const view = j.bufferViews[acc.bufferView];
  const bytes = bufBytes(j);
  const at = bytes.byteOffset + view.byteOffset + (acc.byteOffset ?? 0);
  const f = new Float32Array(bytes.buffer.slice(at, at + acc.count * 12));
  return Array.from({ length: acc.count }, (_, i) => [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]] as V3);
}
function readIdx(j: GltfJson, accIdx: number): number[] {
  const acc = j.accessors[accIdx];
  const view = j.bufferViews[acc.bufferView];
  const bytes = bufBytes(j);
  const at = bytes.byteOffset + view.byteOffset + (acc.byteOffset ?? 0);
  return Array.from(new Uint16Array(bytes.buffer.slice(at, at + acc.count * 2)));
}

export const litShading: FeatureModule = registerFeature({
  id: "lit.shading",
  group: "Lit_Shading",
  summary: "Lit comparePair of behaviours that need lighting: implicit flat normals, tangent generation from the normal texture's UVs, and negated normals on the back faces of double-sided materials.",
  axes: [
    { name: "behaviour", values: [...BEHAVIOURS] },
    { name: "variant", values: ["a", "b"] }
  ],
  oracle: "comparePair",
  covers: [
    "behaviour.flat-normals-when-absent",
    "behaviour.tangent-generation",
    "behaviour.backface-normal-flip",
    "mesh.primitive.attributes=NORMAL",
    "mesh.primitive.attributes=TANGENT",
    "material.normalTexture",
    "material.doubleSided"
  ],
  coverWhere: {
    "behaviour.flat-normals-when-absent": { behaviour: ["flatNormals"] },
    "behaviour.tangent-generation": { behaviour: ["tangentGeneration"] },
    "behaviour.backface-normal-flip": { behaviour: ["backfaceFlip"] },
    "mesh.primitive.attributes=NORMAL": { behaviour: ["flatNormals", "backfaceFlip"] },
    "mesh.primitive.attributes=TANGENT": { behaviour: ["tangentGeneration"] },
    "material.normalTexture": { behaviour: ["tangentGeneration"] },
    "material.doubleSided": { behaviour: ["backfaceFlip"] }
  },
  coverNotes: {
    "behaviour.tangent-generation": "SHOULD in the spec (l.1809); only a pair of swatches proves it, so the item stays weak",
    "behaviour.flat-normals-when-absent": "MUST in the spec (l.1801) but verified only by a lit pair"
  },
  golden: true,
  lighting: "lit",
  mutants,
  build,
  simulate
});
