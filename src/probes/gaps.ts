/**
 * Mutable Object Model templates that have no probe yet, each with the reason: the to-do list of the probe-completion phase (docs/plans/property-writer-matrix.md, P2).
 * tests/probes.test.ts fails when a mutable template is neither probed nor listed here, and when a listed template gains a probe (delete the entry then).
 */
const PAIR = "only a reference/test swatch pair (interactivity pairTables, weak) and an animation_pointer cell with its own staging; no writer-neutral probe";
const NODE = "node cells (interactivity ptr/nodes.ts, khr.animationPointer.node) with their own staging; no writer-neutral probe";
const CAMERA = "camera cell (interactivity ptr/cameras.ts); the property changes the whole view, so the probe must be `solo`";
export const PROBE_GAPS: Record<string, string> = {
  "/cameras/{}/orthographic/xmag": CAMERA,
  "/cameras/{}/orthographic/ymag": CAMERA,
  "/cameras/{}/orthographic/zfar": CAMERA,
  "/cameras/{}/orthographic/znear": CAMERA,
  "/cameras/{}/perspective/aspectRatio": CAMERA,
  "/cameras/{}/perspective/yfov": CAMERA,
  "/cameras/{}/perspective/zfar": CAMERA,
  "/cameras/{}/perspective/znear": CAMERA,
  "/materials/{}/alphaCutoff": PAIR,
  "/materials/{}/emissiveFactor": PAIR,
  "/materials/{}/pbrMetallicRoughness/baseColorFactor": PAIR,
  "/materials/{}/extensions/KHR_materials_dispersion/dispersion": "dispersion only adds colour fringes at the silhouette of a refracting volume: no binary green / not-green design known",
  "/nodes/{}/extensions/KHR_node_hoverability/hoverable": "needs pointer hover input, not a still render",
  "/nodes/{}/extensions/KHR_node_selectability/selectable": "needs pointer selection input (interactivity events cells use the scripted-input harness)",
  "/nodes/{}/extensions/KHR_node_visibility/visible": NODE,
  "/nodes/{}/rotation": NODE,
  "/nodes/{}/scale": NODE,
  "/nodes/{}/translation": NODE,
  "/nodes/{}/weights": NODE,
  "/nodes/{}/weights/[]": NODE
};
