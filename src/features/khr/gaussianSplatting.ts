/**
 * KHR_gaussian_splatting (ext.gaussianSplatting). Spec: gltf/extensions/2.0/Khronos/KHR_gaussian_splatting/README.md
 *   l.29      status: Complete, Ratified
 *   l.43-54   mesh.primitive extension: kernel (required, "ellipse"), colorSpace (required), projection (default "perspective"), sortingMethod (default "cameraDistance")
 *   l.72-75   colorSpace values srgb_rec709_display, lin_rec709_display
 *   l.102-107 mode MUST be POINTS; the primitive's material MUST be ignored for splat rendering; without support the data is a point cloud (core fallback)
 *   l.117     the camera SHOULD be perspective, splat rendering with other projections is undefined => this module renders through a glTF PERSPECTIVE camera
 *   l.123-132 attributes: POSITION, KHR_gaussian_splatting:ROTATION (f32 / snorm8 / snorm16), SCALE (f32 / uint8 / unorm8 / uint16 / unorm16), OPACITY (f32 / unorm8 / unorm16),
 *             SH_DEGREE_0_COEF_0 (VEC3 f32, required)
 *   l.136-145 scale = spread along local axes (linear), rotation = unit quaternion (glTF order), opacity in [0, 1]
 *   l.186-203 covariance = M C C^T M^T, C = R(q) S
 *   l.238-250 front-to-back alpha compositing, alpha_i = opacity * G(x), splats sorted back-to-front by camera distance
 *   l.285-296 diffuse colour = SH_0 * 0.2820947917738781 + 0.5; negative c_i clamped to zero (l.248)
 *   l.385-390 COLOR_0 may carry the diffuse colour for the point-cloud fallback
 *
 * Support in the three engines of this suite (grep of the shipped sources): three.js r180 GLTFLoader: none (the primitive loads as a THREE.Points cloud = the core
 * fallback); Babylon.js 9.38 loaders: KHR_gaussian_splatting (+ _compression_spz) loader present; Khronos Sample Renderer 1.2.0: KHR_gaussian_splatting present.
 * The Khronos validator does not know the extension (UNSUPPORTED_EXTENSION info only, allowed in tests/validator.test.ts).
 *
 * Design (occlude family, self-verifying where the engine implements splats): a SQUARE perspective camera (glTF camera 0, manifest assetCamera, 300x300) looks at
 * a splat field in the z = 0 plane; BEHIND it (z = -0.1) is a small red plate (0.5 x 0.5, the core-fallback fail signal). The splat field is larger than the plate
 * and opaque enough that a viewer that renders the splats hides the plate completely under green; a viewer that renders the primitive as a core POINTS cloud
 * (1 px points, no splats) shows the red plate. Sample points are placed where coverage is weakest (between splat centres). Four decoy splats (sigma 0.12) with opacity 0 and
 * a RED colour sit in front: a viewer that ignores OPACITY paints red over the green. COLOR_0 (the spec's fallback colour) is red too.
 * Axes: splats (grid: 6x6 isotropic ellipsoids, identity rotation; bars: a 3 x 8 lattice of ellipsoids (sigma 0.065 x 0.16) whose LONG local axis is Y, rotated
 * 90 degrees about Z into horizontal bars; a viewer that ignores ROTATION shows upright bars with gaps between the columns) x storage (float32; normalized: ROTATION snorm16, SCALE unorm8, OPACITY
 * unorm8 with 4-byte aligned elements) x colorSpace (srgb_rec709_display / lin_rec709_display) x properties (projection + sortingMethod explicit / omitted
 * defaults). 16 cells, no sheet (a sheet would need one camera per cell).
 * Oracle: occlude with screenBox + sample points (green = splat colour reconstructed from SH_0, plate hidden). The CPU model `simulate` (below) evaluates the
 * covariance / alpha-compositing equations of the spec at the sample points. WEAK parts: (1) a sample-point test cannot see the exact kernel shape, only that coverage
 * is high; (2) the colour-space property cannot be distinguished by the green classification (both give a green); (3) SH degrees > 0 are not tested (implementations
 * may ignore them, l.225).
 * Mutants (JSON rewrites that bake what the wrong viewer shows into the buffers): ignores-extension (core POINTS fallback), ignores-opacity, ignores-rotation,
 * scale-halved (a 1.5 sigma kernel: gaps between splats), colour-from-color0 (COLOR_0 used instead of SH), sh-bias-missing (the +0.5 bias omitted: dark colour),
 * rotation-wxyz, scale-as-variance, material-applied (the splat primitive's red material multiplies the colour).
 * More splat designs (axis `splats`, float32 storage, one cell each; `colourspace` one per colour space):
 *   layered      a 6 x 6 GREEN grid at z = +0.03 listed BEFORE a 6 x 6 RED grid at z = -0.03, both opaque: sorting by camera distance paints the red first and the green
 *                over it (a viewer drawing in index order or sorting the wrong way shows red). Staging `asset` (no scene light): splat colours are display-referred and
 *                unlit, a viewer that shades splats with scene lighting gets black. Mutants: sort-inverted, additive-blend (colours add up instead of alpha compositing),
 *                scene-lit (black)
 *   negative     a green back grid under a front grid of 25 % opaque splats (overlapping into a veil) whose colour has a NEGATIVE green component (reconstructed -1.5): clamped to 0 the front is a dark veil over the
 *                green; unclamped it would cancel the green below (mutant negative-subtracts: the veil is opaque black)
 *   colourspace  a grid whose colour is the display value (0.4, 0.75, 0.4) in srgb_rec709_display (green), or the LINEAR value (0, 0.12, 0.02) in lin_rec709_display, which only
 *                the sRGB conversion of the blended result turns into green (97, 38); unconverted it is dark. Mutant colourspace-swapped (the two values read the other way round)
 */
