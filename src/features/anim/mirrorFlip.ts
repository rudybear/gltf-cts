/**
 * Animation_MirrorFlip (animation.mirrorFlip): the winding follows the sign of the CURRENT global determinant, also when an animation flips it
 * (gap-audit row G19b, Specification.adoc l.2205-2208, animated scale l.993). A STEP scale channel switches a node between (1,1,1) and (-1,1,1).
 *
 * The check plate is a SINGLE-SIDED, counter-clockwise quad that is symmetric about the node's x = 0, so it covers the same red X in both states:
 * mirrored geometry plus the reversed winding rule cancel, the plate is front-facing in BOTH states and never inside-out. A viewer that evaluates the
 * determinant once at load (or caches it with the node's rest transform) culls the plate in the other state and the static red X shows. The mirrored
 * glyph is judged with its sample points mirrored (anim/common.ts `frame`), so a check that appears flipped passes and a missing plate fails.
 * Keys 0 / 1 / 2 s (STEP), duration 3 s; the rest scale is the state at time 0.
 *   start  plain     rest scale (1,1,1): flips to (-1,1,1) in [1, 2)
 *   start  mirrored  rest scale (-1,1,1): flips to (1,1,1) in [1, 2) (a viewer that read the determinant of the REST pose gets the first state right only)
 * The judged times are those of segmentTimes: inside both states and at the start.
 */
import { translation } from "../../oracle/mat4";
import type { SamplePoint, TimedFrame } from "../../oracle/types";
import { geomImage, NEAREST_CLAMP } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { addTrack, CHECK_ANIM_Z, frame, getAnimation, plateMesh, segmentTimes, X_Z } from "./common";
import { animMutant, Bin, NOT_PLAYED } from "./mutants";

void geomImage;
void NEAREST_CLAMP;
const KEYS = [0, 1, 2];
const DURATION = 3;
const PLAIN = [1, 1, 1];
const MIRROR = [-1, 1, 1];
const startMirrored = (p: Params) => p.start === "mirrored";
/** Is the node mirrored at time t? */
export const mirroredAt = (p: Params, t: number): boolean => startMirrored(p) !== (t >= 1 && t < 2);

/** The frame of the plate at time t: the stroke sample of a mirrored plate sits at 1 - s. */
function mirroredFrame(f: TimedFrame, mirrored: boolean): TimedFrame {
  return mirrored ? { ...f, samplePoints: (f.samplePoints as SamplePoint[]).map((s) => ({ ...s, s: Math.round((1 - s.s) * 1e6) / 1e6 })) } : f;
}

export const animationMirrorFlip: FeatureModule = registerFeature({
  id: "animation.mirrorFlip",
  group: "Animation_MirrorFlip",
  summary: "A STEP scale channel flips a node between (1,1,1) and (-1,1,1): the single-sided plate stays front-facing in both states (the determinant rule is re-evaluated every frame).",
  axes: [{ name: "start", values: ["plain", "mirrored"] }],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path", "animation.channel.target.path=scale",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation", "animation.sampler.interpolation=STEP", "node.scale",
    "behaviour.negative-determinant-winding", "behaviour.negative-determinant-animated"
  ],
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const anim = getAnimation(doc);
    const plate = doc.push("nodes", { name: "check.anim", mesh: plateMesh(cell, "check") });
    const flip = doc.push("nodes", { name: "mirror.node", translation: [0, 0, CHECK_ANIM_Z], scale: startMirrored(p) ? MIRROR : PLAIN, children: [plate] });
    cell.addChild(flip);
    const a = startMirrored(p) ? MIRROR : PLAIN;
    const b = startMirrored(p) ? PLAIN : MIRROR;
    addTrack(doc, anim, flip, { path: "scale", interp: "STEP", times: KEYS, values: [a, b, a] });
    cell.addChild(doc.push("nodes", { name: "x.anim", mesh: plateMesh(cell, "x"), translation: [0, 0, X_Z] }));
    const frames = this.times!(p).map((t) => mirroredFrame(frame(cell, translation([0, 0, 0]), t), mirroredAt(p, t)));
    cell.addMarker({ id: "check", oracle: "occlude", box: frames[0].box, expected: "green", samplePoints: frames[0].samplePoints, timed: frames });
  },
  mutants: [
    animMutant({
      id: "determinant-frozen-at-load",
      description: "Viewer evaluates the determinant once at load and keeps its winding rule while the scale animation flips the node: the plate is culled in the other state (modelled by scaling the plate to nothing there)",
      effective: () => true,
      rewrite: (j) => {
        const s = j.animations[0].samplers[0];
        const bin = new Bin(j);
        bin.write(s.output, [...(j.nodes.find((n: any) => n.name === "mirror.node").scale), 0, 0, 0, ...j.nodes.find((n: any) => n.name === "mirror.node").scale]); // eslint-disable-line @typescript-eslint/no-explicit-any
        bin.commit();
      }
    }),
    NOT_PLAYED()
  ]
});
