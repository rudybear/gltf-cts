import { describe, expect, it } from "vitest";
import { interactivityFeatures, judgeAsset } from "./interactivity-helpers";
import { validateExtension } from "@gltfi/verify";
import { validPermutations } from "../src";
import { GRID_CELLS } from "../src/features/interactivity/module";
import { TABLE_MUTANT_IDS } from "../src/features/interactivity/mutantsTable";
const errorsOf = (json: any) => ((validateExtension(json.extensions.KHR_interactivity) as any).diagnostics ?? []).filter((d: any) => d.severity === "error").length; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Cells on which the reference interpreter (@gltfi/runtime 0.3.0) deviates from Specification.adoc. The expected values come from the
 * independent reference implementation (src/features/interactivity/ref.ts), so a failure here is either a bug in that reference or an
 * interpreter deviation; each one below was checked against the spec line. The test requires EXACTLY this set to fail (a fixed
 * interpreter turns the entry stale).
 */
export const KNOWN_INTERPRETER_DEVIATIONS: Record<string, string> = {
  "/nodes/{}/matrix": "pointer/set of a read-only pointer (/nodes/{}/matrix, ObjectModel.adoc l.243) succeeds and overwrites the node: spec l.4129-4131 (step 4) requires `err`",
  "/materials/{}/doubleSided": "pointer/set of the read-only /materials/{}/doubleSided (ObjectModel.adoc l.231) succeeds: spec l.4129-4131 requires `err`",
  "/meshes/{}/primitives/{}": "pointer/get of /meshes/[m]/primitives/[p] (ref, ObjectModel.adoc l.235) is isValid false: spec l.4063-4066 / ObjectModel l.235 define it",
  "/nodes/{}/extensions/KHR_lights_punctual/light": "pointer/get of /nodes/{}/extensions/KHR_lights_punctual/light (ref, ObjectModel.adoc l.314) is isValid false",
  "isValid wrong type": "pointer/get of /nodes.length (int) with type float is isValid true: spec l.4063-4066 requires false when the Object Model type does not match T",
  "pointer/set err for invalid pointers": "pointer/set of an unknown property (/myProperty) activates `out`: spec l.4129-4131 (step 4: unresolvable pointer) requires `err`"
};
for (const id of ["baseColorFactor", "emissiveFactor", "alphaCutoff"])
  KNOWN_INTERPRETER_DEVIATIONS[`KHR_animation_pointer ${id}`] = "the interpreter's animation sampler skips channels whose target.path is `pointer` (KHR_animation_pointer): the animated material property never changes (Specification.adoc l.4342-4366 applies the glTF animation state, which includes pointer channels)";
for (const arr of ["nodes", "meshes", "materials", "scenes", "cameras", "skins", "animations"])
  KNOWN_INTERPRETER_DEVIATIONS[`isValid /${arr}/[i]`] = `pointer/get of /${arr}/[length] (out-of-range index) is isValid true with an empty reference: spec l.4063-4066 (step 4) requires isValid false`;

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
const MIRRORS_INTERPRETER = new Set<string>();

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
          // per-cell pointer mutants (`kind@<cell id>`) of a cell the interpreter already fails cannot flip it
          if (m.id.includes("@") && m.id.slice(m.id.indexOf("@") + 1) in KNOWN_INTERPRETER_DEVIATIONS) continue;
          applied++;
          const res = judgeAsset(f, params, (json) => m.rewrite!(json, params));
          const bad = res.outcomes.filter((o) => !o.moved || !o.passVar).map((o) => o.cell);
          if (errorsOf(res.json) !== errorsOf(judgeAsset(f, params).json)) problems.push(`set ${params.set} ${m.id}: the rewritten graph is invalid`);
          const newlyRed = bad.filter((c) => !base.has(c));
          if (TABLE_MUTANT_IDS.has(m.id)) {
            // targeted mutants: for EVERY coverage id the mutant claims, a cell that exercises the id must flip (cells already red in the
            // baseline, i.e. documented interpreter deviations, cannot show a flip and are skipped)
            const cells = GRID_CELLS.get(f.id)?.(params) ?? [];
            const here = cells.filter((c) => c.covers.some((x) => m.covers?.includes(x)));
            if (here.length && here.every((c) => base.has(c.id))) continue;
            if (!newlyRed.length) problems.push(`set ${params.set} ${m.id}: no cell flipped`);
            for (const id of m.covers ?? []) {
              const withId = cells.filter((c) => c.covers.includes(id));
              if (withId.length && !withId.every((c) => base.has(c.id)) && !withId.some((c) => newlyRed.includes(c.id))) problems.push(`set ${params.set} ${m.id}: claims ${id} but none of its cells (${withId.map((c) => c.id).join(", ")}) flipped`);
            }
            continue;
          }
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
        expect(n, `${f.id} set ${params.set}`).toBe(0);
      }
    });
  }
});
