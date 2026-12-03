/**
 * Per-cell graph mutants of the pointer modules: each rewrites the behaviour graph of ONE cell the way a buggy Object Model implementation
 * would evaluate it, so the cell (and only that cell) turns red, and the coverage matrix can credit exactly the pointer templates the cell covers.
 *
 *   set-ignored@<cell>    pointer/set does nothing (answers `err`: the pointer is rewritten to an unresolvable one)   [writable properties]
 *   set-swapped@<cell>    pointer/set answers `out` for a read-only / invalid pointer and `err` otherwise            [read-only properties]
 *   get-invalid@<cell>    pointer/get reports isValid = false with the type default (rewritten to an unresolvable pointer)
 *   set-wrong-property@<cell>  pointer/set writes the sibling property of the same type (translation <-> scale, offset <-> scale, ...)
 */
import catalogue from "../../../coverage/ext-catalogue.json";
import type { Mutant, Params } from "../../types";
import type { CellDef } from "../asset";
import { graphOf } from "../mutants";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const access = new Map<string, string>((catalogue.items as { id: string; meta?: { access?: string } }[]).filter((i) => i.id.startsWith("KHR_interactivity/pointer:")).map((i) => [i.id, i.meta?.access ?? ""]));

/** Nodes a cell's chain uses: its flow nodes (from its start-sequence output) and their value dependencies. */
export function cellNodes(g: J, k: number): Set<number> {
  const entry = (g.nodes as J[]).findIndex((n) => n.extras?.cellEntry === k);
  const seen = new Set<number>();
  const stack: number[] = entry < 0 ? [] : [entry];
  while (stack.length) {
    const i = stack.pop()!;
    if (seen.has(i)) continue;
    seen.add(i);
    const n = g.nodes[i];
    for (const f of Object.values<J>(n.flows ?? {})) stack.push(f.node);
    for (const v of Object.values<J>(n.values ?? {})) if (v.node !== undefined) stack.push(v.node);
  }
  return seen;
}

const SIBLING: Record<string, string> = {
  translation: "scale", scale: "translation", offset: "scale", metallicFactor: "roughnessFactor", roughnessFactor: "metallicFactor",
  clearcoatFactor: "clearcoatRoughnessFactor", clearcoatRoughnessFactor: "clearcoatFactor", specularFactor: "anisotropyStrength", specularColorFactor: "sheenColorFactor", sheenColorFactor: "specularColorFactor",
  sheenRoughnessFactor: "clearcoatFactor", iridescenceFactor: "specularFactor", iridescenceIor: "ior", iridescenceThicknessMaximum: "iridescenceThicknessMinimum", iridescenceThicknessMinimum: "iridescenceThicknessMaximum",
  anisotropyStrength: "anisotropyRotation", anisotropyRotation: "anisotropyStrength", ior: "dispersion", dispersion: "ior", transmissionFactor: "thicknessFactor", thicknessFactor: "transmissionFactor",
  attenuationDistance: "thicknessFactor", attenuationColor: "specularColorFactor", emissiveStrength: "alphaCutoff", rotation: "alphaCutoff", alphaCutoff: "metallicFactor", strength: "scale", visible: "selectable", selectable: "visible", hoverable: "visible"
};
const UNRESOLVABLE = "/myProperty";

const opOf = (g: J, n: J) => g.declarations[n.declaration].op as string;
const pointerOf = (n: J): string | undefined => n.configuration?.pointer?.value?.[0];

