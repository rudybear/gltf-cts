/**
 * KHR_animation_pointer on KHR_texture_transform (khr.animationPointer.texture): the offset / scale / rotation of the
 * baseColorTexture transform are animated with pointer channels
 *   /materials/M/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/{offset,scale,rotation}
 * (ObjectModel.adoc "KHR_texture_transform" table l.271-290; types float2 / float2 / float; pointer README l.41-43: the pointer
 * is valid because the extension object exists and the properties have defaults, we also write them explicitly; l.70-86 output types
 * VEC2 / VEC2 / SCALAR; l.88-96 normalized integer outputs decode before interpolation; l.64-68 no property twice).
 *
 * A texture transform moves content, not geometry, so the lockstep oracle (src/features/anim/common.ts) needs a visible object whose
 * position IS the animated value. The check "plate" is a static 0.96 x 0.96 quad textured with a 256 x 256 RGBA image that is
 * transparent except for one opaque green block (105 x 62 texels, centred: 0.39375 x 0.2325 world units); alphaMode MASK discards the
 * rest. With uv' = T(offset) * R(rotation) * S(scale) * uv (rotation [c s; -s c], the convention of the Sample Renderer, three.js and
 * Babylon.js, see ./textureTransform.ts) the block shows at uv = S^-1 R^-1 (uv' - offset), i.e. it MOVES, grows or shrinks and turns as
 * the animated value changes. The red X plate is the lockstep reference: plain node translation (+ scale / rotation) channels of an
 * X plate resampled from the same values with the CPU model (`blockPose`), trivially correct and extension-free. The X lies
 * inside the block by >= MARGIN-ish on every side, so a correct viewer keeps the green block over the X at every instant (check
 * markers follow the block through the manifest times). A viewer without the extension ignores the node-less channels: the transform
 * stays at its rest value, the block sits away from the X (rest values are displaced from the t = 0 pose) and the X shows red.
 * Axes: path (offset, scale, rotation) x interpolation (STEP, LINEAR, CUBICSPLINE) x output (float32; snorm8 / snorm16 for offset and
 * rotation: the values fit [-1, 1]).
 */
import { RGBAImage } from "../../raster/image";
import { pointerChannels, sampleChannel, type NodeAnim } from "../../oracle/animation";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import {
  addInput, encodeOut, finishPair, getAnimation, segmentTimes, tangentsOf, CHECK_ANIM_Z, type OutType, type Snapshot, type Track
} from "../anim/common";
import { addPointerChannel } from "../anim/common";
import { Bin, CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, LINEAR_AS_STEP, NOT_NORMALIZED, SNORM_AS_UNSIGNED, STEP_AS_LINEAR } from "../anim/mutants";
import { mutant } from "../geom/common";
import { NEAREST_CLAMP } from "./uvCommon";
import { POINTER_EXT } from "./animationPointerNode";

export const TT_EXT = "KHR_texture_transform";
export const KEY_TIMES = [0, 1, 3];
const DURATION = 3;
export const PLATE = 0.96;
const TEX = 256;
/** The green block in texels: [x0, x0 + BW) x [y0, y0 + BH), centred on the texture. */
export const BLOCK = { w: 105, h: 62 };
const BX0 = Math.floor((TEX - BLOCK.w) / 2), BY0 = Math.floor((TEX - BLOCK.h) / 2);
/** Block in uv: [u0, u1] x [v0, v1]. */
export const BLOCK_UV = { u: [BX0 / TEX, (BX0 + BLOCK.w) / TEX] as [number, number], v: [BY0 / TEX, (BY0 + BLOCK.h) / TEX] as [number, number] };
export const BLOCK_WORLD: [number, number] = [(BLOCK.w / TEX) * PLATE, (BLOCK.h / TEX) * PLATE];
export const MAT_NAME = "tt.anim";

export const PROPS = { offset: { dims: 2, rest: [0, 0] }, scale: { dims: 2, rest: [1, 1] }, rotation: { dims: 1, rest: [0] } } as const;
type Prop = keyof typeof PROPS;
const VALUES: Record<Prop, number[][]> = {
  offset: [[-0.2, -0.25], [0.18, 0.2], [0, 0.08]],
  scale: [[1.4, 1.5], [0.85, 0.9], [1.15, 0.8]],
  rotation: [[0.33], [-0.3], [0.15]]
};
export interface TT { offset: number[]; scale: number[]; rotation: number[] }