import { dataUri, fromDataUri } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import type { Colour, MarkerMeta, SamplePoint } from "../../oracle/types";
import { classifyColour } from "../../raster/markers";
import { dropCellDecor, cameraJson, RED_FACTOR } from "../camera/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";

export const EXT = "KHR_gaussian_splatting";
const SH0 = 0.2820947917738781;
const VIEWPORT = { width: 300, height: 300 };
const CAM_Z = 3;
const YFOV = 0.33;
const HALF = Math.tan(YFOV / 2) * CAM_Z; // half extent of the view at the splat plane (z = 0)
const PLATE = 0.5;
const PLATE_Z = -0.1;
const REGION = 0.3; // marker region (world units, half extent) at z = 0
const RED_RGB: V3 = [205 / 255, 30 / 255, 30 / 255];
// dark enough that omitting the +0.5 bias (colour = coefficient * 0.282, clamped at 0) gives black in every colour space
const GREEN_RGB: V3 = [0, 0.45, 0.1];
type V3 = [number, number, number];

interface Splat { pos: V3; q: [number, number, number, number]; s: V3; o: number; rgb: V3; decoy?: true; layer?: "front" | "back" }
type Cs = "srgb_rec709_display" | "lin_rec709_display";
const SRGB_GREEN: V3 = [0.4, 0.75, 0.4]; // (102, 191, 102): green; converted as if it were linear (170, 224, 170): not green
const LIN_GREEN: V3 = [0, 0.12, 0.02]; // linear: converted (0, 97, 38) green; unconverted (0, 31, 5): dark
const NEG_BACK: V3 = [0, 0.9, 0.1];
const NEG_FRONT: V3 = [0, -1.5, 0];
const srgbEncode = (v: number): number => { const c = Math.max(0, Math.min(1, v)); return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; };

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const snorm16 = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * 32767);
const unorm8 = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);

/** The splats as authored (before storage quantisation). */
function grid(z: number, o: number, rgb: V3, layer?: "front" | "back"): Splat[] {
  const out: Splat[] = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) out.push({ pos: [r6(-0.4 + 0.16 * i), r6(-0.4 + 0.16 * j), z], q: [0, 0, 0, 1], s: [0.12, 0.12, 0.05], o, rgb, ...(layer ? { layer } : {}) });
  return out;
}
function authored(kind: string, cs: string = "srgb_rec709_display"): Splat[] {
  const out: Splat[] = [];
  if (kind === "grid") out.push(...grid(0, 1, GREEN_RGB));
  else if (kind === "layered") out.push(...grid(0.03, 1, GREEN_RGB, "front"), ...grid(-0.03, 1, RED_RGB, "back"));
  else if (kind === "negative") out.push(...grid(0.03, 0.25, NEG_FRONT, "front"), ...grid(-0.03, 1, NEG_BACK, "back"));
  else if (kind === "colourspace") out.push(...grid(0, 1, cs === "lin_rec709_display" ? LIN_GREEN : SRGB_GREEN));
  else {
    const h = Math.SQRT1_2;
    // a lattice of horizontal bars (3 columns 0.25 apart, 8 rows 0.08 apart). Sigma 0.16 x 0.065: the Sample Renderer drops splats whose 3 sigma extent is wider than about
    // half the 300 px viewport (found by bisection: sigma 0.16 renders, 0.2 does not), so the long axis stays below that. Without ROTATION the bars stand upright: the columns
    // then leave 0.25 wide gaps between them (3 sigma of the short axis is only 0.18)
    for (const x of [-0.25, 0, 0.25]) for (const y of [-0.28, -0.2, -0.12, -0.04, 0.04, 0.12, 0.2, 0.28]) out.push({ pos: [x, y, 0], q: [0, 0, r6(h), r6(h)], s: [0.065, 0.16, 0.05], o: 1, rgb: GREEN_RGB });
  }
  for (const [x, y] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) out.push({ pos: [x, y, 0.02], q: [0, 0, 0, 1], s: [0.12, 0.12, 0.05], o: 0, rgb: RED_RGB, decoy: true });
  return out;
}

