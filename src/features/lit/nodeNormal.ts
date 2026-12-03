/**
 * Lit_NodeNormal (lit.nodeNormal): SELF-VERIFYING transformation of shading normals by a node transform (gap-audit row G17).
 *
 * Positions transform with the node's global matrix M; normals transform with its INVERSE TRANSPOSE (the matrix that keeps them perpendicular to
 * the surface under a non-uniform scale or a shear), and a negative-determinant node reverses the winding of its triangles but does NOT negate or
 * otherwise re-mirror the normals a second time (Specification.adoc, Transformations / Meshes sections, l.878-982 and l.2205-2208).
 *
 * Staging and oracle are those of lit.normalGate (the same "reveal" trick, `lighting: "asset"`): a green metal plate lit by ONE directional light placed
 * on the mirror direction of the EXPECTED world-space shading normal, so it reads green only when the viewer's normal is that one and black with a
 * dim red ghost X for any normal tens of degrees away. The plate carries provided (non-geometric) NORMALs n_l, so the cell isolates the normal
 * transform; its positions are the inverse image of the world-space square under M (as in node.transform), so the plate always lands on its box.
 *
 *   nonuniform         node scale (2, 0.5, 1): the correct world normal is M^-T n_l; the model matrix would tilt it ~35 degrees too far
 *   mirror             node scale (-1, 1, 1): winding reversed, the normal mirrored once (n_x -> -n_x). Normal not mirrored / negated are the wrong readings
 *   sheared            parent scale (2, 0.5, 1) over a child rotated 35 degrees: the global matrix has shear (see node.hierarchy)
 *   mirror-nonuniform  node scale (-2, 0.5, 1): both at once
 *
 * Mutants are baked: they rewrite the stored NORMALs n' = M^T n_wrong, so that a CORRECT viewer (n_w = M^-T n') arrives at exactly the wrong
 * world normal the broken viewer would use. `shadeNode` below is an independent CPU reader of the glTF JSON; it proves correct = five green samples
 * and every mutant red.
 */
import { CellBuilder } from "../../cell/cell";
import { SceneBuilder } from "../../cell/scene";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { dataUri, f32, fromDataUri } from "../../builder/bytes";
import { localWith } from "../../oracle/animation";
import { det3, invert, mul, transformPoint, type Mat4 } from "../../oracle/mat4";
import { add3, dot3, norm3, scale3, type V3 } from "../../oracle/lit";
import { linearToSrgb8 } from "../../oracle/material";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { classifyColour } from "../../raster/markers";
import { NEAREST_CLAMP } from "../materialCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { ghostImage, mirrorLight, POINTS, rotationTo } from "./normalGate";
import { localMat, parentMap, trsOf, type Local, type V4 } from "../geom/skinCommon";
import { readAccessor, loadBuffers } from "../../oracle/sceneEval";

const EXT = "KHR_lights_punctual";
type Q = [number, number, number, number];
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const rad = (d: number) => (d * Math.PI) / 180;
const qz = (deg: number): V4 => [0, 0, Math.sin(rad(deg) / 2), Math.cos(rad(deg) / 2)];

export const CASES = ["nonuniform", "mirror", "sheared", "mirror-nonuniform"] as const;
type Case = (typeof CASES)[number];
const caseOf = (p: Params) => String(p.case) as Case;

const PLATE = 0.36;
const SW_Y = 0.05;
const Z = 0.01;
const ROUGH = 0.25;
const LUX = 0.5;

