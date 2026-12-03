/**
 * Animation_Instancing (animation.instancingWeights): a `weights` channel animates the morph weights of ONE instance of a
 * mesh; the other instance of the same mesh must keep its own (static) weights (Specification.adoc l.2176: one mesh, several
 * nodes with their own weights; l.2221: node weights override the mesh defaults; the channel targets a node, not the mesh).
 * Engines that keep morph influences on the shared geometry / mesh object let the animation leak into the other instance.
 *
 * Two bands (lockstep oracle, see ./common.ts): instance A (top) is animated by a weights channel; its X plate follows a dense
 * LINEAR translation reference computed from the same weights. Instance B (bottom, same mesh) is static: its X plate is static
 * and its marker is judged at every sample time, so any motion of B shows the red X.
 *   other = nodeWeights  B has node.weights = [0.5]
 *           meshDefault  mesh.weights = [0.5], B has no node weights (the default must survive A's animation)
 *           none         neither: B is the unmorphed base plate (weight 0)
 */
import { f32 } from "../../builder/bytes";
import { CT } from "../../builder/doc";
import { LAYER_DZ } from "../../cell/cell";
import { translation } from "../../oracle/mat4";
import { ATLAS_TL, atlasMaterial, bounds, cornerUvs, CHECK_TL, corners, normalsZ } from "../geom/common";
import { gmutant } from "../geom/skinCommon";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { buildPair, CHECK_ANIM_Z, frame, plateMesh, PLATE_C, segmentTimes, X_Z, type Track } from "./common";
import { NOT_PLAYED, WEIGHTS_IGNORED } from "./mutants";

void LAYER_DZ;
const DX = 0.5;
const X0 = -0.22;
const YA = 0.28;
const YB = -0.28;
const KEYS = [0, 1, 3];
const DURATION = 3;
const VALUES = [[0.8], [0.2], [0.9]];
const W_B = (p: Params) => (p.other === "none" ? 0 : 0.5);

export const animationInstancingWeights: FeatureModule = registerFeature({
  id: "animation.instancingWeights",
  group: "Animation_Instancing",
  summary: "A weights channel animates one instance of a shared morphing mesh; the other instance keeps its own static weights (node weights, mesh default or none).",
  axes: [
    { name: "other", values: ["nodeWeights", "meshDefault", "none"] },
    { name: "interpolation", values: ["LINEAR", "STEP"] }
  ],
  oracle: "occlude",
  sheet: false,
  covers: [
    "animation.channel.sampler", "animation.channel.target", "animation.channel.target.node", "animation.channel.target.path", "animation.channel.target.path=weights",
    "animation.sampler.input", "animation.sampler.output", "animation.sampler.interpolation", "animation.sampler.interpolation=STEP", "animation.sampler.interpolation=LINEAR",
    "mesh.primitive.targets", "mesh.primitive.targets=POSITION", "node.weights", "mesh.weights",
    "behaviour.animation-morph-weights", "behaviour.animation-per-instance-weights", "behaviour.mesh-instancing-weights"
  ],
  coverWhere: {
    "animation.sampler.interpolation=STEP": { interpolation: ["STEP"] },
    "animation.sampler.interpolation=LINEAR": { interpolation: ["LINEAR"] },
    "node.weights": { other: ["nodeWeights"] },
    "mesh.weights": { other: ["meshDefault"] }
  },
  times: () => segmentTimes(KEYS, DURATION),
  build(p, cell) {
    const doc = cell.scene.doc;
    const q = corners(PLATE_C[0], 0, PLATE_C[1]);
    const b = bounds(q);
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(q.flat(), b.min, b.max),
      NORMAL: normalsZ(doc, 4),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat())
    };
    const d = [DX, 0, 0];
    const target = { POSITION: doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d }) };
    const mesh: Record<string, unknown> = {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets: [target] }]
    };
    if (p.other === "meshDefault") mesh.weights = [0.5];
    const meshIdx = doc.push("meshes", mesh);
    const track: Track = { path: "weights", interp: p.interpolation as Track["interp"], times: KEYS, values: VALUES, out: "float32" };
    buildPair(cell, {
      chain: [{ name: "leaf", rest: { translation: [X0, YA, 0] }, tracks: [track] }],
      checkMesh: meshIdx,
      duration: DURATION,
      times: this.times!(p),
      xPaths: [["translation"]],
      refAt: (at, nodes, t) => {
        const w = at(t).get(nodes[0])?.weights ?? [];
        return [{ translation: [X0 + DX * (w[0] ?? 0), YA, 0] }];
      }
    });
    // instance B: static, same mesh
    const wb = W_B(p);
    const nodeB: Record<string, unknown> = { name: "check.b", mesh: meshIdx, translation: [X0, YB, CHECK_ANIM_Z] };
    if (p.other === "nodeWeights") nodeB.weights = [0.5];
    cell.addChild(doc.push("nodes", nodeB));
    cell.addChild(doc.push("nodes", { name: "x.b", mesh: plateMesh(cell, "x"), translation: [X0 + DX * wb, YB, X_Z] }));
    const frames = this.times!(p).map((t) => frame(cell, translation([X0 + DX * wb, YB, 0]), t));
    cell.addMarker({ id: "check.b", oracle: "occlude", box: frames[0].box, expected: "green", samplePoints: frames[0].samplePoints, timed: frames });
  },
  mutants: [
    gmutant({
      id: "animation-leaks-to-other-instance",
      description: "Viewer applies the weights animation to every instance of the mesh (morph influences kept on the shared mesh)",
      effective: () => true,
      rewrite: (j) => {
        const b = j.nodes.findIndex((n: any) => n.name === "check.b"); // eslint-disable-line @typescript-eslint/no-explicit-any
        for (const a of j.animations ?? []) {
          const extra = a.channels.filter((c: any) => c.target.path === "weights").map((c: any) => ({ sampler: c.sampler, target: { node: b, path: "weights" } })); // eslint-disable-line @typescript-eslint/no-explicit-any
          a.channels.push(...extra);
        }
        delete j.nodes[b].weights;
      }
    }),
    WEIGHTS_IGNORED(() => true),
    gmutant({
      id: "ignores-node-weights",
      description: "Viewer ignores node.weights of the static instance",
      effective: (p) => p.other === "nodeWeights",
      rewrite: (j) => j.nodes.forEach((n: any) => delete n.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    gmutant({
      id: "ignores-mesh-weights",
      description: "Viewer ignores mesh.weights on an instance without node weights",
      effective: (p) => p.other === "meshDefault",
      rewrite: (j) => j.meshes.forEach((m: any) => delete m.weights) // eslint-disable-line @typescript-eslint/no-explicit-any
    }),
    NOT_PLAYED()
  ]
});
