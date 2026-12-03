/**
 * Shared pieces of the morph-target modules that answer KhronosGroup/glTF-Sample-Assets issue #301 ("More advanced morph target
 * tests"): accessor helpers, the weight-case table, mesh + weights placement, the "lit plate" (a plate that shows a green check only
 * when its shading normal faces the harness's sun) and the mutants every module shares (JSON rewrites of the weights).
 *
 * The lit plate (the occlusion texture reduces indirect lighting only, direct lighting is not affected: Specification.adoc l.2868):
 *   - the harness's lit staging is a fixed directional light plus a dim ambient (src/oracle/lit.ts). A viewer that shades a plate
 *     with the WRONG normal gives it only the ambient, which cannot flip a colour class (ambient 0.3 of a green is still green).
 *     So the plate carries an occlusionTexture of 0: ambient light is removed (occlusion affects indirect light only) and n.l <= 0
 *     leaves the surface black. (An engine that ignores the occlusion texture keeps the ambient: the plate is then dim instead of black
 *     in a WRONG state, still not green, so the cell is still judged correctly; it just fails 'other' instead of red.)
 *   - base colour (0, 1, 0.1) times the light is GREEN when n.l is about 0.56 or more; the emissive texture is a dark red X glyph (the
 *     "ghost"): where the surface is black the strokes are RED (r 108, g 0). The sample points sit on the ghost's strokes, so a plate
 *     shaded with the right normal reads green there and a plate shaded with a wrong one (n.l about 0) reads RED. Same technique as
 *     khr.lightsPunctual's lit probes; here the sun is the harness's, so no extension is needed.
 */
import { f32 } from "../../builder/bytes";
import { CT, type Doc } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { materialIndex, type MatSpec } from "../../cell/materialQuad";
import { toLight, type V3 } from "../../oracle/lit";
import type { SamplePoint } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { ghostBase } from "../materialEmissive";
import { NEAREST_CLAMP } from "../materialCommon";
import { loadBuffers, readAccessor } from "../../oracle/sceneEval";
import { Bin } from "../anim/mutants";
import { mutant } from "./common";
import type { Mutant, Params } from "../types";

export type { V3 } from "../../oracle/lit";
export const L_HAT: V3 = toLight();

/* ------------------------------------------------------------------ vector helpers (plain arrays, float64) */
export const vadd = (a: number[], b: number[]): number[] => a.map((x, i) => x + b[i]);
export const vsub = (a: number[], b: number[]): number[] => a.map((x, i) => x - b[i]);
export const vscale = (a: number[], k: number): number[] => a.map((x) => x * k);
export const vdot = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * b[i], 0);
export const vcross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vunit = (a: number[]): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/* ------------------------------------------------------------------ accessors */
/** A float32 accessor for `rows` (VEC2 / VEC3 / VEC4 by row length); min / max are written for 3-component rows (POSITION needs them). */
export function acc(doc: Doc, rows: number[][], opts: { minmax?: boolean } = {}): number {
  const n = rows[0].length;
  const type = (["", "SCALAR", "VEC2", "VEC3", "VEC4"] as const)[n];
  const mm = opts.minmax && n === 3 ? { min: [0, 1, 2].map((i) => Math.min(...rows.map((r) => Math.fround(r[i])))), max: [0, 1, 2].map((i) => Math.max(...rows.map((r) => Math.fround(r[i])))) } : {};
  return doc.addAccessor({ bufferView: doc.addView(f32(rows.flat()), { target: 34962 }), componentType: CT.f32, count: rows.length, type, ...mm });
}
/** A POSITION accessor (min / max set). */
export const positions = (doc: Doc, rows: number[][]): number => acc(doc, rows, { minmax: true });
export const zeros = (n: number, c: number): number[][] => Array.from({ length: n }, () => new Array(c).fill(0));

