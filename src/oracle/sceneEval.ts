/**
 * CPU scene evaluator for the geometric oracles (browser-safe): decodes accessors (strides,
 * offsets, normalisation, sparse, absent base), node world matrices, morph default weights, static
 * skinning and primitive modes, then answers "what is visible at (x, y)" for an orthographic camera
 * looking down -Z (as the cells are framed). Operates on a parsed glTF JSON whose buffers carry data URIs.
 */
import type { RGBAImage } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { det3, identity, invert, mul, rotation, scaling, transformPoint, translation, type Mat4, type Vec3 } from "./mat4";
import { sampleNearest, type WrapName } from "./uvselect";
import type { Colour } from "./types";
import { animatedState, localWith, type AnimOptions } from "./animation";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface EvalOptions {
  /** Scene to evaluate (default: json.scene ?? 0). */
  scene?: number;
  /** Evaluate every scene at once (a viewer that merges all scenes). */
  allScenes?: boolean;
  /** Viewer ignores "negative determinant reverses the winding order". */
  ignoreDeterminant?: boolean;
  /** Local matrix composition order; spec is T * R * S. */
  trsOrder?: "TRS" | "SRT";
  /** Viewer applies the skinned mesh node's own transform (the spec says it must be ignored). */
  applyMeshNodeToSkinned?: boolean;
  /** Viewer expresses joints relative to the skeleton root node. */
  skeletonRelative?: boolean;
  /** Viewer supports only this many JOINTS_n / WEIGHTS_n sets (default: all; the spec lets a client support a single set). */
  skinSets?: number;
  /** Camera tests (cameraEval.ts): viewer keeps the camera node's scale in the view matrix (the spec derives it from rotation and translation only). */
  viewKeepsScale?: boolean;
  /** Animation time in seconds: node TRS / morph weights are those of every animation at this time (default: rest pose). */
  time?: number;
  /** Behaviour of a broken animation player (see AnimOptions). */
  anim?: AnimOptions;
}

export interface Tri {
  p: [Vec3, Vec3, Vec3];
  uv?: [number[], number[], number[]];
  color?: [number[], number[], number[]];
  mesh: string;
  node: string;
  material?: number;
  doubleSided: boolean;
  /** Front-facing under the viewer's winding rule. */
  front: boolean;
}
export interface DrawnPrim {
  mesh: string;
  mode: number;
  /** World-space positions of the primitive's drawn vertices (after indices, morph and skin). */
  positions: Vec3[];
}
export interface EvalResult {
  tris: Tri[];
  prims: DrawnPrim[];
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function b64decode(s: string): Uint8Array {
  const clean = s.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out;
}

export function loadBuffers(json: any): Uint8Array[] {
  return (json.buffers ?? []).map((b: any) => {
    const m = /^data:[^;,]*;base64,(.*)$/.exec(b.uri ?? "");
    if (!m) throw new Error("evaluator needs data-URI buffers (use the glTF-Embedded rendition)");
    return b64decode(m[1]);
  });
}

const COMP_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function readComp(buf: Uint8Array, off: number, ct: number, normalized: boolean): number {
  const size = COMP_SIZE[ct];
  if (off < 0 || off + size > buf.length) return 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  switch (ct) {
    case 5120: { const v = dv.getInt8(off); return normalized ? Math.max(v / 127, -1) : v; }
    case 5121: { const v = dv.getUint8(off); return normalized ? v / 255 : v; }
    case 5122: { const v = dv.getInt16(off, true); return normalized ? Math.max(v / 32767, -1) : v; }
    case 5123: { const v = dv.getUint16(off, true); return normalized ? v / 65535 : v; }
    case 5125: return dv.getUint32(off, true);
    default: return dv.getFloat32(off, true);
  }
}

/** Decode an accessor into one number[] per element (sparse substitution and zero base included). */
export function readAccessor(json: any, bufs: Uint8Array[], index: number): number[][] {
  const acc = json.accessors[index];
  const n = TYPE_N[acc.type];
  const size = COMP_SIZE[acc.componentType];
  const norm = !!acc.normalized;
  const out: number[][] = [];
  const view = acc.bufferView !== undefined ? json.bufferViews[acc.bufferView] : undefined;
  for (let i = 0; i < acc.count; i++) {
    const el: number[] = new Array(n).fill(0);
    if (view) {
      const stride = view.byteStride ?? n * size;
      const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0) + i * stride;
      const buf = bufs[view.buffer];
      for (let c = 0; c < n; c++) el[c] = readComp(buf, base + c * size, acc.componentType, norm);
    }
    out.push(el);
  }
  const sp = acc.sparse;
  if (sp) {
    const iv = json.bufferViews[sp.indices.bufferView];
    const vv = json.bufferViews[sp.values.bufferView];
    const isz = COMP_SIZE[sp.indices.componentType];
    for (let k = 0; k < sp.count; k++) {
      const at = readComp(bufs[iv.buffer], (iv.byteOffset ?? 0) + (sp.indices.byteOffset ?? 0) + k * isz, sp.indices.componentType, false);
      const el: number[] = new Array(n).fill(0);
      for (let c = 0; c < n; c++) el[c] = readComp(bufs[vv.buffer], (vv.byteOffset ?? 0) + (sp.values.byteOffset ?? 0) + (k * n + c) * size, acc.componentType, norm);
      if (at >= 0 && at < out.length) out[at] = el;
    }
  }
  return out;
}