interface Design {
  chain: Local[];
  /** The intended WORLD-space shading normal of the plate (the light sits on its mirror direction). */
  nWorld: V3;
}
export function designOf(p: Params): Design {
  switch (caseOf(p)) {
    case "nonuniform":
      return { chain: [{ s: [2, 0.5, 1] }], nWorld: norm3([-0.45, 0.15, 0.88]) };
    case "mirror":
      return { chain: [{ s: [-1, 1, 1] }], nWorld: norm3([0.4, -0.2, 0.88]) };
    case "sheared":
      return { chain: [{ s: [2, 0.5, 1] }, { r: qz(35) }], nWorld: norm3([0.35, 0.25, 0.9]) };
    default:
      return { chain: [{ s: [-2, 0.5, 1] }], nWorld: norm3([0.4, 0.2, 0.88]) };
  }
}
const product = (cs: Local[]): Mat4 => cs.map(localMat).reduce((a, b) => mul(a, b));
/** n -> M3^-T n (the correct normal transform), normalised. */
export function invTranspose(M: Mat4, n: V3): V3 {
  const inv = invert(M);
  return norm3([0, 1, 2].map((k) => inv[k * 4] * n[0] + inv[k * 4 + 1] * n[1] + inv[k * 4 + 2] * n[2]) as V3);
}
/** n -> M3 n, normalised (the model-matrix reading). */
const model = (M: Mat4, n: V3): V3 => norm3([0, 1, 2].map((k) => M[k] * n[0] + M[4 + k] * n[1] + M[8 + k] * n[2]) as V3);
/** M^T n: the object-space normal whose correct transform is `n`. */
const transposeOf = (M: Mat4, n: V3): V3 => norm3([0, 1, 2].map((k) => M[4 * k] * n[0] + M[4 * k + 1] * n[1] + M[4 * k + 2] * n[2]) as V3);
/** Object-space normal stored in the asset: the one whose correct transform is the intended world normal (n_l = M^T n_w). */
export const localNormal = (p: Params): V3 => transposeOf(product(designOf(p).chain), designOf(p).nWorld);
export const expectedNormal = (p: Params): V3 => invTranspose(product(designOf(p).chain), localNormal(p));

const GHOST = { name: "ghost_x", image: ghostImage() };
const MAT: MatSpec = { name: "node-normal", baseColorFactor: [0, 1, 0, 1], metallicFactor: 1, roughnessFactor: ROUGH, emissiveFactor: [1, 1, 1], emissiveTex: { img: GHOST, sampler: NEAREST_CLAMP } };