/* ------------------------------------------------------------------ weights */
/** Weight cases of the "initialize from a single target" cells: every one reaches the same final values (delta * weight = target). */
export const WEIGHT_CASES = {
  unit: { k: 1, w: 1, text: "w=1" },
  half: { k: 2, w: 0.5, text: "w=0.5 (delta x2)" },
  over: { k: 0.5, w: 2, text: "w=2 (delta x0.5)" },
  neg: { k: -1, w: -1, text: "w=-1 (delta x-1)" }
} as const;
export type WeightCase = keyof typeof WEIGHT_CASES;
export const WEIGHT_AXIS = { name: "weights", values: Object.keys(WEIGHT_CASES), describe: (v: string | number | boolean) => WEIGHT_CASES[v as WeightCase].text };
export const WEIGHTS_ON = ["mesh", "node", "both"] as const;
export type WeightsOn = (typeof WEIGHTS_ON)[number];

/**
 * Create the mesh node. mesh: mesh.weights = w. node: node.weights = w (mesh has none). both: mesh.weights = zeros (would show the
 * wrong state) and node.weights = w (the node's weights override the mesh's, Specification.adoc l.2204).
 */
export function addMorphMesh(
  cell: CellBuilder, name: string, prim: Record<string, unknown>, w: number[], on: WeightsOn, translation?: [number, number, number]
): number {
  const doc = cell.scene.doc;
  const mesh: Record<string, unknown> = { name, primitives: [prim] };
  if (on === "mesh") mesh.weights = w;
  if (on === "both") mesh.weights = w.map(() => 0);
  const node = cell.scene.node({ name, mesh: doc.push("meshes", mesh), translation });
  if (on !== "mesh") doc.json.nodes[node].weights = w;
  cell.addChild(node);
  return node;
}

/* ------------------------------------------------------------------ the lit frame */
/**
 * A unit vector perpendicular to the sun direction L_HAT that still faces the camera (z > 0): the plane with this normal is tilted
 * about 64 degrees. A tangent-space normal map whose z is 0 then maps to a world normal IN that plane, so rotating the tangent frame
 * about N turns the world normal around N: with T = T_C it is exactly L_HAT (bright), with T = -T_C it is -L_HAT (dark). Without this
 * tilt (N = +Z, n_ts.z about 0.9) no tangent rotation could darken the surface below n.l = 0.6.
 */
export const N_PERP: V3 = vunit(vsub([0, 0, 1], vscale(L_HAT, L_HAT[2])));
const E2: V3 = vcross(N_PERP, L_HAT);
export const ALPHA = (35 * Math.PI) / 180;
/** The tangent that maps n_ts = (cos a, sin a, 0) to L_HAT, and its bitangent cross(N, T). */
export const T_C: V3 = vsub(vscale(L_HAT, Math.cos(ALPHA)), vscale(E2, Math.sin(ALPHA))) as V3;
export const B_C: V3 = vcross(N_PERP, T_C);
export const NTS: V3 = [Math.cos(ALPHA), Math.sin(ALPHA), 0];
/** Plane z(x, y) through z0 whose normal is `n` (n.z > 0). */
export const planeZ = (n: number[], z0: number) => (x: number, y: number): number => z0 - (n[0] * x + n[1] * y) / n[2];

/* ------------------------------------------------------------------ the lit plate */
/** Sample points on the strokes of the ghost X (the 64-texel texture draws diagonal strokes of 8 texels). */
export const STROKE_POINTS: SamplePoint[] = [{ s: 0.375, t: 0.375 }, { s: 0.625, t: 0.375 }, { s: 0.5, t: 0.5 }, { s: 0.375, t: 0.625 }, { s: 0.625, t: 0.625 }];
const GHOST_IMG = { name: "ghost_x", image: ghostBase() };
const BLACK_IMG = { name: "occlusion_zero", image: new RGBAImage(8, 8, [0, 0, 0, 255]) };

/** Tangent-space normal as a normal-map texel image (linear RGB = (n + 1) / 2, rounded to 8 bits like any PNG). */
export const normalTexel = (n: V3): [number, number, number, number] => [...n.map((c) => Math.round(((c + 1) / 2) * 255)) as [number, number, number], 255];
export const decodeTexel = (t: number[]): V3 => vunit(t.slice(0, 3).map((c) => (c / 255) * 2 - 1));

