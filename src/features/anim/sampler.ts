/**
 * Animation_Sampler (animation.sampler): sampler / timeline corner cases, all as lockstep pairs (see ./common.ts).
 *
 * case=offset         keys at 1, 2, 4 s: before the first key the property holds the first key's value
 *                     (Specification.adoc "Applying Animation Data" l.3322-3335: first timestamp 10 s -> held from 0 to 10 s).
 * case=tail           keys at 0, 1.5, 2.5 s but the animation lasts 4 s (the X reference runs that long): the last key's value
 *                     is held from 2.5 to 4 s (l.3337-3340).
 * case=single         one key at 0.5 s: the value holds at every time, interpolation irrelevant (l.3140 note).
 * case=nonUniform     five keys at 0, 0.1, 0.2, 1.7, 2.0 s: segment lengths differ by 15x (t = (t_c - t_k) / t_d, l.3377).
 * case=sharedInput    translation and scale channels whose two samplers share ONE input accessor.
 * case=sharedSampler  one sampler drives two channels (the check plate is two half plates, both targeted by it).
 * case=multiAnim      a second animation (an unrelated decoration on a longer timeline) in the same asset; the lockstep
 *                     pair lives in animation 0, the one viewers play by default.
 * case=defaultInterp  `interpolation` omitted: LINEAR (l.3152-3154).
 * The animation timeline is 0 .. the largest input accessor max of the used samplers (l.3314-3320).
 * Times are all inside the timeline: a viewer is only asked for t <= duration.
 */
import { f32 } from "../../builder/bytes";
import { LAYER_DZ } from "../../cell/cell";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addChannel, addTrack, buildPair, getAnimation, PLATE_C, segmentTimes, type ChainNode, type Track, type V3 } from "./common";
import {
  CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, FIRST_CHANNEL_ONLY, FIRST_CHANNEL_PER_SAMPLER, LINEAR_AS_STEP, MISSING_AS_STEP,
  NOT_PLAYED, NO_CLAMP, REBASE_TIME, SINGLE_KEY_IGNORED, STEP_AS_LINEAR
} from "./mutants";
import { CHECK_TL, atlasMaterial, ATLAS_TL } from "../geom/common";

void f32; void LAYER_DZ;
const T3: V3[] = [[-0.2, -0.1, 0], [0.18, 0.12, 0], [0.02, -0.15, 0]];
const T3_TAN = { tanIn: [[0, 0, 0], [0.4, 0.2, 0], [0.2, 0.3, 0]], tanOut: [[0.1, 0.7, 0], [0.4, -0.6, 0], [0, 0, 0]] };
const S3: V3[] = [[0.85, 1.1, 1], [1.3, 0.85, 1], [0.95, 1.2, 1]];
const S3_TAN = { tanIn: [[0, 0, 0], [0.9, 0.2, 0], [0.9, -1.2, 0]], tanOut: [[0.9, -0.7, 0], [-0.5, 1.6, 0], [0, 0, 0]] };
const NU_TIMES = [0, 0.1, 0.2, 1.7, 2.0];
const NU_VALUES: V3[] = [[-0.2, -0.1, 0], [-0.17, -0.05, 0], [-0.1, 0, 0], [0.2, 0.12, 0], [0.05, -0.15, 0]];
const NU_TAN = {
  tanIn: [[0, 0, 0], [0.3, 0.3, 0], [0.5, 0.5, 0], [0.6, 0.4, 0], [0.4, -0.5, 0]],
  tanOut: [[0.3, 0.3, 0], [0.5, 0.5, 0], [0.7, 0.6, 0], [0.4, -0.7, 0], [0, 0, 0]]
};

