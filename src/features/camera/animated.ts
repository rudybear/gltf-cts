/**
 * Camera_Animated (camera.animated): the view matrix follows the camera node's GLOBAL transform at every instant, also when that node (or an ancestor) is animated
 * (Specification.adoc "Cameras", l.3005-3018: the view matrix is derived from the rotation and translation of the node's global matrix). Audit row G65.
 *
 * Lockstep oracle expressed in VIEW SPACE (src/features/anim/common.ts): the camera node is driven by the TEST channels (CUBICSPLINE translation / LINEAR rotation /
 * an animated parent plus an animated child); the pieces of the camera peephole (✓ grid, red backdrop, red wall: src/features/camera/common.ts) hang under a node whose
 * pose follows a dense LINEAR reference (30 Hz resampled from the spec evaluator, the camera's global rotation + translation). A correct viewer renders them screen-fixed
 * at every instant: the ✓ tiles fill the frame, green everywhere. Any wrong interpolation, a camera that ignores its animation (or its parent's), or a view matrix taken
 * once at load moves the camera against the pieces: frame bands and strokes leave their sample points, red backdrop / wall appear. The camera's REST pose is displaced
 * from the pose at t = 0 (as in the node lockstep cells), so a viewer that does not animate also shows red.
 *
 * channel=translation  CUBICSPLINE translation (keys 0, 1, 3 s) of the camera node
 * channel=rotation     LINEAR rotation (slerp) of the camera node
 * channel=hierarchy    the camera is the child of an animated parent: the parent turns (LINEAR rotation), the child moves (LINEAR translation); global = parent * child
 * Negative / zero scale above a camera stays untested (undefined, Sample-Assets #283 (c)).
 */
import { addTrack, getAnimation, quatZX, refTimes, segmentTimes, snapshot, type Track, type V3, type V4 } from "../anim/common";
import { CUBIC_AS_LINEAR, CUBIC_ZERO_TANGENTS, LINEAR_AS_STEP, NOT_PLAYED, animMutant } from "../anim/mutants";
import { matrixToQuat, nodeWorldAt } from "../../oracle/animation";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { buildView, checkGrid, dropCellDecor, qAxis, qMul, VIEWPORTS, type CameraSpec } from "./common";

const VP = VIEWPORTS.square;
const CAMERA: CameraSpec = { type: "perspective", yfov: 0.9, znear: 0.5, zfar: 100 };
const KEYS = [0, 1, 3];
const DURATION = 3;
const T_VALUES: V3[] = [[0, 0, 0], [0.35, -0.2, 0.3], [-0.25, 0.2, 0.1]];
const T_TAN = { tanIn: [[0, 0, 0], [0.3, 0.2, -0.1], [0.2, -0.1, 0.1]], tanOut: [[0.3, -0.2, 0.3], [-0.3, 0.3, -0.2], [0, 0, 0]] };
const R_VALUES: V4[] = [quatZX(0, 0), quatZX(20, 8), quatZX(-10, 3)].map((q) => q as V4);
const T_CHILD: V3[] = [[0, 0, 0], [0.2, 0.1, 0.2], [-0.15, 0, 0.1]];

const channel = (p: Params) => String(p.channel);