/** The lit plate's material: green base, the ghost X as emissive, no ambient (occlusion 0), optionally a constant normal map. */
export function litPlateMaterial(cell: CellBuilder, name: string, normalMap?: V3, ghostTexCoord: 0 | 1 = 0): number {
  const m: MatSpec = {
    name,
    baseColorFactor: [0, 1, 0.1, 1],
    metallicFactor: 0,
    roughnessFactor: 1,
    emissiveFactor: [1, 1, 1],
    emissiveTex: { img: GHOST_IMG, sampler: NEAREST_CLAMP, texCoord: ghostTexCoord },
    occlusionTex: { img: BLACK_IMG, sampler: NEAREST_CLAMP }
  };
  if (normalMap) m.normalTex = { img: { name: "normal_map", image: new RGBAImage(8, 8, normalTexel(normalMap)) }, sampler: NEAREST_CLAMP };
  return materialIndex(cell.scene, m);
}

/* ------------------------------------------------------------------ shared mutants */
type AnyJson = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const everyWeights = (j: AnyJson, f: (w: number[]) => number[]): void => {
  for (const m of j.meshes ?? []) if (m.weights) m.weights = f(m.weights);
  for (const n of j.nodes ?? []) if (n.weights) n.weights = f(n.weights);
};
export const dropTargets = (j: AnyJson): void => j.meshes.forEach((m: AnyJson) => m.primitives.forEach((pr: AnyJson) => delete pr.targets));

type Eff = (p: Params) => boolean;
export function weightMutants(eff: { clamp: Eff; down: Eff; up?: Eff; all?: Eff; node?: Eff; mesh?: Eff; override?: Eff }, skip: string[] = []): Mutant[] {
  return ([
    mutant({ id: "ignores-morph-targets", description: "Viewer ignores morph targets (draws the base mesh)", effective: eff.all ?? (() => true), rewrite: dropTargets }),
    mutant({
      id: "ignores-node-weights", description: "Viewer ignores node.weights (uses mesh.weights, or zeros)",
      effective: eff.node ?? ((p) => p.weightsOn !== "mesh"), rewrite: (j) => j.nodes.forEach((n: AnyJson) => delete n.weights)
    }),
    mutant({
      id: "ignores-mesh-weights", description: "Viewer ignores mesh.weights (uses node.weights, or zeros)",
      effective: eff.mesh ?? ((p) => p.weightsOn === "mesh"), rewrite: (j) => j.meshes.forEach((m: AnyJson) => delete m.weights)
    }),
    mutant({
      id: "mesh-weights-override-node", description: "Viewer lets mesh.weights win over node.weights (the opposite of the spec)",
      effective: eff.override ?? ((p) => p.weightsOn === "both"),
      rewrite: (j) => j.nodes.forEach((n: AnyJson) => n.mesh !== undefined && j.meshes[n.mesh].weights && delete n.weights)
    }),
    mutant({
      id: "clamps-weights-to-unit", description: "Viewer clamps morph weights to [0, 1] (many UIs only offer that range): 2 becomes 1, -1 becomes 0",
      effective: eff.clamp, rewrite: (j) => everyWeights(j, (w) => w.map((x) => Math.min(1, Math.max(0, x))))
    }),
    mutant({
      id: "snaps-fractional-weights-down", description: "Viewer snaps weights to {0, 1} by truncation: 0.5 becomes 0",
      effective: eff.down, rewrite: (j) => everyWeights(j, (w) => w.map((x) => (Number.isInteger(x) ? x : Math.trunc(x))))
    }),
    ...(eff.up
      ? [
          mutant({
            id: "snaps-fractional-weights-up", description: "Viewer snaps weights to {0, 1} by rounding up: 0.5 becomes 1 (the target is applied twice over)",
            effective: eff.up, rewrite: (j) => everyWeights(j, (w) => w.map((x) => (Number.isInteger(x) ? x : Math.ceil(x))))
          })
        ]
      : [])
  ] as Mutant[]).filter((m) => !skip.includes(m.id));
}

