/**
 * KHR_lights_punctual (khr.lightsPunctual). Spec: gltf/extensions/2.0/Khronos/KHR_lights_punctual/README.md
 *   l.28-36   the extension defines directional / point / spot lights; "a conforming implementation ... has to render the asset using those lights"
 *   l.44-75   top-level `lights` array, node.extensions.KHR_lights_punctual.light = index
 *   l.77-78   the light inherits the node's transform; position = node world location; direction = (0,0,-1) rotated by the node; "affected by the node's
 *             world scale, but all properties of the light (such as range and intensity) are unaffected"
 *   l.86-96   shared properties: color (linear, default [1,1,1]), intensity (default 1; candela for point/spot, lux for directional), type, range (> 0)
 *   l.98-106  range: beyond it the light "must be considered zero"; within it inverse-square attenuation, recommended window
 *             max(min(1 - (d / range)^4, 1), 0) / d^2; absent range = infinite
 *   l.108-120 directional ignores position and scale; point ignores rotation and scale; spot: cone along local -Z, inherited scale does not change the cone
 *   l.122-127 spot.innerConeAngle (default 0), spot.outerConeAngle (default PI/4)
 *   l.150-169 smooth angular attenuation between inner and outer; the reference code interpolates cos(angle) and squares it
 *
 * Design. Lights need LIGHTING, and the test cells are normally lit by the harness's flat ambient. These cells use the staging `lighting: "asset"`: the
 * harness adds NO light (no sun, ambient intensity 0 in all three engines, no image-based light), so the only light is what the asset declares. Each cell
 * is a set of small PROBE plates (0.12 x 0.12, matte: roughness 1, metallic 0) at chosen places, some floating in front of the back plate so that distances
 * vary. For every probe the CPU evaluator below computes the irradiance the spec's lights give it (Lambert: albedo * colour * E * cos / PI, E in lux).
 * The probe's material is chosen from that value so the CORRECT render is green and the LIGHTLESS fallback is red wherever light is required:
 *   lit probe   (correct value >= 0.5; it reads green from ~0.40)  base colour (0,1,0.1) [white for the colour cell], emissive = a dark red X ghost texture (linear 0.15).
 *                 lit: green background and (108, green, ..) strokes = green class; not lit (viewer ignores the extension, the light, the range, the cone ...):
 *                 black with a dark red X, and the sample points on the strokes read RED. SELF-VERIFYING.
 *   dark probe  (correct value <= 0.3; it stays green up to ~0.5)  base white 0.9, emissive green (0, 0.55, 0.2): unlit it is green, lit (value >= ~0.4) it washes out to white/other.
 *                 Used for "must NOT be lit" regions (outside the cone / beyond the range / facing away); a wrongly lit probe is "other", never red, so these
 *                 are WEAK in the sense that the failure is not red but not-green (the marker is judged by green-fraction), and a viewer that ignores all
 *                 lights still passes them: the lit probes of the same cell are what turns it red.
 * Cases (axis `case`): dir-default (default direction -Z, default colour, unrotated), dir-tilt (rotation about Y: probes tilted toward / away / flat prove
 * the direction and its sign, the intensity unit: lux/PI), dir-colour (light colour on white albedo), dir-scale (node scale does not change a directional light),
 * point-falloff (inverse square: probes at distances 0.2 .. 1.2 in front of the light), point-range (range cutoff, inside lit / beyond dark), point-default (no
 * range = infinite, light 6 m away), point-scale-down / point-scale-up (node scale must not scale range), spot-default (defaults 0 and PI/4), spot-cone (inner
 * 0.3, outer 0.6: inside, high and low penumbra, outside), spot-aim (rotated spot: axis hit lit, mirrored point dark), node-parent (light under a transformed
 * parent), multiple (two lights, light index per node), hidden-node (KHR_node_visibility false on a light node switches that light off; spec l.26 of
 * KHR_node_visibility). The penumbra probes sit at f = 0.92 (>= 0.64 in every curve) and f = 0.15 (<= 0.06 in every curve) so engines that use smoothstep or
 * a Babylon-style exponent instead of the reference saturate(x)^2 (the spec only asks for "smooth") still pass; the exact curve is NOT tested.
 * Mutants are JSON rewrites of what a wrong viewer computes (see the list in `MUTANTS`); the CPU evaluator proves correct = all green and each mutant not green.
 */
import type { CellBuilder } from "../../cell/cell";
import { CellBuilder as Cell } from "../../cell/cell";
import { SceneBuilder } from "../../cell/scene";
import { addMaterialQuad } from "../../cell/materialQuad";
import { linearToSrgb8 } from "../../oracle/material";
import { mul as mMul, rotation as mRot, scaling as mScale, translation as mTrans, type Mat4 } from "../../oracle/mat4";
import type { Box, Colour, MarkerMeta, SamplePoint } from "../../oracle/types";
import { classifyColour } from "../../raster/markers";
import { FULL_UV, NEAREST_CLAMP } from "../materialCommon";
import { ghostBase } from "../materialEmissive";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_lights_punctual";
const VIS = "KHR_node_visibility";
type V3 = [number, number, number];
type Q = [number, number, number, number];

/* ---------------------------------------------------------------- small math */
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const rv = (v: number[]) => v.map(r6);
const qMul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
const qRot = (q: Q, v: V3): V3 => {
  const [x, y, z, w] = q;
  const t: V3 = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
};
const axisAngle = (axis: "x" | "y" | "z", a: number): Q => {
  const s = Math.sin(a / 2), c = Math.cos(a / 2);
  return axis === "x" ? [s, 0, 0, c] : axis === "y" ? [0, s, 0, c] : [0, 0, s, c];
};
const deg = (d: number) => (d * Math.PI) / 180;
const IDENT: Q = [0, 0, 0, 1];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** A node's local TRS (uniform scale only: that is all the cells use). */
interface Trs { t?: V3; r?: Q; s?: number | V3 }
/** `m`: the full world matrix (non-uniform and negative scale included): the light's position and axis come from it; `q` and `s` are the rotation and uniform scale chain (probes). */
interface World { pos: V3; q: Q; s: number; m: Mat4 }
const compose = (parent: World, c: Trs): World => {
  const sv: V3 = c.s === undefined ? [1, 1, 1] : typeof c.s === "number" ? [c.s, c.s, c.s] : c.s;
  const m = mMul(parent.m, mMul(mTrans(c.t ?? [0, 0, 0]), mMul(mRot(c.r ?? IDENT), mScale(sv))));
  return { pos: [m[12], m[13], m[14]], q: qMul(parent.q, c.r ?? IDENT), s: parent.s * (typeof c.s === "number" ? c.s : 1), m };
};
const ROOT: World = { pos: [0, 0, 0], q: IDENT, s: 1, m: mScale([1, 1, 1]) };
/** Direction a light node points: its local -Z axis carried through the world matrix (README l.77: "inherits the node's transform"), normalised. */
export const dirOf = (w: World): V3 => {
  const m = w.m;
  const d: V3 = [-m[8], -m[9], -m[10]];
  const l = len(d);
  return [d[0] / l, d[1] / l, d[2] / l];
};