/** The values the file really holds (what a viewer reads), after the storage's quantisation. */
export function decoded(p: Params): Splat[] {
  const norm = p.storage === "normalized";
  return authored(String(p.splats), String(p.colorSpace)).map((s) => ({
    ...s,
    q: norm ? (s.q.map((c) => snorm16(c) / 32767) as Splat["q"]) : s.q,
    s: norm ? (s.s.map((c) => unorm8(c) / 255) as V3) : s.s,
    o: norm ? unorm8(s.o) / 255 : s.o
  }));
}
const coefOf = (rgb: V3): V3 => rgb.map((c) => (c - 0.5) / SH0) as V3;

/** Sample points (fractions of the marker rectangle, which spans +-REGION at the splat plane): worst-coverage spots between splat centres. */
const XS = [-0.125, 0, 0.125];
const YS = [-0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12];
export const SAMPLES: SamplePoint[] = YS.flatMap((y) => XS.map((x) => ({ s: r6((x + REGION) / (2 * REGION)), t: r6((REGION - y) / (2 * REGION)) })));
const world = (sp: SamplePoint): [number, number] => [sp.s * 2 * REGION - REGION, REGION - sp.t * 2 * REGION];

/* ---- CPU model: spec l.186-203 (covariance), l.238-250 (compositing) at one point of the z = 0 plane seen by an on-axis camera ---- */
export type ViewerId = "correct" | "ignores-extension" | "ignores-opacity" | "ignores-rotation" | "scale-halved" | "colour-from-color0" | "sh-bias-missing"
  | "rotation-wxyz" | "scale-as-variance" | "material-applied" | "sort-inverted" | "additive-blend" | "scene-lit" | "negative-subtracts" | "colourspace-swapped";

