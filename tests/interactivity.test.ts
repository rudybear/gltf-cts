import { describe, expect, it } from "vitest";
import { interactivityFeatures, judgeAsset } from "./interactivity-helpers";
import { validPermutations } from "../src";

/**
 * Cells on which the reference interpreter (@gltfi/runtime 0.3.0) deviates from Specification.adoc. The expected values come from the
 * independent reference implementation (src/features/interactivity/ref.ts), so a failure here is either a bug in that reference or an
 * interpreter deviation; each one below was checked against the spec line. The test requires EXACTLY this set to fail (a fixed
 * interpreter turns the entry stale).
 */
export const KNOWN_INTERPRETER_DEVIATIONS: Record<string, string> = {
  "math/clamp#float": "interpreter clamps as max(b, min(c, a)); spec l.759-782 is min(max(a, min(b, c)), max(b, c)) (b may exceed c, -0 < +0)",
  "math/clamp#float2": "same (math/clamp, l.759)", "math/clamp#float3": "same", "math/clamp#float4": "same",
  "math/clamp#float2x2": "same", "math/clamp#float3x3": "same", "math/clamp#float4x4": "same",
  "math/clamp#int": "same for int (l.2693)",
  "math/mix#float": "interpreter computes a + (b - a) * c; spec l.799 is (1 - c) * a + c * b (differs for huge / infinite operands)",
  "math/mix#float2": "interpreter takes a scalar c; spec l.799 declares c as floatN (same type as a and b, per component)",
  "math/mix#float3": "same", "math/mix#float4": "same", "math/mix#float2x2": "same", "math/mix#float3x3": "same", "math/mix#float4x4": "same",
  "math/transform#float2": "interpreter has no float2 / float2x2 overload (spec l.1652)",
  "math/transform#float3": "interpreter has no float3 / float3x3 overload; it registers (float4x4, float3) instead",
  "math/inverse#float2x2": "singular / NaN matrix: spec l.1779 requires an all-+0 matrix and isValid false",
  "math/inverse#float3x3": "same (singular matrix)",
  "math/inverse#float4x4": "same (singular matrix)"
};

describe("KHR_interactivity assets: headless judge (reference interpreter @gltfi/runtime)", () => {
  for (const f of interactivityFeatures()) {
    it(`${f.id}: every cell passes except the documented interpreter deviations`, () => {
      const failing: string[] = [];
      for (const params of validPermutations(f).valid) {
        const { outcomes } = judgeAsset(f, params);
        for (const o of outcomes) if (!o.moved || !o.passVar) failing.push(o.cell);
      }
      const known = Object.keys(KNOWN_INTERPRETER_DEVIATIONS).filter((id) => interactivityFeatures().length && (f.covers ?? []).includes(`KHR_interactivity/node:${id}`));
      expect(failing.sort()).toEqual(known.sort());
    });
  }
});