/* ---------------------------------------------------------------- light model */
export interface LightDef {
  type: "directional" | "point" | "spot";
  color?: V3;
  intensity?: number;
  range?: number;
  spot?: { innerConeAngle?: number; outerConeAngle?: number };
}
/** A light as the evaluator sees it: definition, world position and world direction (-Z of the node). */
export interface WorldLight { def: LightDef; pos: V3; dir: V3; scale: number }
/** Behaviours a wrong viewer may have that a JSON rewrite cannot express (applied by the evaluator). */
export interface EvalOpts { falloff?: "inv2" | "inv1" | "none" }

/** README l.104-106 window and l.108-114 inverse square; l.160-169 spot cone; Lambert: albedo * colour * E * cos / PI. Returns the linear RGB multiplier of the albedo. */
export function irradiance(lights: WorldLight[], P: V3, N: V3, o: EvalOpts = {}): V3 {
  let out: V3 = [0, 0, 0];
  for (const l of lights) {
    const c = l.def.color ?? [1, 1, 1];
    const I = l.def.intensity ?? 1;
    let E = I;
    let L: V3;
    if (l.def.type === "directional") L = mul(l.dir, -1);
    else {
      const d = Math.max(len(sub(l.pos, P)), 1e-6);
      L = mul(sub(l.pos, P), 1 / d);
      const r = l.def.range;
      const win = r === undefined ? 1 : Math.max(Math.min(1 - Math.pow(d / r, 4), 1), 0);
      const fall = o.falloff === "inv1" ? 1 / d : o.falloff === "none" ? 1 : 1 / (d * d);
      E = I * win * fall;
      if (l.def.type === "spot") {
        const inner = l.def.spot?.innerConeAngle ?? 0;
        const outer = l.def.spot?.outerConeAngle ?? Math.PI / 4;
        const scale = 1 / Math.max(0.001, Math.cos(inner) - Math.cos(outer));
        const offset = -Math.cos(outer) * scale;
        const cd = dot(l.dir, mul(L, -1));
        const a = Math.min(1, Math.max(0, cd * scale + offset));
        E *= a * a;
      }
    }
    const k = (E * Math.max(0, dot(N, L))) / Math.PI;
    out = [out[0] + c[0] * k, out[1] + c[1] * k, out[2] + c[2] * k];
  }
  return out;
}

/* ---------------------------------------------------------------- design */
interface LightSpec {
  def: LightDef;
  /** Node chain, outermost first; the last node carries the light. */
  chain: Trs[];
  /** KHR_node_visibility visible = false on the light node. */
  hidden?: boolean;
}
interface ProbeSpec {
  id: string;
  /** Centre; z defaults to the layer 1 plane (0.01). */
  at: [number, number, number?];
  /** Rotation about Y (radians). */
  tilt?: number;
}
export interface Design {
  lights: LightSpec[];
  probes: ProbeSpec[];
  /** White albedo on the lit probes (the colour cell). */
  white?: boolean;
  /** Extra extensionsUsed. */
  node_visibility?: boolean;
}
const PROBE = 0.12;
const Z0 = 0.01;
const worldOf = (chain: Trs[]): World => chain.reduce((w, t) => compose(w, t), ROOT);
export function worldLights(d: Design): WorldLight[] {
  return d.lights.filter((l) => !l.hidden).map((l) => {
    const w = worldOf(l.chain);
    return { def: l.def, pos: w.pos, dir: dirOf(w), scale: w.s };
  });
}
const probeQ = (p: ProbeSpec): Q => axisAngle("y", p.tilt ?? 0);
const probeCentre = (p: ProbeSpec): V3 => [p.at[0], p.at[1], p.at[2] ?? Z0];
/** World position / normal of a probe's fractional sample point (s from the left, t from the top). */
export function probePoint(centre: V3, q: Q, s: number, t: number): { P: V3; N: V3 } {
  const local: V3 = [(s - 0.5) * PROBE, (0.5 - t) * PROBE, 0];
  return { P: add(centre, qRot(q, local)), N: qRot(q, [0, 0, 1]) };
}

/** Stroke points of the ghost X (the 64-texel texture draws diagonal strokes of 8 texels). Flat on dark probes too. */
export const POINTS: SamplePoint[] = [{ s: 0.375, t: 0.375 }, { s: 0.625, t: 0.375 }, { s: 0.5, t: 0.5 }, { s: 0.375, t: 0.625 }, { s: 0.625, t: 0.625 }];
const GHOST_LIN = 0.15;

/** A light chain with the light on the last node; `at` the light's world position (no parent) and `rot` its rotation. */
const L = (def: LightDef, t?: V3, r?: Q, s?: number, hidden?: true): LightSpec => ({ def, chain: [{ t, r, s }], ...(hidden ? { hidden } : {}) });
/** Where a spot's axis meets the plane z = 0.01, and the mirror of that point about the light's foot. */
function aim(l: WorldLight): { hit: V3; mirror: V3 } {
  const t = (Z0 - l.pos[2]) / l.dir[2];
  const hit = add(l.pos, mul(l.dir, t));
  return { hit: [hit[0], hit[1], Z0], mirror: [2 * l.pos[0] - hit[0], 2 * l.pos[1] - hit[1], Z0] };
}
/** Candela that give luminance factor `v` at distance d, facing the light head on. */
const cd = (v: number, d: number) => Math.round(Math.PI * v * d * d * 1000) / 1000;
const LUX = Math.round(0.9 * Math.PI * 1000) / 1000;

export const CASES = ["dir-default", "dir-tilt", "dir-colour", "dir-scale", "point-falloff", "point-range", "point-default", "point-scale-down", "point-scale-up", "spot-default", "spot-cone", "spot-aim", "node-parent", "multiple", "hidden-node", "dir-position", "point-rotated", "dir-mirror", "spot-mirror", "spot-shear", "intensity-zero"] as const;
type CaseId = (typeof CASES)[number];

const designMemo = new Map<string, Design>();
export function designOf(p: Params): Design {
  const id = String(p.case) as CaseId;
  let d = designMemo.get(id);
  if (!d) designMemo.set(id, (d = makeDesign(id)));
  return d;
}

