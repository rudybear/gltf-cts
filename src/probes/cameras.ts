/**
 * Camera probes: every probe changes the WHOLE view, so each is `solo` (an asset of its own, rendered THROUGH glTF camera 0 at a 300 x 300 viewport, `Probe.view`).
 * The camera sits at the origin looking down -Z; the scenery is authored in view space for the CORRECT camera (the target value V), as in the camera.* modules:
 * a plate that fills the frame edge to edge at its depth. The decoy W is a camera for which the plate no longer fills the frame, or does not reach it.
 * Furnace staging (emissive green plates, matte red ones). The marker is the whole screen, eight sample points around its middle (the centre is excluded: it is green
 * for a wider view too).
 *
 *   perspective yfov     V 0.9 rad (plate at depth 5 spans NDC +-1), W 1.6 rad: the plate spans NDC +-0.48, a red backdrop (depth 8) shows around it
 *   orthographic xmag    V 2 (plate spans NDC x +-1), W 4: the plate spans x +-0.52, red at the sides;   ymag the same for the vertical extent
 *   znear (both)         a RED plate at depth 1 in front of the green one (depth 5): znear 2 clips the red plate (green), znear 0.5 does not (red)
 *   zfar (both)          a green plate in the middle (depth 5), a RED backdrop at depth 30: zfar 10 clips the backdrop (V: the background shows, nothing red), zfar 100 does not (W: red).
 *                        A far plane can only REMOVE what is far away, never put red over green, so the clipped state cannot be green everywhere: the ring around the plate is a
 *                        `forbidRed` marker (as in camera.clipping) next to a green marker on the plate
 *   perspective aspectRatio  V 1 (= the square viewport, plate fills the frame), W 3: the view is three times as wide, red backdrop at the sides. SPEC LATITUDE (Specification.adoc l.3070):
 *                        a camera aspect ratio that differs from the viewport's may be adapted by the viewer in any way (stretch, letterbox, crop) or ignored, so only the REAL
 *                        render (V = the viewport's ratio, no adaptation) is unambiguous. The decoy W shows red on a viewer that stretches (three.js) or letterboxes (Sample Renderer),
 *                        and looks like V on a viewer that always uses the viewport's ratio (Babylon.js): there the set-ignored mutant is not distinguishable (expected-failures.json).
 *                        orthographic xmag / ymag have the same latitude (their ratio xmag / ymag changes with W): the same three viewers show a non-green W (stretched, letterboxed).
 */
import { materialQuadNode, type MatSpec } from "../cell/materialQuad";
import { cameraJson, halfExtents, type CameraSpec, type Viewport } from "../features/camera/common";
import { note, staged } from "./kit";
import type { Placement, Probe, ProbeStage, V } from "./types";

