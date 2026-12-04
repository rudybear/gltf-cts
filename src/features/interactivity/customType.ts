/**
 * `interactivity.customType`: the `custom` type signature (Specification.adoc l.4958-4970, graph.type.signature=custom).
 *
 * "The value of the `signature` property MUST be one of the value types defined in this extension specification or `custom`. In the latter case, the custom
 * type semantics MUST be provided by an additional extension" (l.4958); "Non-custom signatures MUST NOT appear more than once in this array" (l.4962), so
 * custom entries MAY repeat. A graph whose `types` array holds custom entries that NO node, variable or event refers to is valid and must run: an engine that
 * does not know the (here invented) custom type extension must not reject the whole graph for an entry it never needs.
 *
 * Cell: `types` = the types the graph needs plus two `custom` entries (the first carries an extension object of an invented additional extension and extras,
 * the second is bare); a variable of type int (initial value 7) is read back. Marker: `sim.strict` (the headless judge runs the reference VALIDATOR first, like the
 * graph-defect assets): a validator that rejects the custom entries leaves the red X.
 * The cell stays inside the part of the spec that needs no real custom-type extension: what a custom type MEANS is not testable without one
 * (behaviour `custom-type-extension`, n/a); its mere presence in `types` is.
 * Mutant: a spec-INVALID graph (a duplicate non-custom signature) models an engine that rejects the graph as a whole; the graph then must not run.
 */
import type { Mutant, Params } from "../types";
import type { CellDef } from "./asset";
import { defineGridModule } from "./module";
import { graphOf } from "./mutants";
import { N } from "./ptr/kit";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const G = (x: string) => `KHR_interactivity/${x}`;
const CELL = "custom type signature entries";
export const CUSTOM_EXT = "EXT_cts_custom_type";

const customCells = (): CellDef[] => [{
  id: CELL, label: ["types: custom", "unused entries"], spec: "Specification.adoc l.4958-4970: `custom` is a valid signature; only non-custom signatures must be unique",
  covers: [G("graph.type.signature"), G("graph.type.signature=custom"), N("variable/get"), N("event/onStart")],
  stage(st) { st.sim.strict = true; st.uses(CUSTOM_EXT); },
  emit(c) {
    const g = c.g;
    // two custom types nothing refers to: one with an extension object and extras, one bare (custom signatures may repeat)
    g.types.push({ signature: "custom", extensions: { [CUSTOM_EXT]: { id: "cts.opaque" } }, extras: { cts: "an opaque type of an invented extension" } } as never, { signature: "custom" });
    const v = g.variable("int", 7);
    const rows = [g.eq(g.get(v), g.i(7))];
    c.finish(g.and(rows), rows);
  }
}];

const customMutants = (cells: (p: Params) => CellDef[]): Mutant[] => [{
  id: "custom-type-rejects-graph", description: "an engine that does not know the custom type rejects the whole graph (modelled by a graph that is invalid: a duplicate `int` signature): nothing runs",
  covers: [G("graph.type.signature=custom"), G("graph.type.signature")],
  mutate: (p) => ({ ...p, mutant: "custom-type-rejects-graph" }),
  appliesTo: (p) => (cells(p) ?? []).some((c) => c.id === CELL),
  rewrite: (json: J) => { const g = graphOf(json); g.types.push({ signature: "int" }); }
}];

export const interactivityCustomType = defineGridModule({
  id: "interactivity.customType", group: "Interactivity_CustomType",
  summary: "The `custom` type signature: custom entries in `types` (one with an extension object of an invented extension, one bare) that nothing uses; the graph is valid and must run.",
  mutants: (c) => customMutants(c),
  cells: customCells
});