function makeDesign(id: CaseId): Design {
  switch (id) {
    case "dir-default":
      // no color, no rotation, no range: defaults (white, local -Z); intensity set to give 0.9
      return { lights: [L({ type: "directional", intensity: LUX })], probes: [{ id: "flat", at: [-0.2, 0.15] }, { id: "tilt20", at: [0.2, 0.15], tilt: deg(20) }, { id: "tiltm20", at: [0, -0.2], tilt: deg(-20) }] };
    case "dir-tilt": {
      // light rotated 75 degrees about Y: it travels (-sin75, 0, -cos75); n.L = cos(tilt - 75 deg)
      const r = axisAngle("y", deg(75));
      return {
        lights: [L({ type: "directional", intensity: LUX }, undefined, r)],
        probes: [{ id: "flat", at: [0, 0.22] }, { id: "toward", at: [-0.25, -0.15], tilt: deg(60) }, { id: "away", at: [0.25, -0.15], tilt: deg(-60) }, { id: "flat2", at: [0, -0.15] }]
      };
    }
    case "dir-colour":
      return { lights: [L({ type: "directional", color: [0.15, 1, 0.4], intensity: LUX })], probes: [{ id: "flat", at: [-0.2, 0.1] }, { id: "tilt20", at: [0.2, 0.1], tilt: deg(20) }], white: true };
    case "dir-scale":
      return { lights: [L({ type: "directional", intensity: LUX }, undefined, axisAngle("y", deg(75)), 3)], probes: [{ id: "flat", at: [0, 0.2] }, { id: "toward", at: [-0.2, -0.15], tilt: deg(60) }, { id: "away", at: [0.2, -0.15], tilt: deg(-60) }] };
    case "point-falloff": {
      // light 1.2 above the plane, intensity for 0.9 at 0.2 head on; probes at distances 0.2 (lit), ~0.54, ~1.2
      const I = cd(0.9, 0.2);
      return {
        lights: [L({ type: "point", intensity: I }, [0, 0, 1.2])],
        probes: [{ id: "near", at: [0, 0, 1.0] }, { id: "mid", at: [-0.25, -0.1, 0.55] }, { id: "far", at: [0.25, -0.2] }, { id: "far2", at: [-0.25, 0.25] }]
      };
    }
    case "point-range": {
      // range 0.8, light at z = 1.2, I/pi = 1: a plate at d = 1.0 would get ~0.9 without the range
      const I = Math.round(Math.PI * 1.0 * 1000) / 1000;
      return { lights: [L({ type: "point", intensity: I, range: 0.8 }, [0, 0, 1.2])], probes: [{ id: "inside", at: [-0.2, 0, 0.8] }, { id: "outside", at: [0.2, 0, 0.2] }, { id: "outside2", at: [0, 0.3, 0.01] }] };
    }
    case "point-default": {
      // no range: a point light 6 m above the plane still lights it (I/pi / 36 = 0.9)
      const I = cd(0.9, 6);
      return { lights: [L({ type: "point", intensity: I }, [0.05, 0, 6])], probes: [{ id: "a", at: [-0.25, 0.2] }, { id: "b", at: [0.25, -0.2] }] };
    }
    case "point-scale-down":
    case "point-scale-up": {
      const I = Math.round(Math.PI * 1.0 * 1000) / 1000;
      const s = id === "point-scale-down" ? 0.5 : 2.5;
      return { lights: [L({ type: "point", intensity: I, range: 0.8 }, [0, 0, 1.2], undefined, s)], probes: [{ id: "inside", at: [-0.2, 0, 0.8] }, { id: "outside", at: [0.2, 0, 0.2] }, { id: "outside2", at: [0, 0.3, 0.01] }] };
    }
    case "spot-default": {
      // defaults: inner 0, outer PI/4. h = 0.3: the cone footprint radius is 0.3
      const I = Math.round(Math.PI * 0.5 * 1000) / 1000; // bright: a wider wrong cone must light the outside probes
      return { lights: [L({ type: "spot", intensity: I, spot: {} }, [0, 0, 0.3 + Z0])], probes: [{ id: "centre", at: [0, 0] }, { id: "in", at: [0.1, 0] }, { id: "out", at: [0.33, 0] }, { id: "out2", at: [0, -0.35] }] };
    }
    case "spot-cone": {
      // inner 0.3, outer 0.6 at h = 0.5 above the plane; light foot at (-0.25, 0)
      const I = Math.round(Math.PI * 0.9 * 0.25 * 1000) / 1000;
      const x0 = -0.25;
      return {
        lights: [L({ type: "spot", intensity: I, spot: { innerConeAngle: 0.3, outerConeAngle: 0.6 } }, [x0, 0, 0.5 + Z0])],
        probes: [{ id: "axis", at: [x0, 0] }, { id: "inner", at: [x0, 0.14] }, { id: "penHigh", at: [x0 + 0.173, 0] }, { id: "penLow", at: [x0 + 0.315, 0] }, { id: "outside", at: [x0 + 0.44, 0] }]
      };
    }
    case "spot-aim": {
      // spot 0.6 above the plane pitched 30 degrees about X: the axis (0, sin30, -cos30) meets the plane at y = +0.35; mirrored probe at y = -0.35
      const def: LightDef = { type: "spot", intensity: 0, spot: { innerConeAngle: 0.3, outerConeAngle: 0.7 } };
      const t: V3 = [0, 0, 0.6 + Z0];
      const w = { def, pos: t, dir: qRot(axisAngle("x", deg(30)), [0, 0, -1]), scale: 1 };
      const a = aim(w);
      def.intensity = cd(0.9, len(sub(a.hit, t)));
      return { lights: [L(def, t, axisAngle("x", deg(30)))], probes: [{ id: "hit", at: [a.hit[0], a.hit[1]] }, { id: "mirror", at: [a.mirror[0], a.mirror[1]] }] };
    }
    case "node-parent": {
      // parent translated and pitched, child offset and yawed: neither transform may be dropped
      const chain: Trs[] = [{ t: [0.2, 0, 0], r: axisAngle("z", 1.2) }, { t: [0, 0.12, 0.5], r: axisAngle("x", 0.5) }];
      const def: LightDef = { type: "spot", intensity: 0, spot: { innerConeAngle: 0.1, outerConeAngle: 0.3 } };
      const w = worldOf(chain);
      const wl = { def, pos: w.pos, dir: dirOf(w), scale: w.s };
      const a = aim(wl);
      def.intensity = cd(0.9, len(sub(a.hit, w.pos)));
      return { lights: [{ def, chain }], probes: [{ id: "hit", at: [a.hit[0], a.hit[1]] }, { id: "mirror", at: [a.mirror[0], a.mirror[1]] }, { id: "other", at: [-0.3, 0.3] }] };
    }
    case "multiple": {
      // two point lights of different definitions (index 0: range 0.45, index 1: brighter, range 0.25), each lighting only the plate under it;
      // c is beyond light 1's range but inside light 0's: a viewer that gives node 2 the first light (or ignores the range) lights it
      const I1 = Math.round(Math.PI * 0.2 * 1000) / 1000;
      const I2 = Math.round(Math.PI * 0.3 * 1000) / 1000;
      return {
        lights: [L({ type: "point", intensity: I1, range: 0.45 }, [-0.28, 0.2, 0.31]), L({ type: "point", intensity: I2, range: 0.25 }, [0.28, -0.2, 0.2])],
        probes: [{ id: "a", at: [-0.28, 0.2] }, { id: "b", at: [0.28, -0.2] }, { id: "c", at: [0.28, 0] }]
      };
    }
    case "dir-position": {
      // a directional light on a node 4 m above the plane and off to one side: only its rotation counts (README l.110). Read as a point light at that position it would
      // give I / d^2 / PI = 0.06 at the probes (dark: the ghost X shows red)
      return {
        lights: [L({ type: "directional", intensity: LUX }, [0.3, 0.2, 4])],
        probes: [{ id: "flat", at: [-0.2, 0.15] }, { id: "tilt20", at: [0.2, 0.15], tilt: deg(20) }, { id: "tiltm20", at: [0, -0.2], tilt: deg(-20) }]
      };
    }
    case "point-rotated": {
      // a point light 0.3 above the plane whose node is pitched 30 degrees about X: probes on all four sides, 0.35 from the foot, are lit equally (README l.114).
      // Read as a spot (default cone, axis (0, 0.5, -0.87)) only the probe at +Y stays inside the cone
      const d = Math.hypot(0.35, 0.3 - Z0);
      const cos = (0.3 - Z0) / d;
      const I = Math.round(((Math.PI * d * d * 1.3) / cos) * 1000) / 1000;
      return {
        lights: [L({ type: "point", intensity: I }, [0, 0, 0.3], axisAngle("x", deg(30)))],
        probes: [{ id: "left", at: [-0.35, 0] }, { id: "right", at: [0.35, 0] }, { id: "up", at: [0, 0.35] }, { id: "down", at: [0, -0.35] }]
      };
    }
    case "dir-mirror": {
      // directional light under a parent mirrored in X (scale (-1,1,1)): the world axis is the local -Z carried through the matrix, so the X component of the travel
      // direction flips. Local travel (-sin75, 0, -cos75) becomes (+sin75, 0, -cos75): the probe tilted toward +X faces the light, the one tilted toward -X faces away.
      const chain: Trs[] = [{ s: [-1, 1, 1] }, { r: axisAngle("y", deg(75)) }];
      return {
        lights: [{ def: { type: "directional", intensity: LUX }, chain }],
        probes: [{ id: "toward", at: [0.25, -0.15], tilt: deg(-60) }, { id: "away", at: [-0.25, -0.15], tilt: deg(60) }, { id: "flat", at: [0, 0.22] }]
      };
    }
    case "spot-mirror":
    case "spot-shear": {
      // a spot under a parent that is mirrored (scale (-1,1,1)) or sheared (scale (2.5, 0.4, 1) over a child that is pitched and yawed): the cone axis is the local -Z carried
      // through the WORLD matrix (mirror flips x, the stretch bends the axis towards x). The "plain" probe sits where the axis would hit if the parent's scale were dropped from the
      // direction (rotation of the child alone): it must stay dark.
      const shear = id === "spot-shear";
      const parent: Trs = { t: [0.1, 0, 0], s: shear ? [2.5, 0.4, 1] : [-1, 1, 1] };
      const child: Trs = shear ? { t: [0.04, 0.1, 0.5], r: qMul(axisAngle("y", deg(20)), axisAngle("x", deg(-30))) } : { t: [0.12, 0.1, 0.5], r: qMul(axisAngle("y", deg(30)), axisAngle("x", deg(-15))) };
      const def: LightDef = { type: "spot", intensity: 0, spot: { innerConeAngle: 0.1, outerConeAngle: 0.3 } };
      const chain = [parent, child];
      const w = worldOf(chain);
      const wl: WorldLight = { def, pos: w.pos, dir: dirOf(w), scale: w.s };
      const a = aim(wl);
      const plainPos = worldOf([{ t: [0, 0, 0] }, { t: [w.pos[0], w.pos[1], w.pos[2]], r: child.r }]);
      const plain = aim({ def, pos: plainPos.pos, dir: dirOf(plainPos), scale: 1 });
      def.intensity = cd(0.9, len(sub(a.hit, w.pos)));
      return {
        lights: [{ def, chain }],
        probes: [{ id: "hit", at: [a.hit[0], a.hit[1]] }, { id: "plain", at: [plain.hit[0], plain.hit[1]] }, ...(shear ? [] : [{ id: "mirror", at: [a.mirror[0], a.mirror[1]] as [number, number] }])]
      };
    }
    case "intensity-zero": {
      // two lights: A (intensity 0, explicit) over probe "off", B over probe "on". An explicit zero must add nothing: a viewer that treats 0 as "unset" (default 1 cd) lights "off"
      // to 1 / d^2 / PI = 1.3 (white, not green); B proves the extension works at all (a lit probe turns red-X when no light is applied)
      const I = cd(0.9, 0.3);
      return {
        lights: [L({ type: "point", intensity: 0 }, [-0.25, 0, 0.3 + Z0]), L({ type: "point", intensity: I, range: 0.45 }, [0.25, 0, 0.3 + Z0])],
        probes: [{ id: "off", at: [-0.25, 0] }, { id: "on", at: [0.25, 0] }]
      };
    }
    case "hidden-node": {
      const I = Math.round(Math.PI * 1.2 * 0.09 * 1000) / 1000;
      return {
        lights: [L({ type: "point", intensity: I, range: 0.45 }, [-0.25, 0, 0.31]), L({ type: "point", intensity: I, range: 0.45 }, [0.25, 0, 0.31], undefined, undefined, true)],
        probes: [{ id: "shown", at: [-0.25, 0] }, { id: "hidden", at: [0.25, 0] }],
        node_visibility: true
      };
    }
  }
}

