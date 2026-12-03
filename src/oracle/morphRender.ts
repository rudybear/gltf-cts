/**
 * CPU reference renderer for the morph-target modules (browser-safe, test oracle): reads a parsed glTF whose buffers and images are data
 * URIs (the embedded rendition) and answers "what colour does a spec-conforming viewer show at world (x, y)" for the harness's front
 * orthographic camera (looking down -Z). It exists so the unit tests can prove, for every generated cell, that the CORRECT reading is
 * green at every sample point and that each mutant (a JSON rewrite that models a broken viewer) is not.
 *
 * What it implements, with the spec lines (KhronosGroup/glTF specification/2.0/Specification.adoc):
 *   - effective morph weights: node.weights override mesh.weights, both default to zeros (l.1854, l.2204-2209);
 *   - A' = A + sum_m W_m * delta_m for POSITION, NORMAL, TANGENT, TEXCOORD_n and COLOR_n (l.1961-1966); a semantic missing from a target
 *     has zero deltas (l.1836); weights are used as they are (negative and above 1 are legal, nothing is clamped or snapped);
 *   - COLOR_n: an original VEC3 value has alpha 1 (l.1820, l.1971-1973), a VEC3 delta has alpha 0 (l.1976-1983), the result is
 *     clamped to [0, 1] AFTER all deltas are applied (l.1998);
 *   - normals: absent => implicit flat normals, recomputed from the MORPHED positions (l.1801, l.1990); present but no delta in a target
 *     => intact (l.1992); TANGENT without NORMAL is ignored together with its deltas (l.1801, l.1994); TANGENT deltas are VEC3 so the
 *     handedness w is never morphed (l.1978-1983); generated tangents (normalTexture without TANGENT, or ignored ones) come from the
 *     morphed positions and UVs (l.1994);
 *   - materials: baseColorFactor x baseColorTexture x COLOR_0, emissive, alphaMode OPAQUE / MASK / BLEND, normalTexture, texCoord 0 and 1;
 *   - shading: flat ambient (albedo exact, the harness's default staging) or the harness's "lit" staging (src/oracle/lit.ts: a fixed
 *     directional light plus a dim ambient): `albedo * (ambient * occlusion + sun * max(0, n.l)) + emissive`. The occlusion texture
 *     scales the AMBIENT term only (Specification.adoc: "indirect lighting"), which is how the lit cells get a truly dark (n.l = 0) state.
 * Compositing: fragments sorted back to front, BLEND fragments mixed over what is behind them in sRGB-encoded 8-bit space (all three
 * engines apply the transfer function in the shader and blend the encoded values), OPAQUE and MASK (alpha >= cutoff) overwrite.
 */
import { classifyColour } from "../raster/markers";
import { decodePng } from "../raster/png";
import type { RGBAImage } from "../raster/image";
import { localWith } from "./animation";
import { det3, mul, transformPoint, type Mat4 } from "./mat4";
import { linearToSrgb8, srgbToLinear } from "./material";
import { b64decode, loadBuffers, readAccessor } from "./sceneEval";
import { LIT, toLight } from "./lit";
import { sampleNearest, type WrapName } from "./uvselect";
import type { Colour } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type V3 = [number, number, number];
const add = (a: number[], b: number[]) => a.map((x, i) => x + (b[i] ?? 0));
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: number[], b: number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: number[]): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const GL_WRAP: Record<number, WrapName> = { 10497: "REPEAT", 33071: "CLAMP_TO_EDGE", 33648: "MIRRORED_REPEAT" };

export interface RenderOptions {
  /** Draw only the meshes whose node name matches (default: everything in the default scene). */
  filter?: (nodeName: string) => boolean;
  /** "flat" (default): albedo-exact ambient; "lit": the harness's lit staging. */
  staging?: "flat" | "lit";
}

