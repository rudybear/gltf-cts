/**
 * KHR_animation_pointer writers: `anim.step`, `anim.linear`, `anim.cubic`, `anim.slerp`.
 *
 * Every probe is authored with the decoy W and animated by ONE pointer channel on its pointer; the sheet is judged at ONE capture time T = 1 s
 * (the harness pins the animation clock to T, `times` of the manifest entry). The designs make each interpolation mode distinguishable with a BINARY probe
 * (V green, W not) at that single time. Notation: W, V are the decoy / target (any signature: the math below is per component); lerp(a, b, s) = a + s (b - a).
 *
 *  anim.step      keys (t: value)   0: W,   0.5: V,   1.0001: W              STEP at T = 1 holds the key at 0.5 (V) until 1.0001.
 *                 A viewer that treats STEP as LINEAR sees u = (1 - 0.5) / 0.5001 = 0.9998 of the way back to W: lerp(V, W, 0.9998) = W + 0.0002 (V - W), W to
 *                 within 0.02 %. Values stay on the W - V segment (no extrapolation: factors stay in range, quaternions are unit, colours are legal). Bool outputs
 *                 (visible) are unsigned bytes, STEP only (README l.102).
 *  anim.linear    keys              0: W,   0.5: W,   1.0001: V              LINEAR at T = 1: u = 0.5 / 0.5001 = 0.9998, value lerp(W, V, 0.9998) = V to
 *                 within 0.02 %. A viewer that treats LINEAR as STEP holds the key at 0.5 (W). (V is 0.02 % short because exact V at an interior time needs
 *                 either a key exactly at T, where STEP also shows V, or extrapolation beyond V, which leaves legal ranges. A first design with the last key at 1.005
 *                 (0.99 of V) failed the attenuationDistance probe (W 64 -> V 0.25: 1 % of that step is a distance of 0.9, not 0.25): the gap must be tiny.)
 *  anim.cubic     keys              0: W (zero tangents),   0.5: W (out-tangent m),   1.5: W (in-tangent -m), with m = 4 (V - W) per second
 *                 CUBICSPLINE Hermite (Specification.adoc l.3478-3499) on the segment [0.5, 1.5] (t_d = 1) with both key values W is p(u) = W + t_d m u (1 - u) for the
 *                 tangent pair (m, -m): a parabolic bump of height t_d m / 4 = V - W at u = 1/2, i.e. exactly V at T = 1 and between W and V everywhere (no
 *                 overshoot). A viewer that ignores the tangents (treats CUBICSPLINE as LINEAR or STEP, or reads the element triples as plain keys) shows W (every key
 *                 value is W); one that uses a single tangent or the unscaled tangents shows half of V - W. The leading key at 0 keeps the capture inside the key range
 *                 when a viewer takes the key times one key off (the `wrong-key` mutant), so no engine has to extrapolate.
 *                 Quaternions: the Hermite result is renormalised by the engine; W + f (V - W), f in [0, 1], lies on the chord W - V, so the normalised value at f = 1 is V.
 *  anim.slerp     keys              0: W,   0.25: W,   1.25: X = slerp(W, V, 4/3)     (node rotation only)
 *                 LINEAR on a rotation is spherical interpolation (l.3412-3446): at T = 1, u = 0.75 and slerp(W, X, 0.75) = slerp(W, V, 4/3 * 0.75) = V exactly
 *                 (the quaternion arc continues past V to X, still unit: no range problem). A viewer that holds the key (STEP) shows W. The arc W - V is 90 degrees,
 *                 so W - X is 120 degrees (dot 0.5 > 0: no shortest-path ambiguity). LIMIT, stated plainly: a binary plate cannot tell slerp from the normalised
 *                 lerp (nlerp: about 8 degrees off V, the plate still covers its sample points); the lockstep module animation.rotation owns that distinction.
 *
 * Every writer's output accessor is float32 (bool: unsigned byte), the input accessors are shared per key-time list.
 */
import { f32 } from "../builder/bytes";
import { CT } from "../builder/doc";
import { addInput, addPointerChannel, getAnimation } from "../features/anim/common";
import { slerp } from "../oracle/animation";
import { omEntry, type Probe, type ProbeStage, type V } from "../probes";
import { stageProbe, type Staged } from "../probes/stage";
import { NO_AXES, type CellRecord, type Json, type Writer, type WriterAxes, type WriterMutant } from "./types";
import { channelPointer, channelsOf, flat, mapAccessor, POINTER_EXT } from "./util";

/** The capture time of every animation writer (seconds). */
export const CAPTURE_TIME = 1;
const NEAR = 1.0001; // the last key of step / linear: the capture sees u = (T - 0.5) / (NEAR - 0.5) = 0.9998