/* ---------------------------------------------------------------- probe kinds and colours */
const LIT_MIN = 0.5; // a lit probe turns green at ~0.40 (see classify)
const DARK_MAX = 0.3; // a dark probe turns white at ~0.55
export type Kind = "lit" | "dark";
/** Correct value (max channel of the irradiance multiplier at the probe centre) -> probe kind. Throws for an ambiguous value (a design error). */
export function kindOf(d: Design, p: ProbeSpec): Kind {
  const { P, N } = probePoint(probeCentre(p), probeQ(p), 0.5, 0.5);
  const v = irradiance(worldLights(d), P, N);
  const m = Math.max(v[0], v[1], v[2]);
  if (m >= LIT_MIN) return "lit";
  if (m <= DARK_MAX) return "dark";
  throw new Error(`lights probe ${p.id}: ambiguous correct value ${m.toFixed(3)}`);
}

const LIT_BASE: [number, number, number] = [0, 1, 0.1];
const WHITE_BASE: [number, number, number] = [1, 1, 1];
const DARK_BASE: [number, number, number] = [0.9, 0.9, 0.9];
const DARK_EMISSIVE: [number, number, number] = [0, 0.55, 0.2];

const srgb = (x: number) => linearToSrgb8(Math.min(1, Math.max(0, x)));
/** Colour class of base * irradiance + emissive. */
export function classify(base: V3, emissive: V3, v: V3): Colour {
  return classifyColour([srgb(base[0] * v[0] + emissive[0]), srgb(base[1] * v[1] + emissive[1]), srgb(base[2] * v[2] + emissive[2])]) as Colour;
}