function rotation(q: Splat["q"]): number[][] {
  const [x, y, z, w] = q;
  return [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
}
/** Colour a viewer shows at a point (the plate is the background layer). */
function shade(splats: Splat[], at: [number, number], viewer: ViewerId, cs: Cs = "srgb_rec709_display"): V3 {
  if (viewer === "ignores-extension") return RED_RGB; // points only: the plate is visible between the 1 px points
  const order = [...splats].sort((a, b) => (viewer === "sort-inverted" ? a.pos[2] - b.pos[2] : b.pos[2] - a.pos[2])); // front (large z, near the camera) first
  let T = 1;
  const c: V3 = [0, 0, 0];
  for (const sp of order) {
    const q = viewer === "ignores-rotation" ? ([0, 0, 0, 1] as Splat["q"]) : viewer === "rotation-wxyz" ? ([sp.q[1], sp.q[2], sp.q[3], sp.q[0]] as Splat["q"]) : sp.q;
    const R = rotation(q);
    const s2 = sp.s.map((v) => v ** 2);
    const cov = (a: number, b: number) => R[a].reduce((sum, _, m) => sum + R[a][m] * R[b][m] * s2[m], 0);
    const [sxx, sxy, syy] = [cov(0, 0), cov(0, 1), cov(1, 1)];
    const det = sxx * syy - sxy * sxy;
    const dx = at[0] - sp.pos[0], dy = at[1] - sp.pos[1];
    const G = Math.exp(-0.5 * ((syy * dx * dx - 2 * sxy * dx * dy + sxx * dy * dy) / det));
    const alpha = (viewer === "ignores-opacity" || (viewer === "negative-subtracts" && sp.layer === "front") ? 1 : sp.o) * G;
    let rgb: V3 = sp.rgb;
    if (viewer === "colour-from-color0") rgb = RED_RGB;
    if (viewer === "sh-bias-missing") rgb = coefOf(sp.rgb).map((v) => v * SH0) as V3;
    if (viewer === "material-applied") rgb = rgb.map((v, i) => v * RED_FACTOR[i]) as V3;
    if (viewer === "additive-blend" && sp.layer === "front") rgb = rgb.map((v, i) => Math.min(1, v + RED_RGB[i])) as V3;
    if (viewer === "scene-lit") rgb = [0, 0, 0];
    for (let i = 0; i < 3; i++) c[i] += Math.max(0, rgb[i]) * alpha * T; // negative colour components are clamped to zero (README l.248)
    T *= 1 - alpha;
  }
  // the blend happens in the splat colour space, the conversion to the display comes after it (README l.60-62)
  const asLinear = (viewer === "colourspace-swapped" ? cs !== "lin_rec709_display" : cs === "lin_rec709_display");
  return c.map((v, i) => (asLinear ? srgbEncode(v) : v) + T * RED_RGB[i]) as V3;
}
export function colours(p: Params, viewer: ViewerId): Colour[] {
  let sp = decoded(p);
  // the variance reading of SCALE: sigma = s^2 (re-quantised when the storage is unorm8)
  if (viewer === "scale-as-variance") sp = sp.map((x) => ({ ...x, s: x.s.map((v) => (p.storage === "normalized" ? unorm8(v * v) / 255 : v * v)) as V3 }));
  // the halved scale is what the rewritten file holds: re-quantised when the storage is unorm8
  if (viewer === "scale-halved") sp = sp.map((x) => ({ ...x, s: x.s.map((v) => (p.storage === "normalized" ? unorm8(v / 2) / 255 : v / 2)) as V3 }));
  return SAMPLES.map((s) => classifyColour(shade(sp, world(s), viewer, String(p.colorSpace) as Cs).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255))) as Colour);
}

/* ---- the asset ---- */
function accessorFor(cell: CellBuilder, rows: number[][], type: "SCALAR" | "VEC3" | "VEC4", comp: "f32" | "snorm16" | "unorm8"): number {
  const doc = cell.scene.doc;
  const n = rows[0].length;
  const compSize = comp === "f32" ? 4 : comp === "snorm16" ? 2 : 1;
  const stride = Math.ceil((n * compSize) / 4) * 4; // vertex attribute elements are 4-byte aligned
  const bytes = new Uint8Array(stride * rows.length);
  const dv = new DataView(bytes.buffer);
  rows.forEach((row, i) => row.forEach((v, k) => {
    const at = i * stride + k * compSize;
    if (comp === "f32") dv.setFloat32(at, v, true);
    else if (comp === "snorm16") dv.setInt16(at, snorm16(v), true);
    else dv.setUint8(at, unorm8(v));
  }));
  const bv = doc.addView(bytes, { target: 34962, ...(stride !== n * compSize || comp !== "f32" ? { byteStride: stride } : {}) });
  const acc: Record<string, unknown> = { bufferView: bv, componentType: comp === "f32" ? CT.f32 : comp === "snorm16" ? CT.i16 : CT.u8, count: rows.length, type };
  if (comp !== "f32") acc.normalized = true;
  return doc.addAccessor(acc);
}

