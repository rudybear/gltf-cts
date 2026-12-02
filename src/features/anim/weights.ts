/**
 * Animation_Morph (animation.weights): a `weights` channel drives the morph targets of the check plate.
 *
 * The check plate is a full-size (non-degenerate) quad whose morph targets move all four vertices: target 0 by
 * (+DX, 0), target 1 by (0, +DY). Its position is therefore (DX * w0, DY * w1). The red X plate is a plain node driven
 * by a dense LINEAR translation reference computed from the same weights (lockstep, see ./common.ts): trivially
 * correct because it uses neither morph targets nor the weights channel.
 *
 * Spec (Specification.adoc): weights are the only animatable array property, output SCALAR float32 / snorm8 / unorm8 /
 * snorm16 / unorm16 l.3308-3314; the output accessor holds n values per key (index k*n+j) and 3n per key with
 * CUBICSPLINE (in / value / out blocks of n: k*3n+j, k*3n+n+j, k*3n+2n+j) l.3160-3230; "weights" is animatable on a
 * node whose mesh has morph targets l.3262-3280.
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { bounds, cornerUvs, corners, atlasMaterial, ATLAS_TL, CHECK_TL, normalsZ } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { buildPair, plateMesh, segmentTimes, PLATE_C, type OutType, type Track } from "./common";
import {
  CUBIC_AS_LINEAR, CUBIC_UNSCALED, CUBIC_ZERO_TANGENTS, LINEAR_AS_STEP, NOT_NORMALIZED, NOT_PLAYED, SNORM_AS_UNSIGNED, STEP_AS_LINEAR, WEIGHTS_IGNORED, animMutant
} from "./mutants";
import { Bin } from "./mutants";
import { readAccessor, loadBuffers } from "../../oracle/sceneEval";

export const DX = 0.25;
export const DY = 0.2;
const KEYS = [0, 1, 3];
const DURATION = 3;
void plateMesh;

const unsigned = (p: Params) => p.output === "unorm8" || p.output === "unorm16";
const signedData = (p: Params) => !unsigned(p);

/** Weight values per key: n numbers each (unsigned outputs cannot store the negative weights). */
function values(p: Params): number[][] {
  const n = p.targets as number;
  const pos = [[0.8, 0.3], [0.2, 0.9], [0.9, 0.1]];
  const neg = [[0.8, 0.3], [-0.5, 0.9], [0.9, -0.4]];
  return (unsigned(p) ? pos : neg).map((r) => r.slice(0, n));
}
const TAN_IN = [[0, 0], [0.5, -0.3], [0.9, -0.6]];
const TAN_OUT = [[0.9, 0.6], [0.7, 0.8], [0, 0]];

function track(p: Params): Track {
  const n = p.targets as number;
  const interp = p.interpolation as Track["interp"];
  return {
    path: "weights", interp, times: KEYS, values: values(p), out: p.output as OutType,
    ...(interp === "CUBICSPLINE" ? { tanIn: TAN_IN.map((r) => r.slice(0, n)), tanOut: TAN_OUT.map((r) => r.slice(0, n)) } : {})
  };
}