function localMatrix(node: any, order: "TRS" | "SRT", anim?: { translation?: number[]; rotation?: number[]; scale?: number[] }): Mat4 {
  if (order === "TRS") return localWith(node, anim);
  if (node.matrix) return [...node.matrix];
  const t = translation(anim?.translation ?? node.translation ?? [0, 0, 0]);
  const r = rotation(anim?.rotation ?? node.rotation ?? [0, 0, 0, 1]);
  const s = scaling(anim?.scale ?? node.scale ?? [1, 1, 1]);
  return mul(s, mul(r, t));
}

function modeTriangles(mode: number, n: number): [number, number, number][] {
  const t: [number, number, number][] = [];
  if (mode === 4) for (let i = 0; i + 2 < n; i += 3) t.push([i, i + 1, i + 2]);
  else if (mode === 5) for (let i = 0; i + 2 < n; i++) t.push(i % 2 === 0 ? [i, i + 1, i + 2] : [i + 1, i, i + 2]);
  else if (mode === 6) for (let i = 1; i + 1 < n; i++) t.push([0, i, i + 1]);
  return t;
}

export function evaluate(json: any, opts: EvalOptions = {}): EvalResult {
  const bufs = loadBuffers(json);
  const readAcc = (i: number) => readAccessor(json, bufs, i);
  const animated = opts.time !== undefined && json.animations?.length ? animatedState(json, readAcc, opts.time, opts.anim) : undefined;
  const order = opts.trsOrder ?? "TRS";
  const nodes: any[] = json.nodes ?? [];
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => (n.children ?? []).forEach((c: number) => parent.set(c, i)));
  const worldCache = new Map<number, Mat4>();
  const world = (i: number): Mat4 => {
    const hit = worldCache.get(i);
    if (hit) return hit;
    const l = localMatrix(nodes[i], order, animated?.get(i));
    const p = parent.get(i);
    const w = p === undefined ? l : mul(world(p), l);
    worldCache.set(i, w);
    return w;
  };

  const lcaOf = (js: number[]): number => {
    const chain = (n: number) => {
      const c: number[] = [];
      for (let i: number | undefined = n; i !== undefined; i = parent.get(i)) c.unshift(i);
      return c;
    };
    const chains = js.map(chain);
    let best = chains[0][0];
    for (let d = 0; chains.every((c) => c[d] !== undefined && c[d] === chains[0][d]); d++) best = chains[0][d];
    return best;
  };

  const sceneIdx = opts.scene ?? json.scene ?? 0;
  const sceneList = opts.allScenes ? (json.scenes ?? []).map((_: any, i: number) => i) : [sceneIdx];
  const visited: number[] = [];
  const walk = (i: number) => {
    visited.push(i);
    (nodes[i].children ?? []).forEach(walk);
  };
  for (const s of sceneList) (json.scenes?.[s]?.nodes ?? []).forEach(walk);

  const result: EvalResult = { tris: [], prims: [] };
  for (const ni of visited) {
    const node = nodes[ni];
    if (node.mesh === undefined) continue;
    const mesh = json.meshes[node.mesh];
    const nodeWorld = world(ni);
    const winding = det3(nodeWorld);
    const weights: number[] = animated?.get(ni)?.weights ?? node.weights ?? mesh.weights ?? [];
    for (const prim of mesh.primitives) {
      const attrs = prim.attributes;
      if (attrs.POSITION === undefined) continue;
      let pos = readAccessor(json, bufs, attrs.POSITION).map((v) => [...v]);
      let uv = attrs.TEXCOORD_0 !== undefined ? readAccessor(json, bufs, attrs.TEXCOORD_0).map((v) => [...v]) : undefined;
      const color = attrs.COLOR_0 !== undefined ? readAccessor(json, bufs, attrs.COLOR_0).map((v) => [...v]) : undefined;
      (prim.targets ?? []).forEach((t: any, ti: number) => {
        const w = weights[ti] ?? 0;
        if (!w) return;
        if (t.POSITION !== undefined) readAccessor(json, bufs, t.POSITION).forEach((d, v) => d.forEach((x, c) => (pos[v][c] += w * x)));
        if (t.TEXCOORD_0 !== undefined && uv) readAccessor(json, bufs, t.TEXCOORD_0).forEach((d, v) => d.forEach((x, c) => (uv![v][c] += w * x)));
        // COLOR_0 deltas (VEC3 deltas do not touch alpha); the final vertex colour is clamped to [0, 1]
        if (t.COLOR_0 !== undefined && color) readAccessor(json, bufs, t.COLOR_0).forEach((d, v) => d.forEach((x, c) => (color![v][c] += w * x)));
      });
      if (color && (prim.targets ?? []).some((t: any) => t.COLOR_0 !== undefined)) for (const c of color) for (let k = 0; k < c.length; k++) c[k] = Math.min(1, Math.max(0, c[k]));
      let wpos: Vec3[];
      let primDet = winding;
      if (node.skin !== undefined && attrs.JOINTS_0 !== undefined && attrs.WEIGHTS_0 !== undefined) {
        const skin = json.skins[node.skin];
        const ibm = skin.inverseBindMatrices !== undefined ? readAccessor(json, bufs, skin.inverseBindMatrices) : undefined;
        const skel = opts.skeletonRelative && skin.skeleton !== undefined ? invert(world(skin.skeleton)) : identity();
        const jm: Mat4[] = skin.joints.map((j: number, k: number) => mul(skel, mul(world(j), ibm ? ibm[k] : identity())));
        const sets: { J: number[][]; W: number[][] }[] = [];
        for (let n = 0; n < (opts.skinSets ?? 8) && attrs[`JOINTS_${n}`] !== undefined && attrs[`WEIGHTS_${n}`] !== undefined; n++)
          sets.push({ J: readAccessor(json, bufs, attrs[`JOINTS_${n}`]), W: readAccessor(json, bufs, attrs[`WEIGHTS_${n}`]) });
        wpos = pos.map((v, i) => {
          const acc: Vec3 = [0, 0, 0];
          for (const { J, W } of sets)
            for (let k = 0; k < 4; k++) {
              const w = W[i][k];
              if (!w) continue;
              const q = transformPoint(jm[J[i][k]] ?? identity(), v);
              for (let c = 0; c < 3; c++) acc[c] += w * q[c];
            }
          return opts.applyMeshNodeToSkinned ? transformPoint(nodeWorld, acc) : acc;
        });
        // winding of a skinned primitive (spec l.2254-2257): determinant of the `skeleton` node's global transform, else of the
        // lowest common ancestor(-or-self) of the joints; the instantiating node's own transform plays no part
        primDet = opts.applyMeshNodeToSkinned ? winding : det3(world(skin.skeleton !== undefined ? skin.skeleton : lcaOf(skin.joints)));
      } else {
        wpos = pos.map((v) => transformPoint(nodeWorld, v));
      }
      const mode = prim.mode ?? 4;
      const idx = prim.indices !== undefined ? readAccessor(json, bufs, prim.indices).map((e) => e[0]) : wpos.map((_, i) => i);
      result.prims.push({ mesh: mesh.name ?? "", mode, positions: idx.map((i) => wpos[i] ?? ([0, 0, 0] as Vec3)) });
      const mat = prim.material !== undefined ? json.materials[prim.material] : undefined;
      const doubleSided = !!mat?.doubleSided;
      for (const t of modeTriangles(mode, idx.length)) {
        const ids = t.map((k) => idx[k]);
        if (ids.some((i) => i === undefined || i < 0 || i >= wpos.length)) continue;
        const p = ids.map((i) => wpos[i]) as [Vec3, Vec3, Vec3];
        if (p.some((v) => v.some((x) => !Number.isFinite(x)))) continue;
        const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
        const sign = !opts.ignoreDeterminant && primDet < 0 ? -1 : 1;
        result.tris.push({
          p,
          uv: uv ? (ids.map((i) => uv![i]) as Tri["uv"]) : undefined,
          color: color ? (ids.map((i) => color[i]) as Tri["color"]) : undefined,
          mesh: mesh.name ?? "",
          node: node.name ?? "",
          material: prim.material,
          doubleSided,
          front: area * sign > 0
        });
      }
    }
  }
  return result;
}