/* ------------------------------------------------------------------ colour mutants: bake what a wrong viewer computes */
/**
 * What a broken viewer does with morphed COLOR_0 (all fields default to the spec reading): used by `bakeColor0` to rewrite an asset so that a
 * correct viewer shows the wrong viewer's result (the same "baked" technique as the animation mutants: the evaluator runs the bug, the asset
 * is rewritten as a plain static primitive).
 *   clamp          correct: clamp(o + sum c_i);  sumThenAdd: o + clamp(sum c_i);  termsThenSum: o + sum clamp(c_i)   (c_i = w_i * delta_i)
 *   vec3OriginalAlpha / vec3DeltaAlpha  alpha assumed for a VEC3 original (spec 1) / a VEC3 delta (spec 0)
 *   ignoreDeltaAlpha     alpha of VEC4 deltas is dropped (every delta read as VEC3)
 *   elementTypeFromFirst the element type of ALL targets is taken from the first target (VEC4 deltas lose their alpha after a VEC3 first target; VEC3
 *                        deltas after a VEC4 first target read their alpha from beyond the data: modelled as `vec3DeltaAlpha` = 1, default here)
 */
export interface ColorBug {
  clamp?: "correct" | "sumThenAdd" | "termsThenSum";
  vec3OriginalAlpha?: number;
  vec3DeltaAlpha?: number;
  ignoreDeltaAlpha?: boolean;
  elementTypeFromFirst?: boolean;
}
export function bakeColor0(json: AnyJson, bug: ColorBug): void {
  const bufs = loadBuffers(json);
  const bin = new Bin(json);
  for (const node of json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const mesh = json.meshes[node.mesh];
    const weights: number[] = node.weights ?? mesh.weights ?? [];
    for (const prim of mesh.primitives) {
      if (prim.attributes.COLOR_0 === undefined || !prim.targets) continue;
      const base = readAccessor(json, bufs, prim.attributes.COLOR_0);
      const dims = (t: AnyJson) => (t.COLOR_0 === undefined ? 0 : TYPE_DIMS[json.accessors[t.COLOR_0].type]);
      const firstDims = dims(prim.targets.find((t: AnyJson) => t.COLOR_0 !== undefined) ?? {});
      const deltas = prim.targets.map((t: AnyJson) => (t.COLOR_0 === undefined ? undefined : readAccessor(json, bufs, t.COLOR_0)));
      const out: number[] = [];
      base.forEach((b, v) => {
        const o = b.length === 4 ? [...b] : [...b, bug.vec3OriginalAlpha ?? 1];
        for (let c = 0; c < 4; c++) {
          const terms: number[] = [];
          prim.targets.forEach((t: AnyJson, m: number) => {
            const d = deltas[m]?.[v];
            if (!d) return;
            let dc = d[c];
            if (c === 3) {
              const own = dims(t);
              const asFirst = bug.elementTypeFromFirst && own !== firstDims;
              if (own === 3) dc = asFirst ? (bug.vec3DeltaAlpha ?? 1) : (bug.vec3DeltaAlpha ?? 0);
              else if (bug.ignoreDeltaAlpha || (asFirst && firstDims === 3)) dc = 0;
            }
            terms.push((weights[m] ?? 0) * (dc ?? 0));
          });
          const sum = terms.reduce((s, x) => s + x, 0);
          const k = bug.clamp ?? "correct";
          const val = k === "correct" ? o[c] + sum : k === "sumThenAdd" ? o[c] + Math.min(1, Math.max(0, sum)) : o[c] + terms.reduce((s, x) => s + Math.min(1, Math.max(0, x)), 0);
          out.push(Math.min(1, Math.max(0, val)));
        }
      });
      prim.attributes.COLOR_0 = bin.addAccessor(out, "VEC4", 4);
      delete prim.targets;
    }
    delete mesh.weights;
    delete node.weights;
  }
  bin.commit();
}
const TYPE_DIMS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