export function build(p: Params, cell: CellBuilder): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const norm = p.storage === "normalized";
  const splats = authored(String(p.splats), String(p.colorSpace));
  const pos = splats.flatMap((s) => s.pos);
  const min = [0, 1, 2].map((i) => Math.min(...splats.map((s) => s.pos[i])));
  const max = [0, 1, 2].map((i) => Math.max(...splats.map((s) => s.pos[i])));
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pos, min, max),
    "KHR_gaussian_splatting:ROTATION": accessorFor(cell, splats.map((s) => s.q), "VEC4", norm ? "snorm16" : "f32"),
    "KHR_gaussian_splatting:SCALE": accessorFor(cell, splats.map((s) => s.s), "VEC3", norm ? "unorm8" : "f32"),
    "KHR_gaussian_splatting:OPACITY": accessorFor(cell, splats.map((s) => [s.o]), "SCALAR", norm ? "unorm8" : "f32"),
    "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0": accessorFor(cell, splats.map((s) => coefOf(s.rgb)), "VEC3", "f32"),
    COLOR_0: accessorFor(cell, splats.map(() => RED_RGB), "VEC3", "f32")
  };
  const ext: Record<string, unknown> = { kernel: "ellipse", colorSpace: String(p.colorSpace) };
  if (p.properties === "explicit") Object.assign(ext, { projection: "perspective", sortingMethod: "cameraDistance" });
  // the (ignored) material of the splat primitive: red, so that the core point-cloud fallback is red too
  const mat = scene.material({ name: "fallback-points", baseColorFactor: RED_FACTOR });
  const mesh = doc.push("meshes", { name: "splats", primitives: [{ attributes, mode: 0, material: mat, extensions: { [EXT]: ext } }] });
  cell.addChild(scene.node({ name: "splats", mesh }));
  // the red plate behind the splat field: hidden by the splats of a viewer that renders them
  const plate = scene.quadMesh("plate", PLATE, PLATE, scene.material({ name: "red", baseColorFactor: RED_FACTOR }));
  cell.addChild(scene.node({ name: "x.plate", mesh: plate, translation: [0, 0, PLATE_Z] }));
  // the perspective camera
  doc.push("cameras", cameraJson({ type: "perspective", yfov: YFOV, aspect: 1, znear: 0.5, zfar: 20 }, "camera-0"));
  cell.addChild(doc.push("nodes", { name: "camera", camera: 0, translation: [0, 0, CAM_Z] }));
  const f = REGION / HALF;
  cell.addMarker({
    id: "splats", oracle: "occlude", box: cell.boxOf([0, 0], [2 * REGION, 2 * REGION], 0),
    screenBox: { x0: r6((1 - f) / 2), y0: r6((1 - f) / 2), x1: r6((1 + f) / 2), y1: r6((1 + f) / 2) },
    expected: "green", samplePoints: SAMPLES, sim: { splats: p.splats, storage: p.storage }
  });
}

function simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
  const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
  return markers.map(() => colours(viewer, id));
}

