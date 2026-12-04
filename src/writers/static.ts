/**
 * `static`: the baseline column of the matrix. The probe is authored with the TARGET value V directly (no animation, no script), the sheet is one static render:
 * a correct engine shows V (green). The mutant is "property ignored": the viewer reads the decoy W where the asset says V (the asset as such a viewer reads it
 * has W in the property), so the same engine path the other writers rely on (material / light / camera / node property -> rendering) is proven first.
 */
import { stageProbe } from "../probes/stage";
import type { Probe, ProbeStage } from "../probes";
import { NO_AXES, type Writer, type WriterAxes } from "./types";
import { setByPointer } from "./util";

export const staticWriter: Writer = {
  id: "static",
  label: "static (authored)",
  summary: "The target value V authored directly in the asset: the baseline of every property (one static render).",
  triggers: ["none"],
  values: ["typical"],
  extensions: [],
  valid: (p: Probe, a: WriterAxes = NO_AXES) => (a.trigger !== "none" || a.value !== "typical" ? "no graph: trigger none, value typical only" : p.readOnly ? "read-only property" : true),
  build: (st: ProbeStage, probe: Probe) => stageProbe(st, probe, probe.V),
  mutants: [{
    id: "property-ignored",
    description: "Viewer ignores the property: the decoy value W renders where the asset authors V",
    covers: [],
    applies: () => true,
    rewrite: (json, cells) => { for (const c of cells) setByPointer(json, c.pointer, c.W); }
  }]
};