/** One vertex of a morphed primitive, in the node's local space. */
interface Vert {
  p: number[];
  n?: number[];
  t?: number[];
  uv0?: number[];
  uv1?: number[];
  col?: number[];
}
interface Tri {
  v: [Vert, Vert, Vert];
  /** World positions of the three vertices. */
  p: [V3, V3, V3];
  /** World flat normal (always computed; used when the primitive has no NORMAL). */
  flat: V3;
  /** World generated tangent (from positions and UV0). */
  genT: V3;
  material: any;
}
interface Frag {
  z: number;
  rgb: V3;
  a: number;
  mode: string;
}
export interface Prepared {
  json: any;
  tris: Tri[];
  staging: "flat" | "lit";
  imageOf(i: number): RGBAImage | undefined;
}

/** The morphed vertex data of a primitive at the given weights (exported so tests can inspect the arithmetic itself). */
export function morphPrimitive(json: any, bufs: Uint8Array[], prim: any, weights: number[]): Vert[] {
  const a = prim.attributes;
  const read = (i: number | undefined) => (i === undefined ? undefined : readAccessor(json, bufs, i).map((r) => [...r]));
  const pos = read(a.POSITION)!;
  const nor = read(a.NORMAL);
  const tan = read(a.TANGENT);
  const uv0 = read(a.TEXCOORD_0);
  const uv1 = read(a.TEXCOORD_1);
  let col = read(a.COLOR_0);
  // an original VEC3 colour has alpha 1 (Specification.adoc l.1820, l.1971-1973)
  if (col && col[0].length === 3) col = col.map((c) => [...c, 1]);
  const targets: any[] = prim.targets ?? [];
  targets.forEach((t, m) => {
    const w = weights[m] ?? 0;
    const apply = (dst: number[][] | undefined, idx: number | undefined, comps: number) => {
      if (!dst || idx === undefined) return;
      readAccessor(json, bufs, idx).forEach((d, i) => {
        // components missing from the delta accessor are zeros (l.1976-1983)
        for (let c = 0; c < comps; c++) dst[i][c] += w * (d[c] ?? 0);
      });
    };
    apply(pos, t.POSITION, 3);
    apply(nor, t.NORMAL, 3);
    apply(tan, t.TANGENT, 3); // VEC3: the handedness (w) is never morphed
    apply(uv0, t.TEXCOORD_0, 2);
    apply(uv1, t.TEXCOORD_1, 2);
    apply(col, t.COLOR_0, 4);
  });
  // clamp after every delta is applied (l.1998)
  if (col) for (const c of col) for (let k = 0; k < c.length; k++) c[k] = clamp01(c[k]);
  return pos.map((p, i) => ({ p, n: nor?.[i], t: tan?.[i], uv0: uv0?.[i], uv1: uv1?.[i], col: col?.[i] }));
}

