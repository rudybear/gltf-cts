import { describe, expect, it } from "vitest";
import { interactivityFeatures, judgeAsset } from "./interactivity-helpers";
import { validateExtension } from "@gltfi/verify";
import { validPermutations } from "../src";
const errorsOf = (json: any) => ((validateExtension(json.extensions.KHR_interactivity) as any).diagnostics ?? []).filter((d: any) => d.severity === "error").length; // eslint-disable-line @typescript-eslint/no-explicit-any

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
  "default input flow socket": "an output flow whose `socket` is omitted (default `in`, l.5398) is not activated when queued from flow/for `completed` (flow/for, flow/sequence, ... compare the socket with \"in\")",
  "math/inverse#float2x2": "singular / NaN matrix: spec l.1779 requires an all-+0 matrix and isValid false",
  "math/inverse#float3x3": "same (singular matrix)",
  "math/inverse#float4x4": "same (singular matrix)"
};

describe("KHR_interactivity assets: headless judge (reference interpreter @gltfi/runtime)", () => {
  for (const f of interactivityFeatures()) {
    it(`${f.id}: every cell passes except the documented interpreter deviations`, () => {
      const failing: string[] = [];
      const here: string[] = [];
      for (const params of validPermutations(f).valid) {
        const { outcomes } = judgeAsset(f, params);
        for (const o of outcomes) {
          here.push(o.cell);
          if (!o.moved || !o.passVar) failing.push(o.cell);
        }
      }
      const known = here.filter((id) => id in KNOWN_INTERPRETER_DEVIATIONS);
      expect(failing.sort()).toEqual(known.sort());
    });
  }
});

/** Mutants that reproduce the reference interpreter's own (documented) deviation: in the headless run they change nothing there. */
const MIRRORS_INTERPRETER = new Set(["clamp-assumes-ordered-bounds", "mix-offset-form"]);

describe("KHR_interactivity graph mutants flip a cell (reference interpreter)", () => {
  for (const f of interactivityFeatures()) {
    if (!f.mutants?.length) continue;
    it(`${f.id}: every applicable mutant turns at least one cell red`, () => {
      const problems: string[] = [];
      let applied = 0;
      for (const params of validPermutations(f).valid) {
        const base = new Set(judgeAsset(f, params).outcomes.filter((o) => !o.moved || !o.passVar).map((o) => o.cell));
        for (const m of f.mutants ?? []) {
          if (m.appliesTo && !m.appliesTo(params)) continue;
          applied++;
          const res = judgeAsset(f, params, (json) => m.rewrite!(json, params));
          const bad = res.outcomes.filter((o) => !o.moved || !o.passVar).map((o) => o.cell);
          if (errorsOf(res.json) !== errorsOf(judgeAsset(f, params).json)) problems.push(`set ${params.set} ${m.id}: the rewritten graph is invalid`);
          const newlyRed = bad.filter((c) => !base.has(c));
          if (!newlyRed.length && !MIRRORS_INTERPRETER.has(m.id)) problems.push(`set ${params.set} ${m.id}: no cell flipped`);
        }
      }
      expect(problems).toEqual([]);
      expect(applied).toBeGreaterThan(0);
    });
  }
});

describe("generated graphs are valid (@gltfi/verify validateExtension)", () => {
  for (const f of interactivityFeatures()) {
    it(`${f.id}: 0 validation errors (except overloads the validator wrongly rejects)`, () => {
      for (const params of validPermutations(f).valid) {
        const n = errorsOf(judgeAsset(f, params).json);
        expect(n, `${f.id} set ${params.set}`).toBe(f.id === "interactivity.math.edge" ? 19 : 0);
      }
    });
  }
});