function build(p: Params, cell: CellBuilder): void {
  const d = designOf(p);
  const scene = cell.scene;
  const doc = scene.doc;
  const M = product(d.chain);
  const h = PLATE / 2;
  const world: V3[] = [[-h, SW_Y - h, Z], [h, SW_Y - h, Z], [h, SW_Y + h, Z], [-h, SW_Y + h, Z]];
  const local = world.map((c) => transformPoint(invert(M), c).map((x) => Math.fround(r6(x))) as V3);
  const min = [0, 1, 2].map((i) => Math.min(...local.map((v) => v[i])));
  const max = [0, 1, 2].map((i) => Math.max(...local.map((v) => v[i])));
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(local.flat(), min, max),
    NORMAL: doc.addFloats(local.flatMap(() => localNormal(p).map(r6)), "VEC3"),
    TEXCOORD_0: doc.addTexCoords([0, 1, 1, 1, 1, 0, 0, 0])
  };
  // BL BR TR TL is counter-clockwise in WORLD space; a negative determinant reverses the rule, so the plate is wound clockwise to stay front-facing
  const indices = doc.addIndices16(det3(M) < 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  const mesh = doc.push("meshes", { name: "plate", primitives: [{ attributes, indices, material: materialIndex(scene, MAT), mode: 4 }] });
  const ids = d.chain.map((c, i) => doc.push("nodes", { name: i === d.chain.length - 1 ? "plate" : `xf${i + 1}`, ...(i === d.chain.length - 1 ? { mesh } : {}), ...trsOf(c) }));
  ids.forEach((id, i) => i + 1 < ids.length && (doc.json.nodes[id].children = [ids[i + 1]]));
  cell.addChild(ids[0]);
  const root = (doc.json.extensions ??= {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  root[EXT] = { lights: [{ type: "directional", color: [1, 1, 1], intensity: LUX }] };
  const rot: Q = rotationTo(mirrorLight(expectedNormal(p)));
  cell.addRoot(doc.push("nodes", { name: "light", rotation: rot, extensions: { [EXT]: { light: 0 } } }));
  const used = (doc.json.extensionsUsed ??= []) as string[];
  if (!used.includes(EXT)) used.push(EXT);
  cell.addMarker({ id: "plate", oracle: "reveal", box: cell.boxOf([0, SW_Y], [PLATE, PLATE], 1), expected: "green", samplePoints: POINTS, sim: { case: p.case } });
}

/* ---------------------------------------------------------------- independent reader */
const srgbToLin = (c: number): number => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const sRGB = (x: number): number => linearToSrgb8(Math.min(1, Math.max(0, x)));
const qRot = (q: Q, v: V3): V3 => {
  const [x, y, z, w] = q;
  const t: V3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
};

/** Colour class at each sample point of the plate, read from the glTF JSON the way a conforming viewer shades it (world normal = M^-T n, light from the asset). */
export function shadeNode(j: GltfJson): Colour[] {
  const bufs = loadBuffers(j);
  const ni = j.nodes.findIndex((n: GltfJson) => n.name === "plate");
  const parent = parentMap(j);
  const world = (i: number): Mat4 => (parent.has(i) ? mul(world(parent.get(i)!), localWith(j.nodes[i])) : localWith(j.nodes[i]));
  const M = world(ni);
  const prim = j.meshes[j.nodes[ni].mesh].primitives[0];
  const pos = readAccessor(j, bufs, prim.attributes.POSITION).map((v) => transformPoint(M, v) as V3);
  const nrm = readAccessor(j, bufs, prim.attributes.NORMAL)[0] as V3;
  const idx = readAccessor(j, bufs, prim.indices).map((e) => e[0]);
  const a = pos[idx[0]], b = pos[idx[1]], c = pos[idx[2]];
  const areaW = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  const front = areaW * (det3(M) < 0 ? -1 : 1) > 0;
  const N = invTranspose(M, nrm);
  const mat = j.materials[prim.material];
  const pbr = mat.pbrMetallicRoughness ?? {};
  const base: V3 = (pbr.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3);
  const metal: number = pbr.metallicFactor ?? 1;
  const rough: number = pbr.roughnessFactor ?? 1;
  const lights: { dir: V3; lux: number }[] = [];
  if ((j.extensionsUsed ?? []).includes(EXT))
    for (const n of j.nodes) {
      const li = n.extensions?.[EXT]?.light;
      if (li !== undefined) lights.push({ dir: qRot((n.rotation ?? [0, 0, 0, 1]) as Q, [0, 0, -1]), lux: j.extensions[EXT].lights[li].intensity ?? 1 });
    }
  const ghost = ghostImage();
  const out: Colour[] = [];
  for (const sp of POINTS) {
    if (!front) { out.push("other"); continue; }
    let rgb: V3 = [0, 0, 0];
    for (const L of lights) {
      const l = scale3(L.dir, -1);
      const NL = Math.max(0, dot3(N, l));
      if (NL <= 0) continue;
      const V: V3 = [0, 0, 1];
      const Hh = norm3(add3(l, V));
      const NH = dot3(N, Hh), NV = Math.max(1e-4, dot3(N, V)), VH = dot3(V, Hh);
      const al = rough * rough, a2 = al * al;
      const D = a2 / (Math.PI * Math.pow(NH * NH * (a2 - 1) + 1, 2));
      const Vis = 0.5 / (NL * Math.sqrt(NV * NV * (1 - a2) + a2) + NV * Math.sqrt(NL * NL * (1 - a2) + a2));
      const spec = D * Vis * NL * L.lux;
      const F = (f0: number) => f0 + (1 - f0) * Math.pow(1 - VH, 5);
      rgb = rgb.map((v, k) => v + base[k] * (1 - metal) * ((NL * L.lux) / Math.PI) + F(metal * base[k] + (1 - metal) * 0.04) * spec) as V3;
    }
    const tx = ghost.get(Math.min(63, Math.floor(sp.s * 64)), Math.min(63, Math.floor(sp.t * 64))) as number[];
    const ef: V3 = mat.emissiveFactor ?? [0, 0, 0];
    const em: V3 = [ef[0] * srgbToLin(tx[0]), ef[1] * srgbToLin(tx[1]), ef[2] * srgbToLin(tx[2])];
    out.push(classifyColour([sRGB(rgb[0] + em[0]), sRGB(rgb[1] + em[1]), sRGB(rgb[2] + em[2])]) as Colour);
  }
  return out;
}

/* ---------------------------------------------------------------- mutants */
/** Overwrite the NORMAL accessor of the plate with the object-space normal whose CORRECT transform is `wrong(M, expected, nLocal)`. */
function bake(wrongOf: (M: Mat4, n: V3, correct: V3) => V3) {
  return (j: GltfJson, p: Params): void => {
    const M = product(designOf(p).chain);
    const nLocal = transposeOf(M, wrongOf(M, localNormal(p), expectedNormal(p)));
    const prim = j.meshes.find((m: GltfJson) => m.name === "plate").primitives[0];
    const acc = j.accessors[prim.attributes.NORMAL];
    const view = j.bufferViews[acc.bufferView];
    const bytes = fromDataUri(j.buffers[0].uri).slice();
    bytes.set(f32(Array.from({ length: acc.count }, () => nLocal.map(r6)).flat()), (view.byteOffset ?? 0) + (acc.byteOffset ?? 0));
    j.buffers[0].uri = dataUri(bytes);
  };
}
const angle = (a: V3, b: V3): number => (Math.acos(Math.max(-1, Math.min(1, dot3(a, b)))) * 180) / Math.PI;
const nm = (id: string, description: string, wrongOf: (M: Mat4, n: V3, correct: V3) => V3, ids: string[]): Mutant => {
  const effective = (p: Params): boolean => {
    const M = product(designOf(p).chain);
    return angle(wrongOf(M, localNormal(p), expectedNormal(p)), expectedNormal(p)) > 20;
  };
  return {
    id, description, covers: ids,
    mutate: (p) => (effective(p) ? { ...p, viewer: id } : p),
    rewrite: (j, p) => effective(p) && bake(wrongOf)(j, p)
  };
};
const IDS = ["behaviour.normal-inverse-transpose", "node.scale"];
const MIRROR_IDS = ["behaviour.normal-negative-determinant", "node.scale"];
/** |scale| of the mirrored axes: the matrix without its reflection. */
const unMirror = (M: Mat4): Mat4 => {
  const m = [...M];
  const axes = [0, 1, 2].filter((k) => m[5 * k] < 0);
  for (const k of axes) for (let r = 0; r < 3; r++) m[4 * k + r] = -m[4 * k + r];
  return m;
};

const mutants: Mutant[] = [
  nm("normal-by-model-matrix", "Viewer transforms normals with the model matrix instead of its inverse transpose (wrong under non-uniform scale and shear)", (M, n) => model(M, n), IDS),
  nm("normal-not-transformed", "Viewer uses the object-space normal as the world normal (ignores the node transform)", (_M, n) => n, IDS),
  nm("normal-scale-ignored", "Viewer transforms normals by the node's rotation only (the scale / shear part is dropped)", (M, n) => model(unScale(M), n), IDS),
  nm("normal-negated-under-mirroring", "Viewer negates the normal of a negative-determinant node a second time (the winding flip is already the mirror)", (_M, _n, c) => scale3(c, -1), MIRROR_IDS),
  nm("normal-not-mirrored", "Viewer mirrors the winding of a negative-determinant node but leaves its normals un-mirrored", (M, n) => invTranspose(unMirror(M), n), MIRROR_IDS)
];
/** Rotation part of M (columns normalised, Gram-Schmidt not needed for a pure R or S*R with S diag: columns of S R / |.| are not orthonormal, so orthonormalise). */
function unScale(M: Mat4): Mat4 {
  const c = [0, 1, 2].map((k) => [M[4 * k], M[4 * k + 1], M[4 * k + 2]] as V3);
  const e0 = norm3(c[0]);
  const u1 = add3(c[1], scale3(e0, -dot3(c[1], e0)));
  const e1 = norm3(u1);
  const e2: V3 = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]];
  return [e0[0], e0[1], e0[2], 0, e1[0], e1[1], e1[2], 0, e2[0], e2[1], e2[2], 0, 0, 0, 0, 1];
}