interface Layout { keys: number[]; duration: number }
const LAYOUT: Record<string, Layout> = {
  offset: { keys: [1, 2, 4], duration: 4 },
  tail: { keys: [0, 1.5, 2.5], duration: 4 },
  single: { keys: [0.5], duration: 2 },
  nonUniform: { keys: NU_TIMES, duration: 2 },
  sharedInput: { keys: [0, 1, 3], duration: 3 },
  sharedSampler: { keys: [0, 1, 3], duration: 3 },
  multiAnim: { keys: [0, 1, 3], duration: 3 },
  defaultInterp: { keys: [0, 1, 3], duration: 3 }
};
const layout = (p: Params): Layout => LAYOUT[p.case as string];

function translation(p: Params): Track {
  const interp = p.interpolation as Track["interp"];
  const cubic = interp === "CUBICSPLINE";
  const L = layout(p);
  if (p.case === "single") return { path: "translation", interp, times: L.keys, values: [[0.1, -0.05, 0]] };
  if (p.case === "nonUniform") return { path: "translation", interp, times: L.keys, values: NU_VALUES, ...(cubic ? NU_TAN : {}) };
  return { path: "translation", interp, times: L.keys, values: T3, ...(cubic ? T3_TAN : {}), ...(p.case === "defaultInterp" ? { omitInterp: true } : {}) };
}

const isStep = (p: Params) => p.interpolation === "STEP" && p.case !== "single";
const isCubic = (p: Params) => p.interpolation === "CUBICSPLINE";