const VIEW: Viewport = { width: 300, height: 300 };
const PAD = 1.04;
const RING = [[0.1, 0.1], [0.5, 0.1], [0.9, 0.1], [0.1, 0.5], [0.9, 0.5], [0.1, 0.9], [0.5, 0.9], [0.9, 0.9]].map(([s, t]) => ({ s, t }));
const GREEN: MatSpec = { name: "view.green", baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0, 0.8, 0.1] };
const RED: MatSpec = { name: "view.red", baseColorFactor: [0.8, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 };

const persp = (yfov = 0.9, znear = 0.5, zfar = 100, aspect?: number): CameraSpec => ({ type: "perspective", yfov, znear, zfar, ...(aspect !== undefined ? { aspect } : {}) });
const ortho = (xmag = 2, ymag = 2, znear = 0.5, zfar = 100): CameraSpec => ({ type: "orthographic", xmag, ymag, znear, zfar });

interface Plate { depth: number; colour: "green" | "red"; /** half extent multiplier of the correct view's frame (default: edge to edge plus a hair) */ scale?: number }
interface CamProbe {
  /** Second marker: nothing red may show at the ring (a red backdrop the correct camera clips). */
  clipped?: true;
  /** Object Model property, relative to the camera: `perspective/yfov`. */
  prop: string;
  label: string[];
  what: string;
  V: number;
  W: number;
  /** The camera the property belongs to, authored with value `v`. */
  camera(v: number): CameraSpec;
  /** The CORRECT camera (V) and its scenery. */
  plates: Plate[];
}

/** The probe's camera, its node and the view-space plates; returns the pointer. */
function placeCamera(st: ProbeStage, d: CamProbe, w: number): Placement {
  const correct = d.camera(d.V);
  const cam = st.doc.push("cameras", cameraJson(d.camera(w), `camera.${st.index}`)) as number;
  st.addNode({ name: `camera.node.${st.index}`, camera: cam });
  d.plates.forEach((p, k) => {
    const [hx, hy] = halfExtents(correct, VIEW, p.depth);
    const f = p.scale ?? PAD;
    const mat = { ...(p.colour === "green" ? GREEN : RED), name: `view.${p.colour}.${st.index}.${k}` };
    const q = materialQuadNode(st.scene, { name: `view.plate.${p.colour}.${st.index}.${k}`, center: [0, 0], size: [Math.round(2 * hx * f * 1e6) / 1e6, Math.round(2 * hy * f * 1e6) / 1e6], layer: 0, material: mat });
    st.doc.json.nodes[q].translation = [0, 0, -p.depth];
    st.cell.addChild(q);
  });
  const full = { x0: 0, y0: 0, x1: 1, y1: 1 };
  // zfar probes: the green plate fills the middle, a red backdrop beyond V's far plane fills the rest: the ring is judged by `forbidRed`
  return {
    pointer: `/cameras/${cam}/${d.prop}`,
    markers: d.clipped
      ? [{ screenBox: { x0: 0.3, y0: 0.3, x1: 0.7, y1: 0.7 } }, { screenBox: full, samplePoints: RING, forbidRed: true }]
      : [{ screenBox: full, samplePoints: RING }]
  };
}

const BACKDROP: Plate = { depth: 8, colour: "red", scale: 40 };
const CLIP_NEAR: Plate[] = [{ depth: 1, colour: "red" }, { depth: 5, colour: "green" }];
const FAR_BACKDROP: Plate[] = [{ depth: 5, colour: "green", scale: 0.5 }, { depth: 30, colour: "red", scale: 40 }];
const DEFS: CamProbe[] = [
  { prop: "perspective/yfov", label: ["perspective yfov", "1.6 -> 0.9"], V: 0.9, W: 1.6, camera: (v) => persp(v), plates: [{ depth: 5, colour: "green" }, BACKDROP],
    what: "A green plate at depth 5 fills the frame of a camera with yfov 0.9; a yfov of 1.6 sees far beyond it: the red backdrop shows around the plate." },
  { prop: "perspective/aspectRatio", label: ["perspective aspect", "3 -> 1"], V: 1, W: 3, camera: (v) => persp(0.9, 0.5, 100, v), plates: [{ depth: 5, colour: "green" }, BACKDROP],
    what: "The viewport is square: aspectRatio 1 matches it and the green plate fills the frame; aspectRatio 3 makes the view three times as wide, a viewer that applies it (stretching or letterboxing the view) shows the red backdrop at the sides. A viewer that ignores aspectRatio and always uses the viewport's ratio is allowed to (Specification.adoc l.3070) and renders both values alike." },
  { prop: "perspective/znear", label: ["perspective znear", "0.5 -> 2"], V: 2, W: 0.5, camera: (v) => persp(0.9, v), plates: CLIP_NEAR,
    what: "A red plate at depth 1 in front of a green one at depth 5: znear 2 clips the red plate (green), znear 0.5 keeps it (red)." },
  { prop: "perspective/zfar", label: ["perspective zfar", "100 -> 10"], V: 10, W: 100, clipped: true, camera: (v) => persp(0.9, 0.5, v), plates: FAR_BACKDROP,
    what: "A green plate fills the middle at depth 5, a red backdrop at depth 30 fills the rest: zfar 10 clips the backdrop (the background shows, no red), zfar 100 keeps it (red)." },
  { prop: "orthographic/xmag", label: ["ortho xmag", "4 -> 2"], V: 2, W: 4, camera: (v) => ortho(v, 2), plates: [{ depth: 5, colour: "green" }, BACKDROP],
    what: "A green plate fills the frame of a camera with xmag 2 and ymag 2; xmag 4 sees twice the width: the red backdrop shows at the sides." },
  { prop: "orthographic/ymag", label: ["ortho ymag", "4 -> 2"], V: 2, W: 4, camera: (v) => ortho(2, v), plates: [{ depth: 5, colour: "green" }, BACKDROP],
    what: "A green plate fills the frame of a camera with xmag 2 and ymag 2; ymag 4 sees twice the height: the red backdrop shows above and below." },
  { prop: "orthographic/znear", label: ["ortho znear", "0.5 -> 2"], V: 2, W: 0.5, camera: (v) => ortho(2, 2, v), plates: CLIP_NEAR,
    what: "A red plate at depth 1 in front of a green one at depth 5: znear 2 clips the red plate (green), znear 0.5 keeps it (red)." },
  { prop: "orthographic/zfar", label: ["ortho zfar", "100 -> 10"], V: 10, W: 100, clipped: true, camera: (v) => ortho(2, 2, 0.5, v), plates: FAR_BACKDROP,
    what: "A green plate fills the middle at depth 5, a red backdrop at depth 30 fills the rest: zfar 10 clips the backdrop (the background shows, no red), zfar 100 keeps it (red)." }
];

export const cameraGates = (): Probe[] => staged("furnace", DEFS.map((d): Omit<Probe, "lighting"> => {
  const tmpl = `/cameras/{}/${d.prop}`;
  return {
    id: tmpl, tmpl, label: d.label, spec: note(tmpl, `Viewed through the asset's camera at 300 x 300. ${d.what}`), path: d.prop.split("/"), sig: "float", V: d.V as V, W: d.W as V, uses: [],
    solo: true, view: VIEW, place: (st, w) => placeCamera(st, d, w as number)
  };
}));