/** Pointer of a texture transform property of the animated material. */
export const ttPointer = (mat: number, prop: string, slot = "pbrMetallicRoughness/baseColorTexture"): string => `/materials/${mat}/${slot}/extensions/${TT_EXT}/${prop}`;

/** Block image: transparent, one opaque green block. */
function blockImage(): RGBAImage {
  const img = new RGBAImage(TEX, TEX, [0, 0, 0, 0]);
  img.fillRect(BX0, BY0, BLOCK.w, BLOCK.h, [0, 200, 0, 255]);
  return img;
}

/** Local (plate-space, y up) position of the point of the plate that samples texture coordinate uv' under the transform. */
export function plateOf(tt: TT, [u, v]: number[]): number[] {
  const c = Math.cos(tt.rotation[0]), s = Math.sin(tt.rotation[0]);
  const x = u - tt.offset[0], y = v - tt.offset[1];
  // uv' = R (S uv) + offset with R = [c s; -s c]  =>  S uv = R^-1 (uv' - offset) = [c -s; s c] (uv' - offset)
  const su = c * x - s * y, sv = s * x + c * y;
  const uu = su / tt.scale[0], vv = sv / tt.scale[1];
  return [(uu - 0.5) * PLATE, (0.5 - vv) * PLATE];
}
/** Corners of the visible green block in plate space: BL, BR, TR, TL of the texture block (texture v is downwards). */
export function blockCorners(tt: TT): number[][] {
  const [u0, u1] = BLOCK_UV.u, [v0, v1] = BLOCK_UV.v;
  return [[u0, v1], [u1, v1], [u1, v0], [u0, v0]].map((p) => plateOf(tt, p));
}
/** Pose (translation, z rotation, x / y scale relative to the untransformed block) of the visible block. */
export function blockPose(tt: TT): NodeAnim & { translation: number[]; rotation: number[]; scale: number[] } {
  const [bl, br, , tl] = blockCorners(tt);
  const ex = [br[0] - bl[0], br[1] - bl[1]], ey = [tl[0] - bl[0], tl[1] - bl[1]];
  const c = blockCorners(tt);
  const center = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
  const a = Math.atan2(ex[1], ex[0]);
  return {
    translation: [center[0], center[1], 0],
    rotation: [0, 0, Math.sin(a / 2), Math.cos(a / 2)],
    scale: [Math.hypot(...ex) / BLOCK_WORLD[0], Math.hypot(...ey) / BLOCK_WORLD[1], 1]
  };
}
export const restTT = (): TT => ({ offset: [0, 0], scale: [1, 1], rotation: [0] });

/** Transform values at time t: static JSON values, overwritten by the pointer channels that address this material's baseColorTexture transform. */
export function ttAt(json: any, read: (i: number) => number[][], t: number): TT { // eslint-disable-line @typescript-eslint/no-explicit-any
  const mi = json.materials.findIndex((m: any) => m.name === MAT_NAME); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ext = json.materials[mi].pbrMetallicRoughness.baseColorTexture.extensions?.[TT_EXT] ?? {};
  const tt: TT = { offset: ext.offset ?? [0, 0], scale: ext.scale ?? [1, 1], rotation: [ext.rotation ?? 0] };
  (json.animations ?? []).forEach((_: unknown, ai: number) => {
    for (const { pointer, data } of pointerChannels(json, read, ai)) {
      for (const prop of Object.keys(PROPS) as Prop[]) {
        if (pointer !== ttPointer(mi, prop)) continue;
        const v = sampleChannel(data, t);
        if (v) tt[prop] = v;
      }
    }
  });
  return tt;
}

const path = (p: Params) => p.path as Prop;

function track(p: Params): Track & { prop: Prop; out: OutType } {
  const prop = path(p);
  const values = VALUES[prop];
  const interp = p.interpolation as Track["interp"];
  const tan = interp === "CUBICSPLINE" ? tangentsOf(KEY_TIMES, values, 1.2) : {};
  return { prop, path: "translation", interp, times: KEY_TIMES, values, out: p.output as OutType, ...tan };
}