/* ---------------------------------------------------------------- build */
const GHOST_IMG = { name: "ghost_x", image: ghostBase() };

export function build(p: Params, cell: CellBuilder): void {
  const d = designOf(p);
  const scene = cell.scene;
  const doc = scene.doc;
  // lights
  const lights: Record<string, unknown>[] = [];
  const roots: number[] = [];
  d.lights.forEach((ls, i) => {
    lights.push(clean(ls.def as unknown as Record<string, unknown>));
    const nodes = ls.chain.map((t, k) => {
      const node: Record<string, unknown> = { name: k === ls.chain.length - 1 ? `light.${i}` : `light.${i}.parent${k}` };
      if (t.t && t.t.some((x) => x !== 0)) node.translation = rv(t.t);
      if (t.r) node.rotation = rv(t.r);
      if (t.s !== undefined && t.s !== 1) node.scale = typeof t.s === "number" ? [t.s, t.s, t.s] : t.s;
      return node;
    });
    const last = nodes[nodes.length - 1];
    last.extensions = { [EXT]: { light: i }, ...(ls.hidden ? { [VIS]: { visible: false } } : {}) };
    const idx = nodes.map((n) => doc.push("nodes", n));
    for (let k = 0; k < idx.length - 1; k++) doc.json.nodes[idx[k]].children = [idx[k + 1]];
    roots.push(idx[0]);
  });
  (doc.json.extensions ??= {})[EXT] = { lights };
  for (const r of roots) cell.addChild(r);
  // probes
  for (const pr of d.probes) {
    const kind = kindOf(d, pr);
    const c = probeCentre(pr);
    const lit = kind === "lit";
    const node = addMaterialQuad(cell, {
      name: `probe.${pr.id}`,
      center: [pr.at[0], pr.at[1]],
      size: [PROBE, PROBE],
      layer: 1,
      ...(lit ? { uv0: FULL_UV } : {}),
      material: lit
        ? { name: `probe.${pr.id}`, baseColorFactor: [...(d.white ? WHITE_BASE : LIT_BASE), 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [1, 1, 1], emissiveTex: { img: GHOST_IMG, sampler: NEAREST_CLAMP } }
        : { name: `probe.${pr.id}`, baseColorFactor: [...DARK_BASE, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: DARK_EMISSIVE }
    });
    const n = doc.json.nodes[node];
    n.translation = rv(c);
    if (pr.tilt) n.rotation = rv(probeQ(pr));
    const half = PROBE / 2;
    const cx = Math.abs(Math.cos(pr.tilt ?? 0)) * half, cz = Math.abs(Math.sin(pr.tilt ?? 0)) * half;
    const box: Box = { min: [r6(cell.origin[0] + c[0] - cx), r6(cell.origin[1] + c[1] - half), r6(c[2] - cz)], max: [r6(cell.origin[0] + c[0] + cx), r6(cell.origin[1] + c[1] + half), r6(c[2] + cz)] };
    cell.addMarker({ id: pr.id, oracle: "reveal", box, expected: "green", samplePoints: POINTS, sim: { kind } });
  }
}
const clean = (o: Record<string, unknown>): Record<string, unknown> => JSON.parse(JSON.stringify(o));

/* ---------------------------------------------------------------- the independent reader: glTF JSON -> colours (what a spec-conforming viewer renders) */
const nodeTrs = (n: GltfJson): Trs => ({ t: n.translation, r: n.rotation, s: n.scale ? (n.scale[0] === n.scale[1] && n.scale[1] === n.scale[2] ? n.scale[0] : n.scale) : undefined });

export interface Shaded { id: string; colours: Colour[] }

/** Read the lights and the probe plates out of the glTF JSON and colour every probe's sample points as a spec-conforming viewer does. */
export function shadeAsset(json: GltfJson, opts: EvalOpts = {}): Shaded[] {
  const lightDefs: LightDef[] = json.extensions?.[EXT]?.lights ?? [];
  const lights: WorldLight[] = [];
  const probes: { name: string; w: World; node: GltfJson }[] = [];
  const hiddenOk = (json.extensionsUsed ?? []).includes(VIS);
  const walk = (idx: number, parent: World, hidden: boolean): void => {
    const n = json.nodes[idx];
    const w = compose(parent, nodeTrs(n));
    const hid = hidden || (hiddenOk && n.extensions?.[VIS]?.visible === false);
    const li = n.extensions?.[EXT]?.light;
    if (li !== undefined && !hid && lightDefs[li]) lights.push({ def: lightDefs[li], pos: w.pos, dir: dirOf(w), scale: w.s });
    if (String(n.name ?? "").startsWith("probe.")) probes.push({ name: String(n.name).slice(6), w, node: n });
    for (const c of n.children ?? []) walk(c, w, hid);
  };
  for (const r of json.scenes[json.scene ?? 0].nodes ?? []) walk(r, ROOT, false);
  // lights extension removed (a viewer that ignores it): the lights array is not read at all
  const active = json.extensionsUsed?.includes(EXT) ? lights : [];
  return probes.map(({ name, w, node }) => {
    const mat = json.materials[json.meshes[node.mesh].primitives[0].material];
    const base: V3 = (mat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3);
    const ef: V3 = mat.emissiveFactor ?? [0, 0, 0];
    const ghost = mat.emissiveTexture !== undefined;
    const emissive: V3 = ghost ? [ef[0] * GHOST_LIN, 0, 0] : ef; // sample points lie on the ghost strokes
    const colours = POINTS.map((sp) => {
      const { P, N } = probePoint(w.pos, w.q, sp.s, sp.t);
      return classify(base, emissive, irradiance(active, P, N, opts));
    });
    return { id: name, colours };
  });
}

/* ---------------------------------------------------------------- mutants */
const lightsOf = (j: GltfJson): LightDef[] => j.extensions?.[EXT]?.lights ?? [];
const nodeNamed = (j: GltfJson, name: string): GltfJson | undefined => j.nodes.find((n: GltfJson) => n.name === name);
const lightNodes = (j: GltfJson): GltfJson[] => j.nodes.filter((n: GltfJson) => n.extensions?.[EXT]);
const defOf = (j: GltfJson, n: GltfJson): LightDef => lightsOf(j)[n.extensions[EXT].light];
/** Uniform scale of a node (1 when absent). */
const sOf = (n: GltfJson): number => (n.scale ? n.scale[0] : 1);
const dropExt = (j: GltfJson, ext: string): void => {
  if (j.extensionsUsed) {
    j.extensionsUsed = j.extensionsUsed.filter((e: string) => e !== ext);
    if (!j.extensionsUsed.length) delete j.extensionsUsed;
  }
};

interface Spec {
  id: string;
  description: string;
  covers: string[];
  cases: string[];
  rewrite(j: GltfJson, p: Params): void;
  opts?: EvalOpts;
}
const spotCases = ["spot-cone", "spot-aim", "node-parent"];
const bakeGain = (opts: EvalOpts) => (j: GltfJson): void => {
  // a falloff law a JSON rewrite cannot express: bake the brightness ratio wrong/right into the probe plates' albedo (factors may exceed 1)
  const right = shadeRatios(j, {});
  const wrong = shadeRatios(j, opts);
  for (const [name, rr] of right) {
    const node = nodeNamed(j, `probe.${name}`)!;
    const pbr = j.materials[j.meshes[node.mesh].primitives[0].material].pbrMetallicRoughness;
    const k = rr > 1e-9 ? wrong.get(name)! / rr : 1;
    pbr.baseColorFactor = [pbr.baseColorFactor[0] * k, pbr.baseColorFactor[1] * k, pbr.baseColorFactor[2] * k, 1];
  }
};
/** Max-channel irradiance multiplier at each probe's centre. */
function shadeRatios(j: GltfJson, opts: EvalOpts): Map<string, number> {
  const out = new Map<string, number>();
  const lightDefs = lightsOf(j);
  const lights: WorldLight[] = [];
  const probes: { name: string; w: World }[] = [];
  const walk = (idx: number, parent: World): void => {
    const n = j.nodes[idx];
    const w = compose(parent, nodeTrs(n));
    const li = n.extensions?.[EXT]?.light;
    if (li !== undefined) lights.push({ def: lightDefs[li], pos: w.pos, dir: dirOf(w), scale: w.s });
    if (String(n.name ?? "").startsWith("probe.")) probes.push({ name: String(n.name).slice(6), w });
    for (const c of n.children ?? []) walk(c, w);
  };
  for (const r of j.scenes[0].nodes) walk(r, ROOT);
  for (const { name, w } of probes) {
    const { P, N } = probePoint(w.pos, w.q, 0.5, 0.5);
    const v = irradiance(lights, P, N, opts);
    out.set(name, Math.max(v[0], v[1], v[2]));
  }
  return out;
}

const SPECS: Spec[] = [
  {
    id: "ignores-extension", cases: [...CASES],
    description: "viewer does not implement KHR_lights_punctual (or ignores the lights): nothing lights the scene",
    covers: ["KHR_lights_punctual/behaviour.light-must-render", "KHR_lights_punctual/light", "KHR_lights_punctual/light.type=directional", "KHR_lights_punctual/light.type=point", "KHR_lights_punctual/light.type=spot"],
    rewrite: (j) => { delete j.extensions[EXT]; if (!Object.keys(j.extensions).length) delete j.extensions; for (const n of lightNodes(j)) delete n.extensions[EXT]; dropExt(j, EXT); }
  },
  {
    id: "range-ignored", cases: ["point-range", "multiple", "point-scale-down", "point-scale-up"],
    description: "range is ignored (infinite): the light reaches plates beyond it",
    covers: ["KHR_lights_punctual/light.range", "KHR_lights_punctual/behaviour.range-cutoff"],
    rewrite: (j) => { for (const l of lightsOf(j)) delete l.range; }
  },
  {
    id: "range-default-finite", cases: ["point-default"],
    description: "an absent range is taken as a finite default (2) instead of infinite",
    covers: ["KHR_lights_punctual/behaviour.range-cutoff"],
    rewrite: (j) => { for (const l of lightsOf(j)) l.range = 2; }
  },
  {
    id: "spot-as-point", cases: spotCases,
    description: "the spot cone is ignored: the light is lit in all directions like a point light",
    covers: ["KHR_lights_punctual/light.type=spot", "KHR_lights_punctual/light.spot", "KHR_lights_punctual/light.spot.outerConeAngle"],
    rewrite: (j) => { for (const l of lightsOf(j)) { l.type = "point"; delete l.spot; } }
  },
  {
    id: "spot-angles-swapped", cases: ["spot-cone"],
    description: "inner and outer cone angle are swapped",
    covers: ["KHR_lights_punctual/light.spot.innerConeAngle", "KHR_lights_punctual/light.spot.outerConeAngle"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.spot) [l.spot.innerConeAngle, l.spot.outerConeAngle] = [l.spot.outerConeAngle, l.spot.innerConeAngle]; }
  },
  {
    id: "spot-hard-edge-at-outer", cases: ["spot-cone"],
    description: "no penumbra: the cone is full-bright up to the outer angle (inner = outer)",
    covers: ["KHR_lights_punctual/light.spot.innerConeAngle", "KHR_lights_punctual/behaviour.spot-cone-falloff"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.spot) l.spot.innerConeAngle = l.spot.outerConeAngle! - 0.002; }
  },
  {
    id: "spot-hard-edge-at-inner", cases: ["spot-cone"],
    description: "no penumbra: the cone ends at the inner angle (outer = inner)",
    covers: ["KHR_lights_punctual/light.spot.outerConeAngle", "KHR_lights_punctual/behaviour.spot-cone-falloff"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.spot) l.spot.outerConeAngle = l.spot.innerConeAngle! + 0.002; }
  },
  {
    id: "spot-angles-degrees", cases: ["spot-cone", "spot-aim", "node-parent"],
    description: "the cone angles are read as degrees instead of radians (a needle-thin cone)",
    covers: ["KHR_lights_punctual/light.spot.outerConeAngle"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.spot) for (const k of ["innerConeAngle", "outerConeAngle"] as const) if (l.spot[k] !== undefined) l.spot[k] = (l.spot[k]! * Math.PI) / 180; }
  },
  {
    id: "spot-default-outer-wide", cases: ["spot-default"],
    description: "the default outerConeAngle is taken as PI/2 instead of PI/4",
    covers: ["KHR_lights_punctual/light.spot", "KHR_lights_punctual/light.spot.outerConeAngle", "KHR_lights_punctual/behaviour.spot-cone-angle-defaults"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.spot) l.spot.outerConeAngle = Math.PI / 2; }
  },
  {
    id: "intensity-times-pi", cases: ["dir-tilt", "dir-scale"],
    description: "intensity unit mistake: lux / candela read as 'radiometric' (intensity x PI)",
    covers: ["KHR_lights_punctual/light.intensity", "KHR_lights_punctual/behaviour.intensity-units"],
    rewrite: (j) => { for (const l of lightsOf(j)) l.intensity = (l.intensity ?? 1) * Math.PI; }
  },
  {
    id: "intensity-div-pi", cases: ["dir-default", "dir-tilt", "dir-colour", "point-falloff", "point-default", "spot-cone", "spot-aim", "node-parent"],
    description: "intensity unit mistake: intensity divided by PI",
    covers: ["KHR_lights_punctual/light.intensity", "KHR_lights_punctual/behaviour.intensity-units"],
    rewrite: (j) => { for (const l of lightsOf(j)) l.intensity = (l.intensity ?? 1) / Math.PI; }
  },
  {
    id: "colour-ignored", cases: ["dir-colour"],
    description: "the light colour is ignored (white)",
    covers: ["KHR_lights_punctual/light.color", "KHR_lights_punctual/behaviour.color-linear-multiplier"],
    rewrite: (j) => { for (const l of lightsOf(j)) delete l.color; }
  },
  {
    id: "direction-plus-z", cases: ["dir-default", "dir-tilt", "dir-colour", "spot-aim", "spot-cone", "spot-default", "node-parent"],
    description: "the light points along +Z instead of -Z",
    covers: ["KHR_lights_punctual/behaviour.default-direction-neg-z"],
    rewrite: (j) => { for (const n of lightNodes(j)) n.rotation = rv(qMul((n.rotation as Q | undefined) ?? IDENT, axisAngle("y", Math.PI))); }
  },
  {
    id: "rotation-inverted", cases: ["dir-tilt", "dir-scale", "spot-aim"],
    description: "the node rotation is applied with the opposite sign",
    covers: ["KHR_lights_punctual/behaviour.light-inherits-node-transform"],
    rewrite: (j) => { for (const n of lightNodes(j)) if (n.rotation) n.rotation = rv([-n.rotation[0], -n.rotation[1], -n.rotation[2], n.rotation[3]]); }
  },
  {
    id: "rotation-ignored", cases: ["dir-tilt", "dir-scale", "spot-aim"],
    description: "the node rotation is ignored: the light always points along -Z",
    covers: ["KHR_lights_punctual/behaviour.light-inherits-node-transform"],
    rewrite: (j) => { for (const n of lightNodes(j)) delete n.rotation; }
  },
  {
    id: "translation-ignored", cases: ["point-falloff", "point-range", "point-default", "spot-default", "spot-cone", "spot-aim", "multiple", "hidden-node"],
    description: "the node translation is ignored: the light sits at the origin of its parent",
    covers: ["KHR_lights_punctual/behaviour.light-inherits-node-transform"],
    rewrite: (j) => { for (const n of lightNodes(j)) delete n.translation; }
  },
  {
    id: "parent-transform-ignored", cases: ["node-parent"],
    description: "the transform of the light node's parent is ignored (only the local transform applies)",
    covers: ["KHR_lights_punctual/behaviour.light-inherits-node-transform"],
    rewrite: (j) => { for (const n of j.nodes) if (String(n.name).startsWith("light.0.parent")) { delete n.translation; delete n.rotation; delete n.scale; } }
  },
  {
    id: "scale-scales-range", cases: ["point-scale-down", "point-scale-up"],
    description: "the node's world scale is applied to the light's range",
    covers: ["KHR_lights_punctual/behaviour.properties-ignore-node-scale"],
    rewrite: (j) => { for (const n of lightNodes(j)) { const d = defOf(j, n); if (d.range !== undefined) d.range = r6(d.range * sOf(n)); } }
  },
  {
    id: "scale-scales-intensity", cases: ["dir-scale"],
    description: "the node's world scale multiplies the light's intensity",
    covers: ["KHR_lights_punctual/behaviour.properties-ignore-node-scale"],
    rewrite: (j) => { for (const n of lightNodes(j)) { const d = defOf(j, n); d.intensity = r6((d.intensity ?? 1) * sOf(n)); } }
  },
  {
    id: "falloff-linear", cases: ["point-falloff"],
    description: "attenuation goes like 1/d instead of 1/d^2",
    covers: ["KHR_lights_punctual/behaviour.inverse-square-attenuation"],
    rewrite: bakeGain({ falloff: "inv1" }), opts: { falloff: "inv1" }
  },
  {
    id: "falloff-none", cases: ["point-falloff"],
    description: "no distance attenuation at all",
    covers: ["KHR_lights_punctual/behaviour.inverse-square-attenuation"],
    rewrite: bakeGain({ falloff: "none" }), opts: { falloff: "none" }
  },
  {
    id: "only-first-light", cases: ["multiple"],
    description: "only the first light of the lights array is used (the node.light index is ignored)",
    covers: ["KHR_lights_punctual/behaviour.light-must-render"],
    rewrite: (j) => { for (const n of lightNodes(j)) n.extensions[EXT].light = 0; }
  },
  {
    id: "only-last-light", cases: ["multiple"],
    description: "only the last light of the lights array is used",
    covers: ["KHR_lights_punctual/behaviour.light-must-render"],
    rewrite: (j) => { const last = lightsOf(j).length - 1; for (const n of lightNodes(j)) n.extensions[EXT].light = last; }
  },
  {
    id: "directional-uses-position", cases: ["dir-position"],
    description: "a directional light is treated as a point light at its node's position (4 m away: inverse-square attenuation darkens every probe)",
    covers: ["KHR_lights_punctual/light.type=directional", "KHR_lights_punctual/behaviour.directional-ignores-position"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.type === "directional") l.type = "point"; }
  },
  {
    id: "point-as-spot", cases: ["point-rotated"],
    description: "a point light is treated as a spot light with the default cone along the node's -Z: probes outside the cone stay dark",
    covers: ["KHR_lights_punctual/light.type=point", "KHR_lights_punctual/behaviour.point-omnidirectional"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.type === "point") { l.type = "spot"; l.spot = {}; } }
  },
  {
    id: "world-scale-dropped-for-axis", cases: ["dir-mirror", "spot-mirror", "spot-shear"],
    description: "the light's axis is taken from the rotation alone: a mirrored or non-uniformly scaled parent does not bend / flip it (the position still follows the full matrix)",
    covers: ["KHR_lights_punctual/behaviour.light-axis-from-world-matrix"],
    rewrite: (j) => {
      for (const n of lightNodes(j)) {
        const parent = j.nodes.find((q: GltfJson) => (q.children ?? []).includes(j.nodes.indexOf(n)) && q.scale);
        if (!parent) continue;
        const sv: V3 = parent.scale;
        delete parent.scale;
        if (n.translation) n.translation = rv([n.translation[0] * sv[0], n.translation[1] * sv[1], n.translation[2] * sv[2]]);
      }
    }
  },
  {
    id: "zero-intensity-as-default", cases: ["intensity-zero"],
    description: "an explicit intensity of 0 is treated as unset (falsy zero): the light falls back to the default intensity 1",
    covers: ["KHR_lights_punctual/behaviour.zero-intensity-adds-nothing"],
    rewrite: (j) => { for (const l of lightsOf(j)) if (l.intensity === 0) delete l.intensity; }
  },
  {
    id: "ignores-node-visibility", cases: ["hidden-node"],
    description: "KHR_node_visibility visible=false is not applied to the light on that node",
    covers: [],
    rewrite: (j) => { for (const n of j.nodes) if (n.extensions?.[VIS]) delete n.extensions[VIS]; }
  }
];