export function prepare(json: any, opts: RenderOptions = {}): Prepared {
  const bufs = loadBuffers(json);
  const nodes: any[] = json.nodes ?? [];
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => (n.children ?? []).forEach((c: number) => parent.set(c, i)));
  const cache = new Map<number, Mat4>();
  const world = (i: number): Mat4 => {
    const hit = cache.get(i);
    if (hit) return hit;
    const l = localWith(nodes[i]);
    const p = parent.get(i);
    const w = p === undefined ? l : mul(world(p), l);
    cache.set(i, w);
    return w;
  };
  const visited: number[] = [];
  const walk = (i: number) => {
    visited.push(i);
    (nodes[i].children ?? []).forEach(walk);
  };
  (json.scenes?.[json.scene ?? 0]?.nodes ?? []).forEach(walk);

  const images = new Map<number, RGBAImage | undefined>();
  const imageOf = (i: number): RGBAImage | undefined => {
    if (!images.has(i)) {
      const m = /^data:[^;,]*;base64,(.*)$/.exec(json.images?.[i]?.uri ?? "");
      images.set(i, m ? decodePng(b64decode(m[1])) : undefined);
    }
    return images.get(i);
  };

  const tris: Tri[] = [];
  for (const ni of visited) {
    const node = nodes[ni];
    const W = world(ni);
    if (node.mesh === undefined) continue;
    if (opts.filter && !opts.filter(String(node.name ?? ""))) continue;
    const mesh = json.meshes[node.mesh];
    const weights: number[] = node.weights ?? mesh.weights ?? [];
    const flip = det3(W) < 0 ? -1 : 1;
    for (const prim of mesh.primitives) {
      if (prim.attributes.POSITION === undefined || (prim.mode ?? 4) !== 4) continue;
      const verts = morphPrimitive(json, bufs, prim, weights);
      const idx = prim.indices !== undefined ? readAccessor(json, bufs, prim.indices).map((e) => e[0]) : verts.map((_, i) => i);
      const mat = prim.material !== undefined ? json.materials[prim.material] : {};
      for (let t = 0; t + 2 < idx.length; t += 3) {
        const v = [verts[idx[t]], verts[idx[t + 1]], verts[idx[t + 2]]] as [Vert, Vert, Vert];
        const p = v.map((x) => transformPoint(W, x.p)) as [V3, V3, V3];
        const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
        if (area * flip <= 0 && !mat.doubleSided) continue; // back face
        const e1 = sub(p[1], p[0]);
        const e2 = sub(p[2], p[0]);
        const flat = norm(cross(e1, e2));
        // generated tangent: dP/du of the triangle (MikkTSpace on a flat triangle reduces to this)
        let genT: V3 = [1, 0, 0];
        if (v[0].uv0 && v[1].uv0 && v[2].uv0) {
          const du1 = v[1].uv0[0] - v[0].uv0[0], dv1 = v[1].uv0[1] - v[0].uv0[1];
          const du2 = v[2].uv0[0] - v[0].uv0[0], dv2 = v[2].uv0[1] - v[0].uv0[1];
          const det = du1 * dv2 - du2 * dv1;
          if (Math.abs(det) > 1e-12) genT = norm([(e1[0] * dv2 - e2[0] * dv1) / det, (e1[1] * dv2 - e2[1] * dv1) / det, (e1[2] * dv2 - e2[2] * dv1) / det]);
        }
        tris.push({ v, p, flat, genT, material: mat });
      }
    }
  }
  // normals / tangents stay in node space: the cells here never rotate the plates
  return { json, tris, staging: opts.staging ?? "flat", imageOf };
}

const texel = (json: any, imageOf: Prepared["imageOf"], info: any, uvs: (number[] | undefined)[]): number[] | undefined => {
  if (!info) return undefined;
  const tex = json.textures[info.index];
  const img = imageOf(tex.source);
  const uv = uvs[info.texCoord ?? 0];
  if (!img || !uv) return undefined;
  const smp = tex.sampler !== undefined ? json.samplers[tex.sampler] : {};
  return sampleNearest(img, uv[0], uv[1], GL_WRAP[smp.wrapS ?? 10497], GL_WRAP[smp.wrapT ?? 10497]);
};

function bary(tri: Tri, x: number, y: number): number[] | undefined {
  const [a, b, c] = tri.p;
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-12) return undefined;
  const w0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
  const w1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  const w2 = 1 - w0 - w1;
  const e = -1e-9;
  return w0 < e || w1 < e || w2 < e ? undefined : [w0, w1, w2];
}
const mix = (w: number[], vs: (number[] | undefined)[], n: number): number[] | undefined =>
  vs[0] && vs[1] && vs[2] ? Array.from({ length: n }, (_, c) => w[0] * vs[0]![c] + w[1] * vs[1]![c] + w[2] * vs[2]![c]) : undefined;