export const animationPointerTexture: FeatureModule = registerFeature({
  id: "khr.animationPointer.texture",
  group: "KHR_animation_pointer_texture_transform",
  summary:
    "KHR_animation_pointer on KHR_texture_transform: offset / scale / rotation of baseColorTexture animated by pointer channels (STEP, LINEAR, CUBICSPLINE, normalized outputs). A green block of an alpha-masked texture moves / grows / turns with the value; the X plate follows the same motion through plain node channels (lockstep).",
  axes: [
    { name: "path", values: ["offset", "scale", "rotation"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "snorm8", "snorm16"] }
  ],
  valid: (p) => (p.path === "scale" && p.output !== "float32" ? "scale values exceed the normalized range" : true),
  oracle: "occlude",
  sheet: false,
  extensionsUsed: [POINTER_EXT, TT_EXT],
  covers: [
    `${POINTER_EXT}/behaviour.texture-transform-offset`, `${POINTER_EXT}/behaviour.texture-transform-scale`, `${POINTER_EXT}/behaviour.texture-transform-rotation`,
    `${POINTER_EXT}/behaviour.interpolation-step`, `${POINTER_EXT}/behaviour.interpolation-linear`, `${POINTER_EXT}/behaviour.interpolation-cubicspline`,
    `${POINTER_EXT}/behaviour.normalized-output`, `${POINTER_EXT}/behaviour.fallback-ignored`
  ],
  coverWhere: {
    [`${POINTER_EXT}/behaviour.texture-transform-offset`]: { path: ["offset"] },
    [`${POINTER_EXT}/behaviour.texture-transform-scale`]: { path: ["scale"] },
    [`${POINTER_EXT}/behaviour.texture-transform-rotation`]: { path: ["rotation"] },
    [`${POINTER_EXT}/behaviour.interpolation-step`]: { interpolation: ["STEP"] },
    [`${POINTER_EXT}/behaviour.interpolation-linear`]: { interpolation: ["LINEAR"] },
    [`${POINTER_EXT}/behaviour.interpolation-cubicspline`]: { interpolation: ["CUBICSPLINE"] },
    [`${POINTER_EXT}/behaviour.normalized-output`]: { output: ["snorm8", "snorm16"] }
  },
  times: () => segmentTimes(KEY_TIMES, DURATION),
  build(p, cell) {
    const scene = cell.scene;
    const doc = scene.doc;
    const tr = track(p);
    const prop = tr.prop;
    // material: alpha-masked block texture, the animated property written explicitly at its (displaced) rest value
    const img = scene.image("tt_block", blockImage());
    const tex = scene.texture(img, scene.sampler(NEAREST_CLAMP));
    const ext: Record<string, unknown> = { [prop]: prop === "rotation" ? PROPS[prop].rest[0] : [...PROPS[prop].rest] };
    const mat = doc.push("materials", {
      name: MAT_NAME,
      pbrMetallicRoughness: { baseColorTexture: { index: tex, extensions: { [TT_EXT]: ext } }, metallicFactor: 0, roughnessFactor: 1 },
      alphaMode: "MASK", alphaCutoff: 0.5
    });
    const mesh = scene.quadMesh("check.plate", PLATE, PLATE, mat, { u: [0, 1], v: [0, 1] });
    const holder = doc.push("nodes", { name: "check.holder", translation: [0, 0, CHECK_ANIM_Z], children: [] as number[] });
    const leaf = doc.push("nodes", { name: "check.anim", mesh });
    doc.json.nodes[holder].children = [leaf];
    cell.addChild(holder);
    // pointer channel: the test channel
    const anim = getAnimation(doc, 0);
    const dims = PROPS[prop].dims;
    const cubic = tr.interp === "CUBICSPLINE";
    const flat: number[] = [];
    KEY_TIMES.forEach((_, k) => {
      const z = tr.values[k].map(() => 0);
      if (cubic) flat.push(...(k === 0 ? z : tr.tanIn![k]), ...tr.values[k], ...(k === KEY_TIMES.length - 1 ? z : tr.tanOut![k]));
      else flat.push(...tr.values[k]);
    });
    const enc = encodeOut(tr.out, flat);
    const output = doc.addAccessor({
      bufferView: doc.addView(enc.bytes), componentType: enc.componentType, ...(enc.normalized ? { normalized: true } : {}),
      count: flat.length / dims, type: dims === 1 ? "SCALAR" : "VEC2"
    });
    anim.samplers.push({ input: addInput(doc, KEY_TIMES), output, interpolation: tr.interp });
    addPointerChannel(anim, anim.samplers.length - 1, ttPointer(mat, prop));
    // reference X side: pose of the visible block as translation (+ scale | rotation) node channels
    const refPaths: Record<Prop, ("translation" | "rotation" | "scale")[]> = { offset: ["translation"], scale: ["translation", "scale"], rotation: ["translation", "rotation"] };
    finishPair(cell, {
      tested: [{ node: leaf, tracks: [tr] }], duration: DURATION, displace: false, times: this.times!(p), xPaths: [refPaths[prop]],
      refAt: (_at, _nodes, t, snap: Snapshot) => {
        const pose = blockPose(ttAt(snap.json, snap.read, t));
        return [Object.fromEntries(refPaths[prop].map((k) => [k, pose[k]]))];
      }
    });
  },
  mutants: mutants()
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const isPtr = (c: any) => c.target?.path === "pointer";
const ptrOf = (c: any): string => c.target.extensions.KHR_animation_pointer.pointer;
const setPtr = (c: any, s: string) => (c.target.extensions.KHR_animation_pointer.pointer = s);

/** Rewrite the output values of the pointer channels in place (plain float or normalized outputs; the accessor encoding is kept). */
function mapOutput(j: any, prop: Prop, f: (v: number[]) => number[]): void {
  const bin = new Bin(j);
  const bufs = loadBuffers(j);
  for (const a of j.animations ?? [])
    for (const c of a.channels.filter((x: any) => isPtr(x) && ptrOf(x).endsWith(`/${prop}`))) {
      const s = a.samplers[c.sampler];
      bin.write(s.output, readAccessor(j, bufs, s.output).flatMap((r) => f(r)));
    }
  bin.commit();
}

function mutants(): Mutant[] {
  const isNorm = (p: Params) => p.output !== "float32";
  return [
    mutant({
      id: "pointer-channels-ignored",
      description: "Viewer without KHR_animation_pointer: the node-less pointer channels are dropped, the transform keeps its rest value",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !isPtr(c))))
    }),
    mutant({
      id: "pointer-wrong-slot",
      description: "Viewer applies the transform animation to the emissiveTexture slot instead of baseColorTexture (slot path segment not resolved)",
      effective: () => true,
      rewrite: (j) => {
        // the emissive slot must exist for the pointer to resolve (emissiveFactor stays 0: it shows nothing): same texture, its own transform
        const m = j.materials.find((x: any) => x.name === MAT_NAME);
        const base = m.pbrMetallicRoughness.baseColorTexture;
        m.emissiveTexture = { index: base.index, extensions: { [TT_EXT]: structuredClone(base.extensions[TT_EXT]) } };
        (j.animations ?? []).forEach((a: any) => a.channels.filter(isPtr).forEach((c: any) => setPtr(c, ptrOf(c).replace("pbrMetallicRoughness/baseColorTexture", "emissiveTexture"))));
      }
    }),
    mutant({
      id: "pointer-offset-scale-swapped",
      description: "Viewer swaps the offset and scale properties of the transform (both float2)",
      effective: (p) => p.path === "offset" || p.path === "scale",
      rewrite: (j) =>
        (j.animations ?? []).forEach((a: any) => a.channels.filter(isPtr).forEach((c: any) => setPtr(c, ptrOf(c).endsWith("/offset") ? ptrOf(c).replace(/offset$/, "scale") : ptrOf(c).replace(/scale$/, "offset"))))
    }),
    mutant({
      id: "offset-v-flipped",
      description: "Viewer applies the offset in a bottom-left-origin V space (the V component of the offset is negated)",
      effective: (p) => p.path === "offset",
      rewrite: (j) => mapOutput(j, "offset", (v) => [v[0], -v[1]])
    }),
    mutant({
      id: "rotation-clockwise",
      description: "Viewer rotates the other way (the README GLSL read literally, [c -s; s c]): the rotation value is negated",
      effective: (p) => p.path === "rotation",
      rewrite: (j) => mapOutput(j, "rotation", (v) => v.map((x) => -x))
    }),
    mutant({
      id: "rotation-degrees",
      description: "Viewer reads the animated rotation as degrees instead of radians",
      effective: (p) => p.path === "rotation",
      rewrite: (j) => mapOutput(j, "rotation", (v) => v.map((x) => (x * Math.PI) / 180))
    }),
    mutant({
      id: "scale-reciprocal",
      description: "Viewer applies 1 / scale (scales the texture image instead of the coordinates)",
      effective: (p) => p.path === "scale",
      rewrite: (j) => mapOutput(j, "scale", (v) => v.map((x) => 1 / x))
    }),
    STEP_AS_LINEAR((p) => p.interpolation === "STEP"),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR"),
    CUBIC_AS_LINEAR((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_ZERO_TANGENTS((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_UNSCALED((p) => p.interpolation === "CUBICSPLINE"),
    SNORM_AS_UNSIGNED((p) => isNorm(p)),
    NOT_NORMALIZED((p) => isNorm(p))
  ];
}