/** What a viewer behaving as `viewer` shows at the probes' sample points. */
function viewerColours(p: Params, viewer: string | undefined): Shaded[] {
  const scene = new SceneBuilder({ extensionsUsed: [EXT, ...(designOf(p).node_visibility ? [VIS] : [])] });
  const cell = new Cell(scene, "sim", []);
  build(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = structuredClone(scene.doc.json) as GltfJson;
  const spec = SPECS.find((s) => s.id === viewer);
  if (spec) spec.rewrite(json, p);
  return shadeAsset(json, spec?.opts ?? {});
}

const mutants: Mutant[] = SPECS.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => ({ ...p, viewer: s.id }),
  appliesTo: (p) => s.cases.includes(String(p.case)),
  rewrite: (j, p) => s.rewrite(j, p)
}));

const allCovers = ["light", "light.spot", "behaviour.color-linear-multiplier", "behaviour.directional-ignores-position", "behaviour.point-omnidirectional", "light.type=directional", "light.type=point", "light.type=spot", "light.color", "light.intensity", "light.range", "light.spot.innerConeAngle", "light.spot.outerConeAngle", 
  "behaviour.light-must-render", "behaviour.default-direction-neg-z", "behaviour.light-inherits-node-transform", "behaviour.properties-ignore-node-scale", "behaviour.intensity-units", "behaviour.inverse-square-attenuation", "behaviour.range-cutoff",
  "behaviour.range-cutoff", "behaviour.spot-cone-falloff", "behaviour.spot-cone-angle-defaults", "behaviour.light-axis-from-world-matrix", "behaviour.zero-intensity-adds-nothing"].filter((x, i, a) => a.indexOf(x) === i).map((x) => `KHR_lights_punctual/${x}`);