/** Shade one triangle at barycentric weights `w`: returns the fragment colour (sRGB 8-bit) and alpha. */
function shadeFrag(pr: Prepared, tri: Tri, w: number[]): Frag {
  const { json, imageOf } = pr;
  const mat = tri.material;
  const pbr = mat.pbrMetallicRoughness ?? {};
  const uvs = [mix(w, tri.v.map((v) => v.uv0), 2), mix(w, tri.v.map((v) => v.uv1), 2)];
  const base = [...(pbr.baseColorFactor ?? [1, 1, 1, 1])];
  const bt = texel(json, imageOf, pbr.baseColorTexture, uvs);
  if (bt) for (let c = 0; c < 4; c++) base[c] *= c < 3 ? srgbToLinear(bt[c]) : bt[3] / 255;
  const col = mix(w, tri.v.map((v) => v.col), 4);
  if (col) for (let c = 0; c < 4; c++) base[c] *= col[c];
  const em = [...(mat.emissiveFactor ?? [0, 0, 0])];
  const et = texel(json, imageOf, mat.emissiveTexture, uvs);
  if (et) for (let c = 0; c < 3; c++) em[c] *= srgbToLinear(et[c]);

  let irr: number[] = [1, 1, 1]; // flat ambient: albedo exact
  if (pr.staging === "lit") {
    // shading normal
    const hasN = tri.v[0].n !== undefined;
    let n: V3 = hasN ? norm(mix(w, tri.v.map((v) => v.n), 3)!) : tri.flat;
    const nt = texel(json, imageOf, mat.normalTexture, uvs);
    if (nt) {
      const ts = [nt[0] / 255 * 2 - 1, nt[1] / 255 * 2 - 1, nt[2] / 255 * 2 - 1].map((x, i) => (i < 2 ? x * (mat.normalTexture.scale ?? 1) : x));
      const useProvided = hasN && tri.v[0].t !== undefined;
      const T: V3 = useProvided ? norm(mix(w, tri.v.map((v) => v.t), 3)!) : tri.genT;
      const wsign = useProvided ? tri.v[0].t![3] ?? 1 : 1;
      const B = cross(n, T).map((x) => x * wsign) as V3;
      n = norm([0, 1, 2].map((k) => ts[0] * T[k] + ts[1] * B[k] + ts[2] * n[k]));
    }
    const ot = texel(json, imageOf, mat.occlusionTexture, uvs);
    const occ = ot ? 1 + (mat.occlusionTexture.strength ?? 1) * (ot[0] / 255 - 1) : 1;
    const e = LIT.ambient * occ + LIT.sun * Math.max(0, dot(n, toLight()));
    irr = [e, e, e];
  }
  const lin = [0, 1, 2].map((c) => base[c] * irr[c] + em[c]);
  const mode = mat.alphaMode ?? "OPAQUE";
  return {
    z: w[0] * tri.p[0][2] + w[1] * tri.p[1][2] + w[2] * tri.p[2][2],
    rgb: lin.map((x) => linearToSrgb8(x)) as V3,
    a: mode === "OPAQUE" ? 1 : clamp01(base[3]),
    mode: mat.alphaMode === "MASK" ? (base[3] >= (mat.alphaCutoff ?? 0.5) ? "OPAQUE" : "DISCARD") : mode
  };
}

/** sRGB 8-bit colour a spec-conforming viewer shows at world (x, y), or undefined where nothing is drawn. */
export function pixelAt(pr: Prepared, x: number, y: number): V3 | undefined {
  const frags: Frag[] = [];
  for (const tri of pr.tris) {
    const w = bary(tri, x, y);
    if (w) frags.push(shadeFrag(pr, tri, w));
  }
  frags.sort((a, b) => a.z - b.z);
  let out: V3 | undefined;
  for (const f of frags) {
    if (f.mode === "DISCARD") continue;
    if (f.mode === "BLEND" && out) out = out.map((c, i) => f.a * f.rgb[i] + (1 - f.a) * c) as V3;
    else out = f.mode === "BLEND" ? (f.rgb.map((c) => f.a * c) as V3) : f.rgb;
  }
  return out;
}

export const colourOf = (pr: Prepared, x: number, y: number): Colour => {
  const p = pixelAt(pr, x, y);
  return p ? (classifyColour(p) as Colour) : "other";
};