function rewriteCell(kind: string, json: J, k: number): void {
  const g = graphOf(json);
  const ids = cellNodes(g, k);
  for (const i of ids) {
    const n = g.nodes[i];
    const op = opOf(g, n);
    if (kind === "get-invalid" && op === "pointer/get") n.configuration.pointer.value[0] = UNRESOLVABLE;
    else if (kind === "set-ignored" && (op === "pointer/set" || op === "pointer/interpolate")) n.configuration.pointer.value[0] = UNRESOLVABLE;
    else if (kind === "easing-linear" && op === "pointer/interpolate") { n.values.p1.value = [1 / 3, 1 / 3]; n.values.p2.value = [2 / 3, 2 / 3]; }
    else if (kind === "duration-halved" && op === "pointer/interpolate") n.values.duration.value[0] = n.values.duration.value[0] / 2;
    else if (kind === "never-done" && op === "pointer/interpolate" && n.flows) delete n.flows.done;
    else if (kind === "anim-start-refused" && op === "animation/start") n.values.animation = { type: g.types.findIndex((t: J) => t.signature === "ref") };
    else if (kind === "anim-speed-halved" && op === "animation/start" && n.values.speed.value) n.values.speed.value[0] = n.values.speed.value[0] / 2;
    else if (kind === "anim-never-done" && op === "animation/start" && n.flows) delete n.flows.done;
    else if (kind === "anim-stop-ignored" && op === "animation/stop") n.values.animation = { type: g.types.findIndex((t: J) => t.signature === "ref") };
    else if (kind === "anim-stopAt-late" && op === "animation/stopAt" && n.values.stopTime.value) n.values.stopTime.value[0] = 100;
    else if (kind === "anim-err-swapped" && op.startsWith("animation/") && n.flows) { const { out, err } = n.flows; delete n.flows.out; delete n.flows.err; if (err) n.flows.out = err; if (out) n.flows.err = out; }
    else if (kind === "set-swapped" && (op === "pointer/set" || op === "pointer/interpolate") && n.flows) { const { out, err } = n.flows; delete n.flows.out; delete n.flows.err; if (err) n.flows.out = err; if (out) n.flows.err = out; }
    else if (kind === "set-wrong-property" && (op === "pointer/set" || op === "pointer/interpolate")) {
      const p = pointerOf(n);
      const last = p?.split("/").pop();
      if (p && last && SIBLING[last]) n.configuration.pointer.value[0] = p.slice(0, p.length - last.length) + SIBLING[last];
    }
  }
}