/* ---- mutants: bake what the wrong viewer shows into the embedded buffer ---- */
function accessorBytes(j: GltfJson, acc: number): { bytes: Uint8Array; offset: number; stride: number; n: number; comp: number; count: number; normalized: boolean } {
  const a = j.accessors[acc];
  const v = j.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type as string]!;
  const comp = { [CT.f32]: 4, [CT.i16]: 2, [CT.u8]: 1 }[a.componentType as number]!;
  return { bytes: fromDataUri(j.buffers[0].uri), offset: (v.byteOffset ?? 0) + (a.byteOffset ?? 0), stride: v.byteStride ?? n * comp, n, comp: a.componentType, count: a.count, normalized: !!a.normalized };
}
const prim = (j: GltfJson): GltfJson => j.meshes.find((m: any) => m.name === "splats").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
function patch(j: GltfJson, semantic: string, f: (row: number[], i: number) => number[]): void {
  const acc = j.meshes.find((m: any) => m.name === "splats").primitives[0].attributes[semantic]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const a = accessorBytes(j, acc);
  const bytes = a.bytes.slice();
  const dv = new DataView(bytes.buffer, bytes.byteOffset);
  const sz = a.comp === CT.f32 ? 4 : a.comp === CT.i16 ? 2 : 1;
  const get = (at: number) => (a.comp === CT.f32 ? dv.getFloat32(at, true) : a.comp === CT.i16 ? dv.getInt16(at, true) / 32767 : dv.getUint8(at) / 255);
  const set = (at: number, v: number) => (a.comp === CT.f32 ? dv.setFloat32(at, v, true) : a.comp === CT.i16 ? dv.setInt16(at, snorm16(v), true) : dv.setUint8(at, unorm8(v)));
  for (let i = 0; i < a.count; i++) {
    const base = a.offset + i * a.stride;
    const row = Array.from({ length: a.n }, (_, k) => get(base + k * sz));
    f(row, i).forEach((v, k) => set(base + k * sz, v));
  }
  j.buffers[0].uri = dataUri(bytes);
}
/** Rewrite the SH degree 0 colour of the splats `which` selects (display-referred rgb in, coefficient out). */
const recolour = (j: GltfJson, p: Params, which: (s: Splat) => boolean, f: (rgb: V3) => V3): void => {
  const src = authored(String(p.splats), String(p.colorSpace));
  patch(j, "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0", (row, i) => (which(src[i]) ? coefOf(f(src[i].rgb)) : row));
};
const spec: { id: ViewerId; description: string; covers: string[]; rewrite(j: GltfJson, p: Params): void }[] = [
  {
    id: "ignores-extension", description: "Viewer does not implement KHR_gaussian_splatting: the primitive is a core POINTS cloud (1 px points) and the red plate shows", covers: [`${EXT}/kernel`, `${EXT}/kernel=ellipse`, `${EXT}/behaviour.kernel-ellipse-only`, `${EXT}/behaviour.primitive-treated-as-splat-field`, `${EXT}/behaviour.unsupported-falls-back-to-points`],
    rewrite: (j) => {
      const prim = j.meshes.find((m: any) => m.name === "splats").primitives[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
      delete prim.extensions;
      j.extensionsUsed = (j.extensionsUsed ?? []).filter((e: string) => e !== EXT);
      // plain core POINTS primitive: positions and colours only (1 px points cover nothing, the red plate stays visible)
      prim.attributes = { POSITION: prim.attributes.POSITION, COLOR_0: prim.attributes.COLOR_0 };
    }
  },
  { id: "ignores-opacity", description: "KHR_gaussian_splatting:OPACITY is ignored (every splat opaque): the invisible red decoys paint over the green", covers: [`${EXT}/behaviour.opacity-linear-0-1`, `${EXT}/behaviour.required-attributes`], rewrite: (j) => patch(j, "KHR_gaussian_splatting:OPACITY", () => [1]) },
  {
    id: "ignores-rotation", description: "KHR_gaussian_splatting:ROTATION is ignored (identity): rotated ellipsoids stay vertical", covers: [`${EXT}/behaviour.covariance-from-scale-rotation-node`, `${EXT}/behaviour.required-attributes`, `${EXT}/behaviour.rotation-unit-quaternion`],
    rewrite: (j) => patch(j, "KHR_gaussian_splatting:ROTATION", () => [0, 0, 0, 1])
  },
  { id: "scale-halved", description: "SCALE is read at half its value (a kernel of 1.5 instead of 3 sigma): gaps open between the splats", covers: [`${EXT}/behaviour.covariance-from-scale-rotation-node`, `${EXT}/behaviour.required-attributes`], rewrite: (j) => patch(j, "KHR_gaussian_splatting:SCALE", (r) => r.map((v) => v / 2)) },
  { id: "scale-as-variance", description: "SCALE is read as a variance-like value: sigma = s^2 (0.12 becomes 0.0144), the splats shrink to dots and gaps open between them", covers: [`${EXT}/behaviour.scale-linear-non-negative`], rewrite: (j) => patch(j, "KHR_gaussian_splatting:SCALE", (r) => r.map((v) => v * v)) },
  {
    id: "rotation-wxyz", description: "ROTATION is read as (w, x, y, z) instead of the glTF order (x, y, z, w): the bars turn about a diagonal axis and the lattice opens",
    covers: [`${EXT}/behaviour.rotation-unit-quaternion`], rewrite: (j) => patch(j, "KHR_gaussian_splatting:ROTATION", (r) => [r[1], r[2], r[3], r[0]])
  },
  {
    id: "material-applied", description: "the splat primitive's glTF material (red) is not ignored: it multiplies the splat colour",
    covers: [`${EXT}/behaviour.material-ignored`], rewrite: (j, p) => recolour(j, p, () => true, (rgb) => rgb.map((v, i) => v * RED_FACTOR[i]) as V3)
  },
  {
    id: "sort-inverted", description: "splats are sorted front-to-back instead of back-to-front (the far splats end up on top): the red layer behind covers the green one",
    covers: [`${EXT}/sortingMethod`, `${EXT}/sortingMethod=cameraDistance`, `${EXT}/behaviour.sort-back-to-front`], rewrite: (j) => patch(j, "POSITION", (r) => [r[0], r[1], -r[2]])
  },
  {
    id: "additive-blend", description: "splat colours are added up instead of alpha-composited (no transmittance): the opaque green front layer picks up the red layer behind it",
    covers: [`${EXT}/behaviour.alpha-blend-transmittance`], rewrite: (j, p) => recolour(j, p, (s) => s.layer === "front", (rgb) => rgb.map((v, i) => Math.min(1, v + RED_RGB[i])) as V3)
  },
  {
    id: "scene-lit", description: "the splats are shaded by the scene lighting like a PBR surface (there is none in this staging): black instead of their display-referred colour",
    covers: [`${EXT}/behaviour.display-referred-no-scene-lighting`], rewrite: (j, p) => recolour(j, p, () => true, () => [0, 0, 0])
  },
  {
    id: "negative-subtracts", description: "a negative colour component is not clamped to zero but subtracts from the splats behind it: modelled as the front veil turning opaque black",
    covers: [`${EXT}/behaviour.negative-color-clamped`], rewrite: (j, p) => { const src = authored(String(p.splats), String(p.colorSpace)); patch(j, "KHR_gaussian_splatting:OPACITY", (row, i) => (src[i].layer === "front" ? [1] : row)); }
  },
  {
    id: "colourspace-swapped", description: "colorSpace is read the other way round: a linear colour is shown as it is, a display (sRGB) colour is encoded a second time",
    covers: [`${EXT}/colorSpace`, `${EXT}/colorSpace=srgb_rec709_display`, `${EXT}/colorSpace=lin_rec709_display`, `${EXT}/behaviour.color-space-blend-before-conversion`],
    rewrite: (j) => { const e = prim(j).extensions[EXT]; e.colorSpace = e.colorSpace === "lin_rec709_display" ? "srgb_rec709_display" : "lin_rec709_display"; }
  },
  {
    id: "colour-from-color0", description: "the splat colour is taken from COLOR_0 (the point-cloud fallback colour) instead of the SH_DEGREE_0 coefficients", covers: [`${EXT}/behaviour.sh-diffuse-color`, `${EXT}/behaviour.fallback-color-0`],
    rewrite: (j) => patch(j, "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0", () => coefOf(RED_RGB))
  },
  {
    id: "sh-bias-missing", description: "the +0.5 bias of the zeroth-order spherical harmonic is not applied (colour = coefficient * 0.282): dark instead of green", covers: [`${EXT}/behaviour.sh-diffuse-color`],
    rewrite: (j) => patch(j, "KHR_gaussian_splatting:SH_DEGREE_0_COEF_0", (r) => r.map((v) => (v * SH0 + 0.5 - 1) / SH0))
  }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => ({ ...p, viewer: s.id }),
  rewrite: (j, p) => s.rewrite(j, p),
  appliesTo: (p) => colours(p, s.id).some((c) => c !== "green")
}));