function viewerColours(p: Params): Colour[] {
  const scene = new SceneBuilder({});
  const cell = new CellBuilder(scene, "sim", []);
  build(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node, ...(res.extraRoots ?? [])]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  const m = mutants.find((x) => x.id === p.viewer);
  if (m) m.rewrite!(json, p);
  return shadeNode(json);
}

export const litNodeNormal: FeatureModule = registerFeature({
  id: "lit.nodeNormal",
  group: "Lit_NodeNormal",
  summary:
    "Shading normals under node transforms (asset-lights staging): normals use the inverse transpose of the global matrix under non-uniform scale and shear, and a mirrored node reverses the winding without negating the normal twice. A metal plate shows a GGX highlight only at the expected world normal; any other normal leaves it black with a red X.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  covers: ["behaviour.normal-inverse-transpose", "behaviour.normal-negative-determinant", "behaviour.negative-determinant-winding", "node.scale", "node.rotation", "node.children", "mesh.primitive.attributes=NORMAL"],
  coverWhere: {
    "behaviour.normal-inverse-transpose": { case: ["nonuniform", "sheared", "mirror-nonuniform"] },
    "behaviour.normal-negative-determinant": { case: ["mirror", "mirror-nonuniform"] },
    "behaviour.negative-determinant-winding": { case: ["mirror", "mirror-nonuniform"] },
    "node.rotation": { case: ["sheared"] },
    "node.children": { case: ["sheared"] },
    "node.scale": { case: ["nonuniform", "mirror", "sheared", "mirror-nonuniform"] }
  },
  mutants,
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const colours = viewerColours(viewer);
    return markers.map(() => colours);
  }
});