export const animationSampler: FeatureModule = registerFeature({
  id: "animation.sampler",
  group: "Animation_Sampler",
  summary:
    "Sampler and timeline corner cases: key times not starting at 0, holding the first / last key outside the key range, a single key, non-uniform key spacing, samplers sharing an input accessor, one sampler driving two channels, a second animation in the asset, omitted interpolation (LINEAR).",
  axes: [
    { name: "case", values: ["offset", "tail", "single", "nonUniform", "sharedInput", "sharedSampler", "multiAnim", "defaultInterp"] },
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] }
  ],
  valid: (p) => {
    if (p.case === "single" && p.interpolation === "CUBICSPLINE") return "CUBICSPLINE needs at least two keys";
    if (p.case === "defaultInterp" && p.interpolation !== "LINEAR") return "the default interpolation is LINEAR";
    return true;
  },
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=scale",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation",
    "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "behaviour.animation-time-clamping", "behaviour.animation-interpolation-math", "behaviour.animation-multiple-channels", "behaviour.animation-cubic-tangents"
  ],
  coverWhere: {
    "animation.channel.target.path=scale": { case: ["sharedInput"] },
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "animation.sampler.interpolation=CUBICSPLINE": { interpolation: ["CUBICSPLINE"] },
    "behaviour.animation-time-clamping": { case: ["offset", "tail", "single"] },
    "behaviour.animation-multiple-channels": { case: ["sharedInput", "sharedSampler", "multiAnim"] },
    "behaviour.animation-cubic-tangents": { interpolation: ["CUBICSPLINE"], case: ["nonUniform"] }
  },
  times: (p) => {
    const L = layout(p as Params);
    return segmentTimes(L.keys, L.duration, p.case === "nonUniform" ? [0.5, 0.9] : [0.3, 0.75]);
  },
  build(p, cell) {
    const doc = cell.scene.doc;
    const L = layout(p);
    const tr = translation(p);
    const leaf: ChainNode = { name: "leaf", tracks: [tr] };
    if (p.case === "sharedInput") {
      const cubic = p.interpolation === "CUBICSPLINE";
      leaf.tracks.push({ path: "scale", interp: p.interpolation as Track["interp"], times: L.keys, values: S3, ...(cubic ? S3_TAN : {}) });
    }
    let checkMesh: number | undefined;
    if (p.case === "sharedSampler") {
      // two half plates (overlapping by 2 * MARGIN in the middle) with the matching halves of the check tile
      const mat = atlasMaterial(cell, ATLAS_TL);
      const mid = (CHECK_TL.u[0] + CHECK_TL.u[1]) / 2;
      const h = PLATE_C[0] / 2;
      const ov = 0.01;
      const half = (name: string, u: [number, number], x0: number, x1: number) => {
        const pos = doc.addPositions([x0, -PLATE_C[1] / 2, 0, x1, -PLATE_C[1] / 2, 0, x1, PLATE_C[1] / 2, 0, x0, PLATE_C[1] / 2, 0], [x0, -PLATE_C[1] / 2, 0], [x1, PLATE_C[1] / 2, 0]);
        const uvs = [u[0], CHECK_TL.v[1], u[1], CHECK_TL.v[1], u[1], CHECK_TL.v[0], u[0], CHECK_TL.v[0]];
        return doc.push("meshes", {
          name,
          primitives: [{ attributes: { POSITION: pos, NORMAL: doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3"), TEXCOORD_0: doc.addTexCoords(uvs) }, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: mat, mode: 4 }]
        });
      };
      const uMidL = CHECK_TL.u[0] + ((CHECK_TL.u[1] - CHECK_TL.u[0]) * (h + ov)) / PLATE_C[0];
      const uMidR = CHECK_TL.u[0] + ((CHECK_TL.u[1] - CHECK_TL.u[0]) * (h - ov)) / PLATE_C[0];
      checkMesh = half("check.plate.l", [CHECK_TL.u[0], uMidL], -h, ov);
      (leaf as ChainNode & { right?: number }).right = half("check.plate.r", [uMidR, CHECK_TL.u[1]], -ov, h);
      void mid;
    }
    const { check } = buildPair(cell, { chain: [leaf], checkMesh, duration: L.duration, times: this.times!(p) });
    if (p.case === "sharedSampler") {
      const anim = getAnimation(doc);
      const left = check[0];
      const sampler = anim.channels.find((c: any) => c.target.node === left).sampler; // eslint-disable-line @typescript-eslint/no-explicit-any
      const right = doc.push("nodes", { name: "check.anim.r", mesh: (leaf as any).right, translation: doc.json.nodes[left].translation }); // eslint-disable-line @typescript-eslint/no-explicit-any
      const holder = doc.json.nodes.findIndex((n: any) => n.children?.includes(left)); // eslint-disable-line @typescript-eslint/no-explicit-any
      doc.json.nodes[holder].children.push(right);
      addChannel(anim, sampler, right, "translation");
    }
    if (p.case === "multiAnim") {
      // an unrelated decoration, animated by a second animation on a longer timeline, in the cell's bottom strip
      const mat = cell.scene.material({ name: "deco", baseColorFactor: [0.15, 0.15, 0.15, 1] });
      const mesh = cell.scene.quadMesh("deco", 0.08, 0.08, mat);
      const node = cell.scene.node({ name: "deco", mesh, translation: [-0.4, -0.43, 0.05] });
      cell.addChild(node);
      addTrack(doc, getAnimation(doc, 1), node, { path: "translation", interp: "LINEAR", times: [0, 2.5, 5], values: [[-0.4, -0.43, 0.05], [0.4, -0.43, 0.05], [-0.4, -0.43, 0.05]] });
    }
  },
  mutants: [
    STEP_AS_LINEAR(isStep),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR" && p.case !== "defaultInterp" && p.case !== "single"),
    MISSING_AS_STEP((p) => p.case === "defaultInterp"),
    CUBIC_AS_LINEAR(isCubic),
    CUBIC_ZERO_TANGENTS(isCubic),
    CUBIC_UNSCALED(isCubic),
    NO_CLAMP((p) => p.case === "offset" || p.case === "tail" || p.case === "single"),
    REBASE_TIME((p) => p.case === "offset"),
    SINGLE_KEY_IGNORED((p) => p.case === "single"),
    FIRST_CHANNEL_ONLY((p) => p.case === "sharedInput"),
    FIRST_CHANNEL_PER_SAMPLER((p) => p.case === "sharedSampler"),
    NOT_PLAYED()
  ]
});