/** The mutants for the cells of a pointer module (one set of a chunked module per `set` value). */
export function ptrMutants(setCells: (p: Params) => CellDef[], sets: string[]): Mutant[] {
  const out: Mutant[] = [];
  // Render cost: one mutant per kind and asset (it rewrites every applicable cell at once), not one per cell.
  const agg = new Map<string, { kind: string; set: string; desc: string; covers: Set<string>; cells: number[] }>();
  for (const s of sets) {
    setCells({ set: s }).forEach((c, k) => {
      const ptrs = c.covers.filter((x) => x.startsWith("KHR_interactivity/pointer:"));
      if (!ptrs.length) return;
      const writable = ptrs.some((x) => access.get(x) === "rw");
      const base = [...ptrs, "KHR_interactivity/node:pointer/get", "KHR_interactivity/node:pointer/get.config:pointer", "KHR_interactivity/node:pointer/get.config:type"];
      const setIds = c.id.startsWith("pointer/interpolate") ? ["KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"] : ["KHR_interactivity/node:pointer/set", "KHR_interactivity/node:pointer/set.config:pointer", "KHR_interactivity/node:pointer/set.config:type"];
      const isInterp = c.id.startsWith("pointer/interpolate ");
      const isAnim = c.id.startsWith("animation") || c.id.startsWith("KHR_animation_pointer");
      const has = (id: string) => c.covers.includes(`KHR_interactivity/node:${id}`);
      const isErrInterp = c.id === "pointer/interpolate err";
      const isValidCell = isAnim || c.id.startsWith("isValid") || c.id === "template parameters" || c.id.startsWith("pointer/set err") || isErrInterp;
      const kinds: { kind: string; desc: string; covers: string[] }[] = [];
      if (!isErrInterp) kinds.push({ kind: "get-invalid", desc: "pointer/get of this cell's pointers reports isValid = false (value = type default)", covers: base });
      if (!isValidCell && writable) {
        kinds.push({ kind: "set-ignored", desc: "pointer/set of this cell's writable pointers does nothing (answers err)", covers: [...ptrs, ...setIds] });
        if (ptrs.some((x) => access.get(x) === "rw" && SIBLING[x.split("/").pop()!]))
          kinds.push({ kind: "set-wrong-property", desc: "pointer/set writes the sibling property of the same type (translation <-> scale, offset <-> scale, ...)", covers: [...ptrs, ...setIds] });
      }
      if (isAnim) {
        const AN = (ops: string[]) => ops.flatMap((o) => [`KHR_interactivity/node:${o}`]);
        if (c.id === "animation err flows") kinds.push({ kind: "anim-err-swapped", desc: "animation/start, stop and stopAt answer out for invalid input instead of err", covers: AN(["animation/start", "animation/stop", "animation/stopAt"]) });
        else {
          if (has("animation/start")) {
            kinds.push({ kind: "anim-start-refused", desc: "animation/start refuses the animation (err): it never plays", covers: [...ptrs, ...AN(["animation/start"])] });
            kinds.push({ kind: "anim-speed-halved", desc: "animation/start plays at half the requested speed", covers: [...ptrs, ...AN(["animation/start"])] });
            kinds.push({ kind: "anim-never-done", desc: "animation/start never activates its done flow", covers: [...ptrs, ...AN(["animation/start"])] });
          }
          if (has("animation/stop")) kinds.push({ kind: "anim-stop-ignored", desc: "animation/stop does nothing (err)", covers: [...ptrs, ...AN(["animation/stop"])] });
          if (has("animation/stopAt")) kinds.push({ kind: "anim-stopAt-late", desc: "animation/stopAt stops far too late", covers: [...ptrs, ...AN(["animation/stopAt"])] });
        }
      }
      if (isErrInterp) kinds.push({ kind: "set-swapped", desc: "pointer/interpolate answers out for invalid inputs instead of err", covers: [...ptrs, "KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"] });
      if (isInterp && !isErrInterp) {
        const ic = ["KHR_interactivity/node:pointer/interpolate", "KHR_interactivity/node:pointer/interpolate.config:pointer", "KHR_interactivity/node:pointer/interpolate.config:type"];
        kinds.push({ kind: "duration-halved", desc: "pointer/interpolate runs twice as fast (done early, progress ahead of the easing)", covers: [...ptrs, ...ic] });
        kinds.push({ kind: "never-done", desc: "pointer/interpolate never activates its done flow", covers: [...ptrs, ...ic] });
        if (!c.id.endsWith(" linear")) kinds.push({ kind: "easing-linear", desc: "pointer/interpolate ignores the control points (linear easing)", covers: [...ptrs, ...ic] });
      }
      // the reference interpreter already lets a write to these read-only pointers succeed (tests/interactivity.test.ts KNOWN_INTERPRETER_DEVIATIONS): the mutant cannot flip them headlessly
      if (!isValidCell && !writable && c.id !== "/materials/{}/doubleSided" && c.id !== "/nodes/{}/matrix") kinds.push({ kind: "set-swapped", desc: "pointer/set of a read-only pointer answers out instead of err", covers: [...ptrs, ...setIds] });
      for (const m of kinds) {
        const key = `${m.kind}|${s}`;
        const e = agg.get(key) ?? { kind: m.kind, set: s, desc: m.desc, covers: new Set<string>(), cells: [] };
        for (const x of m.covers) e.covers.add(x);
        e.cells.push(k);
        agg.set(key, e);
      }
    });
  }
  for (const e of agg.values()) {
    const id = `${e.kind}@all-${e.set}`;
    out.push({
      id, description: `${e.desc} (in ${e.cells.length} cells at once)`, covers: [...e.covers],
      mutate: (p: Params) => ({ ...p, mutant: id }),
      appliesTo: (p: Params) => String(p.set) === e.set,
      rewrite: (json: J) => { for (const k of e.cells) rewriteCell(e.kind, json, k); }
    });
  }
  return out;
}