export interface Hit {
  tri: Tri;
  w: [number, number, number];
  z: number;
}

/** Front-most visible triangle at (x, y) for an orthographic camera at +Z looking down -Z. */
export function visibleAt(tris: Tri[], x: number, y: number): Hit | undefined {
  let best: Hit | undefined;
  for (const tri of tris) {
    if (!tri.front && !tri.doubleSided) continue;
    const [a, b, c] = tri.p;
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-12) continue;
    const w0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
    const w1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
    const w2 = 1 - w0 - w1;
    const e = -1e-9;
    if (w0 < e || w1 < e || w2 < e) continue;
    const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
    if (!best || z > best.z) best = { tri, w: [w0, w1, w2], z };
  }
  return best;
}

/** What kind of marker geometry a mesh is, by name convention: "check.*" (green), "x.*" (red), anything else. */
export const meshKind = (name: string): "check" | "x" | "other" => (name.startsWith("check") ? "check" : name.startsWith("x.") || name === "x" ? "x" : "other");

const GL_WRAP: Record<number, WrapName> = { 10497: "REPEAT", 33071: "CLAMP_TO_EDGE", 33648: "MIRRORED_REPEAT" };

/** Shaded RGBA (0..255) of a hit: baseColorFactor x baseColorTexture (nearest) x COLOR_0. */
export function shade(json: any, hit: Hit, images: (name: string) => RGBAImage | undefined): number[] {
  const { tri, w } = hit;
  const mat = tri.material !== undefined ? json.materials[tri.material] : undefined;
  const pbr = mat?.pbrMetallicRoughness ?? {};
  const f: number[] = pbr.baseColorFactor ?? [1, 1, 1, 1];
  const out = f.map((v) => v * 255);
  const mix = (arr: number[][] | undefined, n: number) => (arr ? Array.from({ length: n }, (_, c) => w[0] * arr[0][c] + w[1] * arr[1][c] + w[2] * arr[2][c]) : undefined);
  if (pbr.baseColorTexture && tri.uv) {
    const tex = json.textures[pbr.baseColorTexture.index];
    const img = images(json.images[tex.source].name);
    const smp = tex.sampler !== undefined ? json.samplers[tex.sampler] : {};
    const uv = mix(tri.uv, 2)!;
    if (img) {
      const px = sampleNearest(img, uv[0], uv[1], GL_WRAP[smp.wrapS ?? 10497], GL_WRAP[smp.wrapT ?? 10497]);
      for (let c = 0; c < 4; c++) out[c] = (out[c] * px[c]) / 255;
    }
  }
  const col = mix(tri.color, tri.color?.[0].length ?? 0);
  if (col) for (let c = 0; c < col.length; c++) out[c] = Math.min(255, out[c] * col[c]); // un-normalised integers saturate at the output
  return out;
}

/** Colour class a viewer shows at (x, y): "other" where only the backdrop is visible. */
export function colourAt(json: any, tris: Tri[], x: number, y: number, images: (name: string) => RGBAImage | undefined): Colour {
  const hit = visibleAt(tris, x, y);
  return hit ? classifyColour(shade(json, hit, images)) : "other";
}
