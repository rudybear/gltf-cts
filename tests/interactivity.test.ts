import { describe, expect, it } from "vitest";
import { interactivityFeatures, judgeAsset } from "./interactivity-helpers";
import { validateExtension, validateGraphPointers } from "@gltfi/verify";
import { validPermutations } from "../src";
import { GRID_CELLS } from "../src/features/interactivity/module";
import { TABLE_MUTANT_IDS } from "../src/features/interactivity/mutantsTable";
import { GRAPH_DEFECTS } from "../src/features/interactivity/graphDefects";
const errorsOf = (json: any) => ((validateExtension(json.extensions.KHR_interactivity) as any).diagnostics ?? []).filter((d: any) => d.severity === "error").length; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Cells on which the reference interpreter (@gltfi/runtime 0.3.0) deviates from Specification.adoc. The expected values come from the
 * independent reference implementation (src/features/interactivity/ref.ts), so a failure here is either a bug in that reference or an
 * interpreter deviation; each one below was checked against the spec line. The test requires EXACTLY this set to fail (a fixed
 * interpreter turns the entry stale).
 */
export const KNOWN_INTERPRETER_DEVIATIONS: Record<string, string> = {
  "unconnected and unknown flow sockets": "@gltfi/runtime executeNodeFlow ignores the NAME of the input flow socket: a flow that targets an input flow the node does not have activates the node (spec l.5412-5415: the output flow is then unconnected, activating it has no effect)",
  "unsupported operation is a no-op": "@gltfi/runtime runs `out` for an operation it does not support (executeNodeFlow default branch); spec l.339-346: the output flows of an unsupported operation are never activated",
  "length pointers of absent arrays": "@gltfi/runtime reports isValid = false for /skins.length and /animations.length of an asset without skins / animations; ObjectModel.adoc l.260: the length is zero",
  "node with a static matrix": "@gltfi/runtime reads /nodes/{}/translation of a node that only has `matrix` as (0, 0, 0); ObjectModel.adoc l.198, l.205: the translation is the first three values of the matrix's last column",
  "pointer template escapes in socket ids": "@gltfi/runtime resolves a template parameter with the raw (not decoded) socket id: `[my~1index]` looks for an input `my~1index` although the id is `my/index` (spec l.3893-4021, ~1 -> / and ~0 -> ~)",
  // found by interactivity.audit (docs/gap-audit.md B11); the five entries above are unchanged
  "variable/set simultaneous assignment": "@gltfi/runtime variable/set evaluates and assigns one variable after the other (index.js `case \"variable/set\"`: getInput then runtime.variables[i] = ... inside the loop), so a swap a = b, b = a in ONE node reads the already assigned a; spec l.3754-3760: evaluate ALL input values, then assign",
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
const MIRRORS_INTERPRETER = new Set<string>();
/** Mutants whose rewritten graph is invalid for a spec-exact reader by construction (an engine that takes `my~1index` as the socket id). */
const INVALID_BY_DESIGN = new Set(["template-socket-id-not-decoded", "custom-type-rejects-graph"]);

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
          if (f.id === "interactivity.graph") {
            // refusal assets: the original is invalid on purpose; the repaired graph must be valid (a lenient engine runs it), the default-graph mutant selects the invalid graph
            const ok = (validateExtension(res.json.extensions.KHR_interactivity) as { ok: boolean }).ok;
            if (m.id.startsWith("repaired@") && errorsOf(res.json) !== 0) problems.push(`${params.defect} ${m.id}: the repaired graph still has validation errors`);
            if (m.id === "default-graph-ignored" && ok) problems.push(`${m.id}: the selected graph is still valid`);
          } else if (INVALID_BY_DESIGN.has(m.id)) {
            // the mutant models an engine that reads a different socket set than the spec derives: the graph is meant to look invalid to a strict reader
          } else if (errorsOf(res.json) !== errorsOf(judgeAsset(f, params).json)) problems.push(`set ${params.set} ${m.id}: the rewritten graph is invalid`);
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
          // behaviour claims (any mutant): a cell that exercises the claimed behaviour must flip, so a claim cannot be wider than what the rewrite shows
          const cellsHere = GRID_CELLS.get(f.id)?.(params) ?? [];
          for (const id of (m.covers ?? []).filter((x) => x.includes("/behaviour."))) {
            const withId = cellsHere.filter((c) => c.covers.includes(id));
            if (withId.length && !withId.every((c) => base.has(c.id)) && !withId.some((c) => newlyRed.includes(c.id))) problems.push(`set ${params.set} ${m.id}: claims ${id} but none of its cells (${withId.map((c) => c.id).join(", ")}) flipped`);
          }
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
        const json = judgeAsset(f, params).json;
        const n = errorsOf(json);
        if (f.id === "interactivity.graph") {
          // every defect asset is rejected by the validator with the documented code; the graphs-isolated asset has exactly one invalid (non-default) graph and a usable extension
          const v = validateExtension(json.extensions.KHR_interactivity) as { ok: boolean; diagnostics: { code: string; severity: string }[] };
          const d = GRAPH_DEFECTS.find((x) => x.id === params.defect);
          if (d) {
            expect(v.ok, `${params.defect} rejected`).toBe(false);
            expect(v.diagnostics.some((x) => x.code === d.code), `${params.defect} reports ${d.code}`).toBe(true);
          } else {
            expect(v.ok, "graphs-isolated: the extension is usable").toBe(true);
            expect(n).toBeGreaterThan(0);
          }
          continue;
        }
        expect(n, `${f.id} set ${params.set}`).toBe(0);
      }
    });
  }
});

/**
 * validateGraphPointers (@gltfi/verify GV173 unknown pointer, GV174 type mismatch, GV175 read-only write, checked against the Object Model table): the
 * only graphs allowed to report anything are the deliberate negative cells (read-only `pointer/set` that must answer err, an unsupported float[] read,
 * unknown / mistyped pointers of ptr.valid, an interpolate err case).
 */
const INTENTIONAL_POINTER_DIAGNOSTICS: Record<string, string[]> = {
  "interactivity.ptr.nodes": ["GV175", "GV174"], "interactivity.ptr.struct": ["GV175"], "interactivity.ptr.valid": ["GV173", "GV174", "GV175"],
  "interactivity.ptr.materials": ["GV175"], "interactivity.ptr.interpolate": ["GV173"], "interactivity.ptr.own": ["GV175"], "interactivity.ptr.animation": ["GV175"]
};
describe("generated graphs pass pointer validation (@gltfi/verify validateGraphPointers)", () => {
  for (const f of interactivityFeatures().filter((x) => x.id !== "interactivity.graph")) {
    it(`${f.id}: no unknown / mistyped / read-only pointer except the deliberate negative cells`, () => {
      for (const params of validPermutations(f).valid) {
        const json = judgeAsset(f, params).json;
        const g = json.extensions.KHR_interactivity.graphs[0];
        const diags = (validateGraphPointers(g, json, 0, { checkObjectModel: true }) as { code: string; severity: string; message: string }[]);
        const allowed = INTENTIONAL_POINTER_DIAGNOSTICS[f.id] ?? [];
        expect(diags.filter((d) => !allowed.includes(d.code)).map((d) => `${d.code} ${d.message}`), `${f.id} set ${params.set}`).toEqual([]);
      }
    });
  }
});