export const gaussianSplattingModule: FeatureModule = registerFeature({
  id: "ext.gaussianSplatting",
  group: "KHR_gaussian_splatting",
  summary: "KHR_gaussian_splatting: ellipse-kernel splats (POSITION, ROTATION, SCALE, OPACITY, SH degree 0) rendered through a perspective glTF camera must hide a red plate under green; a viewer without support shows the POINTS fallback (red plate).",
  axes: [
    { name: "splats", values: ["grid", "bars", "layered", "negative", "colourspace"] },
    { name: "storage", values: ["float32", "normalized"] },
    { name: "colorSpace", values: ["srgb_rec709_display", "lin_rec709_display"] },
    { name: "properties", values: ["explicit", "defaults"] }
  ],
  oracle: "occlude",
  valid: (p) => {
    const kind = String(p.splats);
    if (["layered", "negative", "colourspace"].includes(kind) && p.storage !== "float32") return "the layered / negative / colour-space designs use float32 storage";
    if (kind === "layered" && (p.colorSpace !== "srgb_rec709_display" || p.properties !== "explicit")) return "layered: srgb_rec709_display, explicit projection and sorting method";
    if (kind === "negative" && (p.colorSpace !== "srgb_rec709_display" || p.properties !== "defaults")) return "negative: srgb_rec709_display, default properties";
    if (kind === "colourspace" && p.properties !== "defaults") return "colourspace: default properties";
    return true;
  },
  lighting: (p) => (p.splats === "layered" ? "asset" : undefined),
  extensionsUsed: [EXT],
  camera: () => ({ assetCamera: 0, viewport: VIEWPORT }),
  sheet: false,
  finalize: (_p, doc) => dropCellDecor(doc),
  covers: [
    `${EXT}/kernel`, `${EXT}/colorSpace`, `${EXT}/projection`, `${EXT}/sortingMethod`,
    `${EXT}/behaviour.unsupported-falls-back-to-points`, `${EXT}/behaviour.opacity-linear-0-1`, `${EXT}/behaviour.covariance-from-scale-rotation-node`, `${EXT}/behaviour.sh-diffuse-color`,
    `${EXT}/kernel=ellipse`, `${EXT}/projection=perspective`, `${EXT}/sortingMethod=cameraDistance`, `${EXT}/colorSpace=srgb_rec709_display`, `${EXT}/colorSpace=lin_rec709_display`,
    `${EXT}/behaviour.kernel-ellipse-only`, `${EXT}/behaviour.primitive-treated-as-splat-field`, `${EXT}/behaviour.required-attributes`, `${EXT}/behaviour.material-ignored`, `${EXT}/behaviour.fallback-color-0`,
    `${EXT}/behaviour.projection-default-perspective`, `${EXT}/behaviour.negative-color-clamped`, `${EXT}/behaviour.scale-linear-non-negative`, `${EXT}/behaviour.rotation-unit-quaternion`,
    `${EXT}/behaviour.sort-back-to-front`, `${EXT}/behaviour.alpha-blend-transmittance`, `${EXT}/behaviour.display-referred-no-scene-lighting`, `${EXT}/behaviour.color-space-blend-before-conversion`
  ],
  coverWhere: {
    [`${EXT}/kernel`]: { splats: ["grid", "bars"] },
    [`${EXT}/colorSpace`]: { splats: ["colourspace"] },
    [`${EXT}/colorSpace=srgb_rec709_display`]: { splats: ["colourspace"], colorSpace: ["srgb_rec709_display"] },
    [`${EXT}/colorSpace=lin_rec709_display`]: { splats: ["colourspace"], colorSpace: ["lin_rec709_display"] },
    [`${EXT}/projection`]: { properties: ["explicit"] },
    [`${EXT}/projection=perspective`]: { properties: ["explicit"] },
    [`${EXT}/sortingMethod`]: { splats: ["layered"] },
    [`${EXT}/sortingMethod=cameraDistance`]: { splats: ["layered"] },
    [`${EXT}/behaviour.sort-back-to-front`]: { splats: ["layered"] },
    [`${EXT}/behaviour.alpha-blend-transmittance`]: { splats: ["layered"] },
    [`${EXT}/behaviour.display-referred-no-scene-lighting`]: { splats: ["layered"] },
    [`${EXT}/behaviour.color-space-blend-before-conversion`]: { splats: ["colourspace"] },
    [`${EXT}/behaviour.negative-color-clamped`]: { splats: ["negative"] },
    [`${EXT}/behaviour.rotation-unit-quaternion`]: { splats: ["bars"] },
    [`${EXT}/behaviour.projection-default-perspective`]: { properties: ["defaults"] },
    [`${EXT}/behaviour.fallback-color-0`]: { splats: ["grid", "bars"], properties: ["explicit"] }
  },
  coverNotes: {
    [`${EXT}/projection`]: "weak: only the default value `perspective` exists in the base extension; explicit vs omitted both render the same",
    [`${EXT}/projection=perspective`]: "weak: no mutant isolates the projection property (nothing else is defined)",
    [`${EXT}/behaviour.projection-default-perspective`]: "weak: omitted vs explicit `perspective` render the same; no mutant isolates it",
    [`${EXT}/behaviour.fallback-color-0`]: "every cell carries a RED COLOR_0 (the fallback point colour, README l.387-390); it is only the fallback: a splat viewer takes the colour from SH_DEGREE_0 and one that reads COLOR_0 instead (mutant colour-from-color0) turns the field red. The colour of the 1 px fallback points themselves is not observable",
    [`${EXT}/colorSpace`]: "the `colourspace` cells: a colour that is only green after the sRGB conversion of the blended result (lin), or only green unconverted (srgb)",
    [`${EXT}/behaviour.color-space-blend-before-conversion`]: "the colour-space cells pin the conversion of the (single-layer) result; the order of blending and conversion over several layers is not isolated",
    [`${EXT}/behaviour.negative-color-clamped`]: "the unclamped viewer is modelled as an opaque black veil (a correct viewer cannot draw negative light)",
    [`${EXT}/behaviour.unsupported-falls-back-to-points`]: "a viewer without support shows the point cloud: the red plate is visible (1 px points); verified through the mutant `ignores-extension` only",
    [`${EXT}/behaviour.sh-diffuse-color`]: "SH degrees 1..3 are not tested (an implementation may ignore them, spec l.225)"
  },
  mutants,
  build,
  simulate
});