const tracksOf = (p: Params): { node: number; tracks: Track[] }[] => {
  const c = channel(p);
  if (c === "translation") return [{ node: 0, tracks: [{ path: "translation", interp: "CUBICSPLINE", times: KEYS, values: T_VALUES, ...T_TAN }] }];
  if (c === "rotation") return [{ node: 0, tracks: [{ path: "rotation", interp: "LINEAR", times: KEYS, values: R_VALUES }] }];
  return [
    { node: 0, tracks: [{ path: "rotation", interp: "LINEAR", times: KEYS, values: R_VALUES }] },
    { node: 1, tracks: [{ path: "translation", interp: "LINEAR", times: KEYS, values: T_CHILD }] }
  ];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
const camNodes = (j: GltfJson): number[] => (j.nodes as any[]).map((n, i) => (/^cam\.p\d$/.test(n.name ?? "") ? i : -1)).filter((i) => i >= 0);

export const cameraAnimated: FeatureModule = registerFeature({
  id: "camera.animated",
  group: "Camera_Animated",
  summary:
    "Animated camera node: CUBICSPLINE translation, LINEAR rotation, and an animated parent + child; the view follows the node's global transform at every instant. Lockstep oracle in view space: the peephole pieces follow a dense reference of the camera's pose, so a correct view is screen-fixed. VIEW THROUGH glTF camera 0 (manifest `assetCamera`).",
  axes: [{ name: "channel", values: ["translation", "rotation", "hierarchy"] }],
  oracle: "occlude",
  sheet: false,
  covers: [
    "node.camera", "camera.type=perspective", "behaviour.camera-projection", "behaviour.camera-view-matrix", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=translation", "animation.channel.target.path=rotation", "behaviour.animation-interpolation-math", "behaviour.animation-hierarchy", "behaviour.camera-view-follows-animation"
  ],
  coverWhere: {
    "animation.channel.target.path=translation": { channel: ["translation", "hierarchy"] },
    "animation.channel.target.path=rotation": { channel: ["rotation", "hierarchy"] },
    "behaviour.animation-hierarchy": { channel: ["hierarchy"] }
  },
  camera: () => ({ assetCamera: 0, viewport: VP }),
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const hierarchy = channel(p) === "hierarchy";
    doc.push("cameras", { name: "camera-0", type: "perspective", perspective: { yfov: CAMERA.type === "perspective" ? CAMERA.yfov : 0, znear: 0.5, zfar: 100 } });
    buildView(cell, { camera: CAMERA, cameraIndex: 0, rig: { chain: hierarchy ? [{}, {}] : [{}] }, vp: VP, tiles: checkGrid(VP, [2, 5, 12, 30]), backdropDepth: 60, rearWall: true });
    const nodes = camNodes(doc.json);
    const content = (doc.json.nodes as any[]).findIndex((n) => n.name === "view.content");
    const anim = getAnimation(doc, 0);
    const tested = tracksOf(p).map(({ node, tracks }) => ({ node: nodes[node], tracks }));
    for (const t of tested) for (const tr of t.tracks) addTrack(doc, anim, t.node, tr);
    // the dense reference: the camera's global rotation + translation, resampled from the spec evaluator
    const snap = snapshot(doc);
    const camera = nodes[nodes.length - 1];
    const pose = (t: number) => nodeWorldAt(snap.json, snap.read, camera, t);
    const times = refTimes(DURATION, tested.flatMap((t) => t.tracks));
    const poses = times.map(pose);
    const q = (m: number[]) => matrixToQuat(m);
    let prev: number[] | undefined;
    const rot = poses.map((m) => {
      let r = q(m);
      if (prev && r.reduce((s, x, i) => s + x * prev![i], 0) < 0) r = r.map((x) => -x);
      prev = r;
      return r;
    });
    const p0 = poses[0];
    const root = doc.json.nodes[content] as any;
    delete root.matrix;
    root.translation = [p0[12], p0[13], p0[14]].map((x) => Math.round(x * 1e9) / 1e9);
    root.rotation = rot[0].map((x) => Math.round(x * 1e9) / 1e9);
    addTrack(doc, anim, content, { path: "translation", interp: "LINEAR", times, values: poses.map((m) => [m[12], m[13], m[14]]) });
    addTrack(doc, anim, content, { path: "rotation", interp: "LINEAR", times, values: rot });
    // the camera's rest pose is displaced from its pose at t = 0: a viewer that does not animate sees the pieces off screen
    for (const t of tested)
      for (const tr of t.tracks) {
        const n = doc.json.nodes[t.node];
        if (tr.path === "translation") n.translation = [tr.values[0][0] + 0.5, tr.values[0][1], tr.values[0][2]];
        else n.rotation = qMul(qAxis("z", 50), tr.values[0] as V4);
      }
  },
  finalize: (_p, doc) => dropCellDecor(doc),
  mutants: [
    animMutant({
      id: "camera-animation-ignored",
      description: "Viewer ignores animation channels that target the camera node or its ancestors: the camera stays at its rest pose while the pieces keep moving",
      effective: () => true,
      rewrite: (j) => (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => !camNodes(j).includes(c.target.node))))
    }),
    animMutant({
      id: "parent-channel-ignored",
      description: "Viewer drops the animation of the camera node's parent (the camera moves, the parent stays at its rest pose)",
      effective: (p) => channel(p) === "hierarchy",
      rewrite: (j) => {
        if (camNodes(j).length < 2) return;
        const first = camNodes(j)[0];
        (j.animations ?? []).forEach((a: any) => (a.channels = a.channels.filter((c: any) => c.target.node !== first)));
      }
    }),
    LINEAR_AS_STEP((p) => channel(p) !== "translation"),
    CUBIC_AS_LINEAR((p) => channel(p) === "translation"),
    CUBIC_ZERO_TANGENTS((p) => channel(p) === "translation"),
    NOT_PLAYED()
  ]
});
