/**
 * Accessor_NormalizedDecode (accessor.normalizedDecode, audit G13): normalized integers decode as f = max(c / 127, -1) (snorm8), max(c / 32767, -1) (snorm16),
 * c / 255 and c / 65535 (unorm). So -128 and -127 BOTH give -1.0; the divisor is 127 / 32767, not 128 / 32768 (Specification.adoc l.1218-1232). Earlier suites
 * judged this "not testable geometrically" (meshQuantization.ts l.29); the weights of a morph target make it visible when amplified:
 * a one-key STEP `weights` sampler whose output accessor is a normalized integer drives a morph target with a big delta D (+/- along X). The plate's base position is
 * chosen so that the weight w lands it exactly on the red X; a decoder that is off by 1/128 (or 1/256, 1/32768) misses by D / 128 >= 0.125 units.
 *   output   snorm8 (D = 32) / snorm16 (D = 4096; 1/32768 of 4096 = 0.125) / unorm8 (D = 32) / unorm16 (D = 4096)
 *   value    min: the most negative code (-128, -32768): decodes to exactly -1.0 only with the clamp;
 *            second-min: -127 / -32767: -1.0 with the correct divisor, -0.992 with 128 / 32768;
 *            max: 127 / 32767 / 255 / 65535: +1.0 (127 / 128 = 0.992 with the wrong divisor)
 * The animation is judged at t = 0.5 (all keys hold the same value). Oracle occlude.
 */
import { CT } from "../../builder/doc";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_TL, bounds, CHECK_TL, corners, cornerUvs, normalsZ } from "../geom/common";
import { Bin } from "../anim/mutants";
import { addInput, getAnimation } from "../anim/common";
import { f32 } from "../../builder/bytes";
import { registerFeature } from "../registry";
import type { FeatureModule, Params } from "../types";
import { mutant } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const OUTPUTS = {
  snorm8: { ct: CT.i8, D: 32, codes: { min: -128, "second-min": -127, max: 127 }, div: 127, divWrong: 128, signed: true },
  snorm16: { ct: CT.i16, D: 4096, codes: { min: -32768, "second-min": -32767, max: 32767 }, div: 32767, divWrong: 32768, signed: true },
  unorm8: { ct: CT.u8, D: 32, codes: { max: 255 }, div: 255, divWrong: 256, signed: false },
  unorm16: { ct: CT.u16, D: 4096, codes: { max: 65535 }, div: 65535, divWrong: 65536, signed: false }
} as const;
type Out = keyof typeof OUTPUTS;
const decode = (o: Out, code: number): number => Math.max(code / OUTPUTS[o].div, -1);
const bytesOf = (o: Out, code: number, n: number): Uint8Array => {
  const arr = OUTPUTS[o].ct === CT.i8 ? Int8Array : OUTPUTS[o].ct === CT.u8 ? Uint8Array : OUTPUTS[o].ct === CT.i16 ? Int16Array : Uint16Array;
  return new Uint8Array((arr as any).from({ length: n }, () => code).buffer);
};

export const accessorNormalizedDecode: FeatureModule = registerFeature({
  id: "accessor.normalizedDecode",
  group: "Accessor_NormalizedDecode",
  summary: "Normalized integer decoding: max(c / 127, -1) etc. A weights sampler whose output is snorm8 / snorm16 / unorm8 / unorm16 (-128 and -127 both -1.0) drives a morph target with a large delta, so a wrong divisor or a missing clamp misses the red X.",
  axes: [
    { name: "output", values: Object.keys(OUTPUTS) },
    { name: "value", values: ["min", "second-min", "max"] }
  ],
  valid: (p) => (!(p.value as string in OUTPUTS[p.output as Out].codes) ? "unsigned outputs have no negative codes: only the maximum code is tested" : true),
  oracle: "occlude",
  sheet: false,
  covers: ["behaviour.normalized-integer-decoding", "behaviour.normalized-decode-exact", "accessor.normalized", "animation.sampler.output"],
  coverWhere: { "accessor.normalized": "implicit", "animation.sampler.output": "implicit" },
  times: () => [0.5],
  build(p: Params, cell) {
    const doc = cell.scene.doc;
    const o = p.output as Out;
    const spec = OUTPUTS[o];
    const code = (spec.codes as Record<string, number>)[p.value as string];
    const w = decode(o, code); // -1 or +1
    addXPlate(cell);
    // position = base + w * D along X; base = X-plate corners - w * D so the plate lands on the red X at weight w
    const base = corners().map((c) => [c[0] - w * spec.D, c[1], c[2]]);
    const b = bounds(base);
    const attributes: Record<string, number> = {
      POSITION: doc.addPositions(base.flat(), b.min, b.max),
      TEXCOORD_0: doc.addTexCoords(cornerUvs(CHECK_TL).flat()),
      NORMAL: normalsZ(doc, 4)
    };
    const d = [spec.D, 0, 0];
    const delta = doc.addAccessor({ bufferView: doc.addView(f32(Array.from({ length: 4 }, () => d).flat()), { target: 34962 }), componentType: CT.f32, count: 4, type: "VEC3", min: d, max: d });
    const mesh = doc.push("meshes", {
      name: "check.plate",
      primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material: atlasMaterial(cell, ATLAS_TL), mode: 4, targets: [{ POSITION: delta }] }]
    });
    const node = cell.scene.node({ name: "check.plate", mesh });
    cell.addChild(node);
    // the animation: two keys with the same code, STEP
    const anim = getAnimation(doc);
    const input = addInput(doc, [0, 1]);
    const output = doc.addAccessor({ bufferView: doc.addView(bytesOf(o, code, 2)), componentType: spec.ct, normalized: true, count: 2, type: "SCALAR" });
    anim.samplers.push({ input, output, interpolation: "STEP" });
    anim.channels.push({ sampler: anim.samplers.length - 1, target: { node, path: "weights" } });
    addCheckMarker(cell);
  },
  mutants: [
    mutant({
      id: "normalized-divisor-power-of-two",
      covers: ["behaviour.normalized-integer-decoding", "behaviour.normalized-decode-exact"],
      description: "Viewer divides by 128 / 256 / 32768 / 65536 instead of 127 / 255 / 32767 / 65535 (a common mistake: the maximum code no longer gives 1.0)",
      effective: (p) => p.value !== "min",
      rewrite: (j, p) => rewriteWeights(j, p, (o, c) => c / OUTPUTS[o].divWrong)
    }),
    mutant({
      id: "normalized-no-clamp",
      covers: ["behaviour.normalized-integer-decoding", "behaviour.normalized-decode-exact"],
      description: "Viewer does not clamp snorm values at -1: -128 decodes to -128 / 127 = -1.0079 (-32768 to -1.00003)",
      effective: (p) => p.value === "min",
      rewrite: (j, p) => rewriteWeights(j, p, (o, c) => c / OUTPUTS[o].div)
    })
  ]
});

/** Replace the weights sampler's output by a float accessor holding the value the wrong decoder computed. */
function rewriteWeights(j: any, p: Params, f: (o: Out, code: number) => number): void {
  const o = p.output as Out;
  const code = (OUTPUTS[o].codes as Record<string, number>)[p.value as string];
  const bin = new Bin(j);
  const v = f(o, code);
  const acc = bin.addAccessor([v, v], "SCALAR", 1, true);
  bin.commit();
  j.animations[0].samplers[0].output = acc;
}