export const animationWeights: FeatureModule = registerFeature({
  id: "animation.weights",
  group: "Animation_Morph",
  summary:
    "Animated morph target weights: STEP / LINEAR / CUBICSPLINE, float and normalized 8/16-bit outputs, one or two targets. The morph target moves the check plate; the X plate follows a dense LINEAR translation reference of the same weights.",
  axes: [
    { name: "interpolation", values: ["STEP", "LINEAR", "CUBICSPLINE"] },
    { name: "output", values: ["float32", "snorm8", "unorm8", "snorm16", "unorm16"] },
    { name: "targets", values: [1, 2] }
  ],
  valid: (p) => (unsigned(p) && p.interpolation === "CUBICSPLINE" ? "unsigned outputs cannot hold the negative tangents of a cubic spline" : true),
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path",
    "animation.channel.target.path=weights", "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation",
    "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR", "animation.sampler.interpolation=CUBICSPLINE",
    "accessor.normalized", "mesh.primitive.targets", "mesh.primitive.targets=POSITION", "behaviour.morph-weighted-sum",
    "behaviour.animation-interpolation-math", "behaviour.animation-cubic-tangents", "behaviour.animation-normalized-outputs", "behaviour.animation-morph-weights"
  ],
  coverWhere: {
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "animation.sampler.interpolation=CUBICSPLINE": { interpolation: ["CUBICSPLINE"] },
    "accessor.normalized": { output: ["snorm8", "unorm8", "snorm16", "unorm16"] },
    "behaviour.animation-cubic-tangents": { interpolation: ["CUBICSPLINE"] },
    "behaviour.animation-normalized-outputs": { output: ["snorm8", "unorm8", "snorm16", "unorm16"] },
    "behaviour.morph-weighted-sum": { targets: ["2"] }
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const nt = p.targets as number;
    const q = corners(PLATE_C[0], 0, PLATE_C[1]);
    const b = bounds(q);
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(q.flat(), b.min, b.max),
      NORMAL: normalsZ(doc, 4),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat())
    };
    const delta = (d: number[]) =>
      doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
    const targets = [[DX, 0, 0], [0, DY, 0]].slice(0, nt).map((d) => ({ POSITION: delta(d) }));
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets }]
    });
    buildPair(cell, {
      chain: [{ name: "leaf", tracks: [track(p)] }],
      checkMesh: mesh,
      duration: DURATION,
      times: this.times!(p),
      xPaths: [["translation"]],
      refAt: (at, nodes, t) => {
        const w = at(t).get(nodes[0])?.weights ?? [];
        return [{ translation: [DX * (w[0] ?? 0), DY * (w[1] ?? 0), 0] }];
      }
    });
  },
  mutants: [
    WEIGHTS_IGNORED(() => true),
    NOT_NORMALIZED((p) => p.output !== "float32"),
    SNORM_AS_UNSIGNED((p) => p.output === "snorm8" || p.output === "snorm16"),
    STEP_AS_LINEAR((p) => p.interpolation === "STEP"),
    LINEAR_AS_STEP((p) => p.interpolation === "LINEAR"),
    CUBIC_AS_LINEAR((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_ZERO_TANGENTS((p) => p.interpolation === "CUBICSPLINE"),
    CUBIC_UNSCALED((p) => p.interpolation === "CUBICSPLINE"),
    animMutant({
      id: "first-target-only",
      description: "Viewer applies only the first morph target (reads the first weight per key, drops the other targets)",
      effective: (p) => p.targets === 2,
      rewrite: (j) => j.meshes.forEach((m: any) => m.primitives.forEach((pr: any) => pr.targets && (pr.targets = pr.targets.slice(0, 1)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    animMutant({
      id: "weights-layout-planar",
      description: "Viewer reads the n weights of a key as strided by key count (planar, w[j * keys + k]) instead of interleaved (w[k * n + j])",
      effective: (p) => p.targets === 2 && p.interpolation !== "CUBICSPLINE",
      rewrite: (j) => {
        const bufs = loadBuffers(j);
        const bin = new Bin(j);
        for (const a of j.animations) {
          for (const s of a.channels.filter((c: any) => c.target.path === "weights").map((c: any) => a.samplers[c.sampler])) { // eslint-disable-line @typescript-eslint/no-explicit-any
            if (s.interpolation === "CUBICSPLINE") continue;
            const rows = readAccessor(j, bufs, s.output).map((r) => r[0]);
            const K = j.accessors[s.input].count;
            const n = rows.length / K;
            // what the planar reader sees for (k, j) must equal what the spec reader will see: data'[k*n+j] = data[j*K+k]
            const out: number[] = [];
            for (let k = 0; k < K; k++) for (let jj = 0; jj < n; jj++) out.push(rows[jj * K + k] ?? 0);
            bin.write(s.output, out);
          }
        }
        bin.commit();
      }
    }),
    NOT_PLAYED()
  ]
});
void signedData;