const K = (x: string) => `KHR_lights_punctual/${x}`;

export const lightsPunctualModule: FeatureModule = registerFeature({
  id: "khr.lightsPunctual",
  group: "KHR_lights_punctual",
  summary: "KHR_lights_punctual: directional / point / spot lights (colour, intensity in lux and candela, range, spot cone) must light probe plates in a scene with no other light; a viewer that ignores the extension leaves lit plates black with a red X.",
  axes: [{ name: "case", values: [...CASES] }],
  oracle: "reveal",
  extensionsUsed: [EXT],
  lighting: "asset",
  sheet: false,
  covers: allCovers,
  coverWhere: {
    [K("light.type=directional")]: { case: ["dir-default", "dir-tilt", "dir-colour", "dir-scale", "dir-position", "dir-mirror"] },
    [K("light.type=point")]: { case: ["point-falloff", "point-range", "point-default", "point-scale-down", "point-scale-up", "multiple", "hidden-node", "point-rotated", "intensity-zero"] },
    [K("light.spot")]: { case: ["spot-default", "spot-cone", "spot-aim", "node-parent", "spot-mirror", "spot-shear"] },
    [K("behaviour.color-linear-multiplier")]: { case: ["dir-colour"] },
    [K("behaviour.directional-ignores-position")]: { case: ["dir-position"] },
    [K("behaviour.point-omnidirectional")]: { case: ["point-rotated"] },
    [K("light.type=spot")]: { case: ["spot-default", "spot-cone", "spot-aim", "node-parent", "spot-mirror", "spot-shear"] },
    [K("light.color")]: { case: ["dir-colour"] },
    [K("light.intensity")]: { case: ["dir-tilt", "dir-scale", "dir-default", "point-falloff", "point-default", "spot-cone", "intensity-zero"] },
    [K("light.range")]: { case: ["point-range", "point-scale-down", "point-scale-up", "multiple", "hidden-node"] },
    [K("light.spot.innerConeAngle")]: { case: ["spot-cone"] },
    [K("light.spot.outerConeAngle")]: { case: ["spot-cone", "spot-default"] },
    [K("behaviour.light-must-render")]: {},
    [K("behaviour.default-direction-neg-z")]: { case: ["dir-default", "dir-tilt", "spot-aim"] },
    [K("behaviour.light-inherits-node-transform")]: { case: ["dir-tilt", "spot-aim", "node-parent", "point-falloff", "dir-mirror", "spot-mirror", "spot-shear"] },
    [K("behaviour.properties-ignore-node-scale")]: { case: ["dir-scale", "point-scale-down", "point-scale-up"] },
    [K("behaviour.intensity-units")]: { case: ["dir-tilt", "dir-scale"] },
    [K("behaviour.inverse-square-attenuation")]: { case: ["point-falloff"] },
    [K("behaviour.range-cutoff")]: { case: ["point-range", "point-default"] },
    [K("behaviour.spot-cone-falloff")]: { case: ["spot-cone"] },
    [K("behaviour.spot-cone-angle-defaults")]: { case: ["spot-default"] },
    [K("behaviour.light-axis-from-world-matrix")]: { case: ["dir-mirror", "spot-mirror", "spot-shear"] },
    [K("behaviour.zero-intensity-adds-nothing")]: { case: ["intensity-zero"] }
  },
  coverNotes: {
    [K("behaviour.spot-cone-falloff")]: "only that a penumbra exists (probes at f = 0.92 lit, 0.15 dark); the exact curve is not normative and engines differ",
    [K("behaviour.intensity-units")]: "lux / candela are checked as x PI and / PI mutants of a matte Lambert probe; absolute photometric units cannot be verified further",
  },
  mutants,
  finalize(p, doc) {
    if (designOf(p).node_visibility) doc.json.extensionsUsed = [...new Set([...(doc.json.extensionsUsed ?? []), VIS])];
  },
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const shaded = viewerColours(viewer, viewer.viewer as string | undefined);
    return markers.map((m) => shaded.find((s) => s.id === m.id)?.colours ?? (POINTS.map(() => "other") as Colour[]));
  }
});