export type Mode = "STEP" | "LINEAR" | "CUBICSPLINE";
const TYPE: Record<number, string> = { 1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4" };

export interface Keys {
  times: number[];
  /** Per key: the value (flat components), and for CUBICSPLINE the in / out tangents. */
  values: number[][];
  tanIn?: number[][];
  tanOut?: number[][];
}

/** The keys of each design, for flat W and V (see the header). */
export function keysOf(id: "step" | "linear" | "cubic" | "slerp", W: number[], V: number[]): Keys {
  const Z = W.map(() => 0);
  switch (id) {
    case "step": return { times: [0, 0.5, NEAR], values: [W, V, W] };
    case "linear": return { times: [0, 0.5, NEAR], values: [W, W, V] };
    case "cubic": {
      const m = V.map((v, i) => 4 * (v - W[i]));
      return { times: [0, 0.5, 1.5], values: [W, W, W], tanIn: [Z, Z, m.map((x) => -x)], tanOut: [Z, m, Z] };
    }
    case "slerp": return { times: [0, 0.25, 1.25], values: [W, W, slerp(W, V, 4 / 3)] };
  }
}

const dimsOf = (probe: Probe): number => (probe.sig === "float[]" ? (probe.V as number[]).length : flat(probe.V).length);

/** Add the pointer channel of `keys` to the asset's animation `animIndex` (default 0: every cell of an animation sheet shares one animation). */
export function addChannel(st: ProbeStage, probe: Probe, pointer: string, mode: Mode, keys: Keys, animIndex = 0): void {
  const doc = st.doc;
  const n = dimsOf(probe);
  const cubic = mode === "CUBICSPLINE";
  const out: number[] = [];
  keys.times.forEach((_, k) => out.push(...(cubic ? [...keys.tanIn![k], ...keys.values[k], ...keys.tanOut![k]] : keys.values[k])));
  const bool = probe.sig === "bool";
  const rows = out.length / n;
  const output = doc.addAccessor({
    bufferView: doc.addView(bool ? Uint8Array.from(out) : f32(out)), componentType: bool ? CT.u8 : CT.f32, count: probe.sig === "float[]" ? out.length : rows, type: probe.sig === "float[]" ? "SCALAR" : TYPE[n]
  });
  const anim = getAnimation(doc, animIndex);
  anim.samplers.push({ input: addInput(doc, keys.times), output, interpolation: mode });
  addPointerChannel(anim, anim.samplers.length - 1, pointer);
  st.uses(POINTER_EXT);
}

function build(id: "step" | "linear" | "cubic" | "slerp", mode: Mode) {
  return (st: ProbeStage, probe: Probe): Staged => {
    const staged = stageProbe(st, probe, probe.W);
    addChannel(st, probe, staged.pointer, mode, keysOf(id, flat(probe.W), flat(probe.V)));
    return staged;
  };
}

/** Why a KHR_animation_pointer writer cannot drive the probe, or true. */
export function drivable(probe: Probe): true | string {
  const om = omEntry(probe.tmpl);
  if (!om) return "not an Object Model template";
  if (probe.readOnly || om.readOnly) return "read-only property";
  if (!om.animatable) return "not animatable";
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Mutants

const CH = `${POINTER_EXT}/behaviour.unsupported-channels-ignored`;
const CH_COVERS = [`${POINTER_EXT}/pointer`, CH, `${POINTER_EXT}/behaviour.pointer-path-no-node`];
const PTR_COVERS = [`${POINTER_EXT}/pointer`];

const drop = (json: Json, pointers: Set<string>): void => {
  for (const a of json.animations ?? []) a.channels = a.channels.filter((c: Json) => !(c.target?.path === "pointer" && pointers.has(channelPointer(c))));
};
const samplerOf = (anim: Json, channel: Json): Json => anim.samplers[channel.sampler];

/** The neighbouring Object Model slot a sloppy pointer resolver lands on (same value type where possible), by the last two path segments. */
const SLOT_SIBLING: Record<string, string> = {
  baseColorTexture: "emissiveTexture", emissiveTexture: "baseColorTexture", occlusionTexture: "normalTexture", normalTexture: "occlusionTexture", metallicRoughnessTexture: "baseColorTexture",
  clearcoatTexture: "clearcoatRoughnessTexture", clearcoatRoughnessTexture: "clearcoatTexture", clearcoatNormalTexture: "clearcoatRoughnessTexture",
  iridescenceTexture: "iridescenceThicknessTexture", iridescenceThicknessTexture: "iridescenceTexture", sheenColorTexture: "sheenRoughnessTexture", sheenRoughnessTexture: "sheenColorTexture",
  specularTexture: "specularColorTexture", specularColorTexture: "specularTexture", transmissionTexture: "thicknessTexture", thicknessTexture: "transmissionTexture",
  anisotropyTexture: "clearcoatTexture", diffuseTransmissionTexture: "diffuseTransmissionColorTexture", diffuseTransmissionColorTexture: "diffuseTransmissionTexture", retroreflectionTexture: "specularTexture",
  clearcoatFactor: "clearcoatRoughnessFactor", clearcoatRoughnessFactor: "clearcoatFactor", specularFactor: "specularColorFactor", specularColorFactor: "specularFactor",
  sheenColorFactor: "specularColorFactor", sheenRoughnessFactor: "clearcoatFactor", iridescenceFactor: "specularFactor", iridescenceIor: "ior", ior: "iridescenceIor",
  iridescenceThicknessMaximum: "iridescenceThicknessMinimum", iridescenceThicknessMinimum: "iridescenceThicknessMaximum", anisotropyStrength: "anisotropyRotation", anisotropyRotation: "anisotropyStrength",
  transmissionFactor: "thicknessFactor", thicknessFactor: "transmissionFactor", attenuationDistance: "thicknessFactor", attenuationColor: "specularColorFactor",
  metallicFactor: "roughnessFactor", roughnessFactor: "metallicFactor", baseColorFactor: "emissiveFactor", emissiveFactor: "baseColorFactor", alphaCutoff: "metallicFactor", emissiveStrength: "alphaCutoff", strength: "scale", scale: "strength",
  translation: "scale", color: "intensity", intensity: "range", range: "intensity", yfov: "znear", xmag: "ymag", ymag: "xmag", znear: "zfar", zfar: "znear", aspectRatio: "yfov", innerConeAngle: "outerConeAngle", outerConeAngle: "innerConeAngle",
  weights: "scale", visible: "visible"
};
/** The sibling pointer (one slot over), or undefined where the property has none (`rotation`, `visible`, `scale` of a node). */
export function siblingPointer(pointer: string): string | undefined {
  const segs = pointer.split("/");
  const tt = segs.lastIndexOf("KHR_texture_transform");
  if (tt > 0) {
    // a texture transform of a textureInfo: the resolver lands on the neighbouring textureInfo of the same material (/clearcoatTexture/ -> /clearcoatRoughnessTexture/)
    const slot = SLOT_SIBLING[segs[tt - 2]];
    if (!slot) return undefined;
    segs[tt - 2] = slot;
    return segs.join("/");
  }
  const last = segs[segs.length - 1];
  const to = SLOT_SIBLING[last];
  if (!to || to === last || segs[1] === "nodes") return undefined;
  segs[segs.length - 1] = to;
  return segs.join("/");
}

const nodeRotation = (p: Probe): boolean => p.tmpl === "/nodes/{}/rotation";

const mutantsOf = (mode: "STEP" | "LINEAR" | "CUBICSPLINE", swap: Mode | undefined): WriterMutant[] => {
  const ms: WriterMutant[] = [
    {
      id: "channel-dropped", description: "Viewer without KHR_animation_pointer: the node-less pointer channels are skipped and every property keeps its authored (decoy) value", covers: CH_COVERS,
      applies: () => true,
      rewrite: (json, cells) => drop(json, new Set(cells.map((c) => c.pointer)))
    },
    {
      id: "wrong-key", description: "Off-by-one keyframe: the viewer takes the time of key k + 1 for key k (the key times are shifted by one key), so the capture time falls before / on the wrong key and the value reached is the previous key's", covers: PTR_COVERS,
      applies: () => true,
      rewrite: (json, cells) => {
        // the input accessors are shared by channels with the same key times: shift each once (the last key keeps its step to the one before)
        for (const input of new Set(channelsOf(json, cells).map(({ anim, channel }) => samplerOf(anim, channel).input))) {
          mapAccessor(json, input, (rows) => {
            const t = rows.map((r) => r[0]);
            const shifted = t.map((x, k) => (k + 1 < t.length ? t[k + 1] : x + (x - t[k - 1])));
            Object.assign(json.accessors[input], { min: [Math.min(...shifted)], max: [Math.max(...shifted)] });
            return shifted.map((x) => [x]);
          });
        }
      }
    },
    {
      id: "sibling-slot", description: "Viewer resolves the pointer to the neighbouring slot (clearcoatTexture -> clearcoatRoughnessTexture, clearcoatFactor -> clearcoatRoughnessFactor, ...): the property under test is never driven", covers: PTR_COVERS,
      applies: (_p, cell) => !!siblingPointer(cell.pointer),
      rewrite: (json, cells) => {
        for (const { channel } of channelsOf(json, cells)) channel.target.extensions[POINTER_EXT].pointer = siblingPointer(channelPointer(channel))!;
      }
    },
    {
      id: "extension-pointer-ignored", description: "Viewer resolves only core Object Model pointers: a pointer into an extension (/extensions/KHR_materials_*, KHR_texture_transform, KHR_lights_punctual, KHR_node_visibility) is not mapped and its channel is dropped", covers: PTR_COVERS,
      applies: (_p, cell) => cell.pointer.includes("/extensions/"),
      rewrite: (json, cells) => drop(json, new Set(cells.filter((c) => c.pointer.includes("/extensions/")).map((c) => c.pointer)))
    }
  ];
  if (swap) {
    const to = swap;
    ms.push({
      id: mode === "STEP" ? "step-as-linear" : mode === "LINEAR" ? "linear-as-step" : "cubic-as-linear",
      description: mode === "STEP" ? "Viewer interpolates a STEP sampler linearly between its keys: the held value fades back towards the decoy"
        : mode === "LINEAR" ? "Viewer holds a LINEAR sampler's keys (STEP): the value stays on the previous key, the decoy" : "Viewer ignores the tangents of a CUBICSPLINE sampler and interpolates the key values linearly",
      covers: PTR_COVERS,
      applies: (p) => !(to === "LINEAR" && mode === "STEP" && p.sig === "bool"), // bool outputs cannot be interpolated linearly: the swap is a no-op there
      rewrite: (json, cells) => {
        for (const { anim, channel } of channelsOf(json, cells)) {
          const s = samplerOf(anim, channel);
          s.interpolation = to;
          if (mode !== "CUBICSPLINE") continue;
          // the key values move to the first K elements and the accessor is cut to K elements: LINEAR over the values, tangents unused
          mapAccessor(json, s.output, (rows) => [...rows.filter((_, i) => i % 3 === 1), ...rows.filter((_, i) => i % 3 !== 1)]);
          json.accessors[s.output].count /= 3;
        }
      }
    });
  }
  if (mode === "CUBICSPLINE")
    ms.push({
      id: "tangents-zeroed", description: "Viewer ignores the tangents of a CUBICSPLINE sampler (they read as zero): the Hermite curve between two keys of value W stays on W",
      covers: PTR_COVERS, applies: () => true,
      rewrite: (json, cells) => {
        for (const { anim, channel } of channelsOf(json, cells))
          mapAccessor(json, samplerOf(anim, channel).output, (rows) => rows.map((r, i) => (i % 3 === 1 ? r : r.map(() => 0))));
      }
    });
  return ms;
};

function animWriter(id: "step" | "linear" | "cubic" | "slerp", mode: Mode, summary: string, valid: (p: Probe) => true | string, swap: Mode | undefined): Writer {
  const mutants = mutantsOf(mode, swap);
  return {
    id: `anim.${id}`, label: `animation pointer ${mode === "CUBICSPLINE" ? "cubic spline" : id === "slerp" ? "slerp (LINEAR on rotation)" : mode}`, summary, time: CAPTURE_TIME, extensions: [POINTER_EXT],
    triggers: ["none"], values: ["typical"],
    valid: (p, a: WriterAxes = NO_AXES) => { if (a.trigger !== "none" || a.value !== "typical") return "no graph: trigger none, value typical only"; const d = drivable(p); return d !== true ? d : valid(p); },
    build: build(id, mode),
    mutants: id === "slerp" ? mutants.filter((m) => m.id !== "sibling-slot" && m.id !== "extension-pointer-ignored") : mutants
  };
}

export const animStep = animWriter("step", "STEP", "KHR_animation_pointer channel, STEP: keys 0 W, 0.5 V, 1.0001 W, judged at t = 1 (V held; a LINEAR reading fades back to W)", () => true, "LINEAR");
export const animLinear = animWriter("linear", "LINEAR", "KHR_animation_pointer channel, LINEAR: keys 0 W, 0.5 W, 1.0001 V, judged at t = 1 (0.9998 of the way to V; a STEP reading holds W)",
  (p) => (p.sig === "bool" ? "bool properties take STEP only (KHR_animation_pointer README l.102)" : true), "STEP");
export const animCubic = animWriter("cubic", "CUBICSPLINE", "KHR_animation_pointer channel, CUBICSPLINE: keys 0, 0.5, 1.5 all W with tangents (m, -m) on [0.5, 1.5], a Hermite bump that reaches exactly V at t = 1; any reading that ignores the tangents stays on W",
  (p) => (p.sig === "bool" ? "bool properties take STEP only (KHR_animation_pointer README l.102)" : true), "LINEAR");
export const animSlerp = animWriter("slerp", "LINEAR", "KHR_animation_pointer channel on a node rotation, LINEAR (slerp): keys 0 W, 0.25 W, 1.25 slerp(W, V, 4/3), judged at t = 1 (u = 0.75: exactly V on the arc)",
  (p) => (nodeRotation(p) ? true : "slerp applies to quaternion rotations (node rotation) only"), "STEP");

export type { CellRecord, V };
