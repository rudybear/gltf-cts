/**
 * `interactivity.graph`: valid glTF assets whose KHR_interactivity graph is INVALID (Specification.adoc "Validation", l.5515-5744: "the interactivity
 * node is invalid and the graph MUST be rejected"). One asset per defect (axis `defect`): a rejected graph is rejected as a whole, so two defects in one
 * graph could not be told apart.
 *
 * The oracle is the inverse of the other interactivity cells (the mustRefuse idea, with a visible effect on a real property): the green check plate starts
 * IN FRONT of the red X, and the graph (a valid `event/onStart` -> `pointer/set` chain that moves the plate behind the backplate) would reveal the red X
 * when it runs. A conforming engine rejects the graph as a whole, so the chain never runs and the green check stays; an engine that ignores the defect and
 * runs the graph (or the valid part of it) shows the red X. The defect itself sits in a node the chain never uses, so only whole-graph rejection hides
 * nothing. (An engine without KHR_interactivity support also shows the green check: that is why the other interactivity assets exist, and why this
 * group's mutants render the same assets with the defect repaired and require the red X.)
 *
 * Mutant of every defect: the graph with the defect repaired, i.e. what a lenient engine executes. tests/interactivity.test.ts judges the assets with the
 * reference interpreter in strict mode (`validateExtension`, then run only a valid default graph); the render harness renders the mutants in every engine.
 *
 * `graphs-isolated` is the one positive case: two graphs, the default (`graph: 1`) is valid and reveals the check, graph 0 is invalid; an engine that lets
 * the invalid graph invalidate the others shows the red X. Its mutant selects the invalid graph.
 */
import { LAYER_DZ, addLabelQuad } from "../../cell/cell";
import { registerFeature } from "../registry";
import type { FeatureModule, Mutant, Params } from "../types";
import { ATLAS_TL, CHECK_LAYER, CHECK_SIZE, CHECK_TL, SAMPLES_128, addXPlate, geomImage } from "../geom/common";
import { REST_Z, TILE_W, gridSize, tileCenter } from "./asset";
import { graphOf } from "./mutants";
import { KNOWN, droppedCovers } from "./module";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const G = (x: string) => `KHR_interactivity/${x}`;
const B = (slug: string) => `KHR_interactivity/behaviour.${slug}`;
const PASS_Z = CHECK_LAYER * LAYER_DZ;

/** Type indices of the base graph. */
const T = { float3: 0, int: 1, float: 2, bool: 3, float2: 4 } as const;
/** Declaration indices of the base graph. */
const D = { onStart: 0, ptrSet: 1, add: 2, seq: 3 } as const;

interface Defect {
  id: string;
  label: string[];
  /** Specification.adoc line(s) of the rule. */
  spec: string;
  /** Validator code of the reference kernel (@gltfi/kernel validate.ts), for the docs. */
  code: string;
  /** Coverage ids the defect (and its repair) isolates; `invalid-graph-rejected` is added to all. */
  covers: string[];
  /** Introduce the defect into the base graph. */
  apply(g: J, ctx: { checkNode: number }): void;
  /** The graph a lenient engine executes: the defect repaired. */
  repair(g: J): void;
}

const addDecl = (g: J, d: J): number => g.declarations.push(d) - 1;
const addNode = (g: J, n: J): number => g.nodes.push(n) - 1;
const addVar = (g: J, v: J): number => (g.variables ??= []).push(v) - 1;
const keep = (arr: J[], pred: (x: J, i: number) => boolean): void => { for (let i = arr.length - 1; i >= 0; i--) if (!pred(arr[i], i)) arr.splice(i, 1); };

/** A float interpolate-style pointer: used by several defects. */
const ptrGet = (g: J, pointer: string, type: number): number => addNode(g, { declaration: ensureDecl(g, "pointer/get"), configuration: { pointer: { value: [pointer] }, type: { value: [type] } } });
function ensureDecl(g: J, op: string): number {
  let i = g.declarations.findIndex((d: J) => d.op === op);
  if (i < 0) i = addDecl(g, { op });
  return i;
}

export const GRAPH_DEFECTS: Defect[] = [
  {
    id: "flow-backward", label: ["flow to earlier node", "flow index < node"], spec: "l.5391-5395 (a flow target MUST be greater than the index of the current node: flows cannot form loops)", code: "GV156",
    covers: [B("graph-no-cycles"), G("graph.node.flowSocket.node"), G("graph.node.flows")],
    apply: (g) => { g.nodes[3].flows = { out: { node: 2, socket: "in" } }; },
    repair: (g) => { delete g.nodes[3].flows; }
  },
  {
    id: "flow-self-loop", label: ["flow to itself", "self activation"], spec: "l.5391-5395 (a node linked to itself would loop)", code: "GV156",
    covers: [B("graph-no-cycles"), G("graph.node.flowSocket.node")],
    apply: (g) => { g.nodes[3].flows = { out: { node: 3, socket: "in" } }; },
    repair: (g) => { delete g.nodes[3].flows; }
  },
  {
    id: "flow-node-out-of-range", label: ["flow to missing node", "index beyond nodes"], spec: "l.5391-5395 (the node index MUST be less than the number of nodes)", code: "GV025",
    covers: [G("graph.node.flowSocket.node")],
    apply: (g) => { g.nodes[3].flows = { out: { node: 99, socket: "in" } }; },
    repair: (g) => { delete g.nodes[3].flows; }
  },
  {
    id: "value-from-later-node", label: ["value from later node", "backward-only value edges"], spec: "l.5290-5296 (a value reference MUST name a node with a smaller index)", code: "GV022",
    covers: [B("value-reference-backwards"), G("graph.node.valueSocket.node"), G("graph.node.values")],
    apply: (g) => { g.nodes[2].values.a = { node: 3, socket: "value" }; },
    repair: (g) => { g.nodes[2].values.a = { type: T.int, value: [1] }; }
  },
  {
    id: "value-node-and-value", label: ["value: node and value", "both sources defined"], spec: "l.5290-5293 (if both node and value are defined the node is invalid)", code: "GV143",
    covers: [B("value-source-exclusive"), G("graph.node.valueSocket.value")],
    apply: (g) => { g.nodes[2].values.a = { node: 0, socket: "event", value: [1], type: T.int }; },
    repair: (g) => { g.nodes[2].values.a = { type: T.int, value: [1] }; }
  },
  {
    id: "value-socket-missing", label: ["value: unknown socket", "output socket absent"], spec: "l.5290-5300 (the socket id MUST name an output value socket of the referenced node)", code: "GV148",
    covers: [G("graph.node.valueSocket.socket")],
    apply: (g) => { g.nodes[2].values.a = { node: 0, socket: "nope" }; },
    repair: (g) => { g.nodes[2].values.a = { type: T.int, value: [1] }; }
  },
  {
    id: "value-reference-type-mismatch", label: ["value: type mismatch", "int declared, ref output"], spec: "l.5294-5350 (the declared type of a reference MUST match the output socket's type)", code: "GV149",
    covers: [B("socket-type-match"), G("graph.node.valueSocket.type")],
    apply: (g) => { g.nodes[2].values.a = { node: 0, socket: "event", type: T.int }; },
    repair: (g) => { g.nodes[2].values.a = { type: T.int, value: [1] }; }
  },
  {
    id: "input-socket-missing", label: ["input socket missing", "math/add without b"], spec: "l.5238-5242 (the values object MUST have a property for every input value socket)", code: "GV164",
    covers: [B("input-socket-required")],
    apply: (g) => { delete g.nodes[2].values.b; },
    repair: (g) => { g.nodes[2].values.b = { type: T.int, value: [2] }; }
  },
  {
    id: "input-socket-no-source", label: ["input without source", "values.b = {}"], spec: "l.5244-5247 (a value source (constant, type default or reference) is required; none defined: invalid)", code: "GV150",
    covers: [B("input-socket-required")],
    apply: (g) => { g.nodes[2].values.b = {}; },
    repair: (g) => { g.nodes[2].values.b = { type: T.int, value: [2] }; }
  },
  {
    id: "input-socket-type-mismatch", label: ["input types differ", "math/add int + float"], spec: "l.5252-5260 (the input types of math/add MUST match: no overload for int and float)", code: "GV165",
    covers: [B("socket-type-match")],
    apply: (g) => { g.nodes[2].values.b = { type: T.float, value: [2] }; },
    repair: (g) => { g.nodes[2].values.b = { type: T.int, value: [2] }; }
  },
  {
    id: "inline-value-length", label: ["inline float3, 2 values", "wrong element count"], spec: "l.4998-5043, l.5264-5270 (an inline value MUST have exactly the type's component count)", code: "GV152",
    covers: [B("value-array-length"), G("graph.node.valueSocket.value")],
    apply: (g) => { g.nodes[2].values = { a: { type: T.float3, value: [1, 2] }, b: { type: T.float3, value: [1, 2, 3] } }; },
    repair: (g) => { g.nodes[2].values = { a: { type: T.float3, value: [1, 2, 3] }, b: { type: T.float3, value: [1, 2, 3] } }; }
  },
  {
    id: "inline-int-range", label: ["inline int 2^31", "not a 32-bit int"], spec: "l.4998-5043 (an int value MUST be exactly representable as a 32-bit signed integer)", code: "GV152",
    covers: [B("int-32bit-representable")],
    apply: (g) => { g.nodes[2].values.a = { type: T.int, value: [2147483648] }; },
    repair: (g) => { g.nodes[2].values.a = { type: T.int, value: [2147483647] }; }
  },
  {
    id: "declaration-index-out-of-range", label: ["declaration index", "beyond declarations"], spec: "l.5217-5224 (the declaration index MUST be less than the number of declarations)", code: "GV020",
    covers: [B("node-declaration-index"), G("graph.node.declaration")],
    apply: (g) => { g.nodes[2].declaration = 99; },
    repair: (g) => { g.nodes[2].declaration = D.add; }
  },
  {
    id: "declaration-unknown-operation", label: ["unknown operation", "no extension named"], spec: "l.5089-5130 (an unknown op without an extension makes the graph invalid)", code: "GV126",
    covers: [B("declaration-required-op"), G("graph.declaration.op")],
    apply: (g) => { addDecl(g, { op: "cts/not_an_operation" }); },
    repair: (g) => { keep(g.declarations, (d) => d.op !== "cts/not_an_operation"); }
  },
  {
    id: "declaration-without-op", label: ["declaration without op", "{} in declarations"], spec: "l.5089-5130 (op is required)", code: "GV001",
    covers: [B("declaration-required-op"), G("graph.declaration.op")],
    apply: (g) => { addDecl(g, {}); },
    repair: (g) => { keep(g.declarations, (d) => Object.keys(d).length > 0); }
  },
  {
    id: "declaration-duplicate", label: ["duplicate declaration", "math/add twice"], spec: "l.5190-5206 (equal declarations MUST NOT appear twice)", code: "GV002",
    covers: [B("declaration-no-duplicates")],
    apply: (g) => { addDecl(g, { op: "math/add" }); },
    repair: (g) => { g.declarations.pop(); }
  },
  {
    id: "declaration-builtin-sockets", label: ["builtin with sockets", "inputValueSockets on math/mul"], spec: "l.5130-5190 (declarations of operations defined by the specification MUST NOT define value sockets)", code: "GV128",
    covers: [B("declaration-builtin-no-sockets"), G("graph.declaration.inputValueSockets")],
    apply: (g) => { addDecl(g, { op: "math/mul", inputValueSockets: { a: { type: T.int } } }); },
    repair: (g) => { g.declarations.pop(); }
  },
  {
    id: "declaration-socket-type-index", label: ["extension socket type", "type index beyond types"], spec: "l.5130-5190 (a socket type index MUST be less than the number of types)", code: "GV134",
    covers: [G("graph.declaration.valueSocket.type"), G("graph.declaration.outputValueSockets"), G("graph.declaration.extension")],
    apply: (g) => { addDecl(g, { op: "cts/extension_op", extension: "CTS_extension", outputValueSockets: { o: { type: 99 } } }); },
    repair: (g) => { g.declarations.pop(); }
  },
  {
    id: "type-duplicate", label: ["duplicate type", "int twice in types"], spec: "l.4938-4970 (the types array MUST NOT contain the same signature twice)", code: "GV105",
    covers: [B("type-table-unique-signatures"), G("graph.type.signature")],
    apply: (g) => { g.types.push({ signature: "int" }); },
    repair: (g) => { g.types.pop(); }
  },
  {
    id: "type-unknown-signature", label: ["type signature `Float`", "case-sensitive"], spec: "l.4938-4970 (signatures are case-sensitive: `Float` is no type)", code: "GV104",
    covers: [B("type-signature-valid"), G("graph.type.signature")],
    apply: (g) => { g.types.push({ signature: "Float" }); },
    repair: (g) => { g.types.pop(); }
  },
  {
    id: "variable-type-index", label: ["variable type index", "beyond types"], spec: "l.4972-5043 (the variable type index MUST be less than the number of types)", code: "GV010",
    covers: [G("graph.variable.type")],
    apply: (g) => { addVar(g, { type: 99 }); },
    repair: (g) => { g.variables.pop(); if (!g.variables.length) delete g.variables; }
  },
  {
    id: "variable-initial-value-length", label: ["variable initial value", "int with two values"], spec: "l.4998-5043 (an initial value has exactly the type's component count)", code: "GV111",
    covers: [B("value-array-length"), G("graph.variable.value")],
    apply: (g) => { addVar(g, { type: T.int, value: [1, 2] }); },
    repair: (g) => { g.variables.pop(); if (!g.variables.length) delete g.variables; }
  },
  {
    id: "event-duplicate-id", label: ["duplicate event id", "two events `cts.a`"], spec: "l.5043-5088 (custom event ids MUST be unique)", code: "GV116",
    covers: [G("graph.event.id")],
    apply: (g) => { g.events = [{ id: "cts.a" }, { id: "cts.a" }]; },
    repair: (g) => { delete g.events; }
  },
  {
    id: "event-reserved-socket-id", label: ["event socket `event`", "reserved id"], spec: "l.5043-5088 (custom events cannot define a value socket with id `event`)", code: "GV118",
    covers: [G("graph.event.values")],
    apply: (g) => { g.events = [{ values: { event: { type: T.int } } }]; },
    repair: (g) => { delete g.events; }
  },
  {
    id: "event-socket-type-index", label: ["event socket type", "type index beyond types"], spec: "l.5043-5088 (a value socket type index MUST be less than the number of types)", code: "GV011",
    covers: [G("graph.event.valueSocket.type")],
    apply: (g) => { g.events = [{ values: { x: { type: 99 } } }]; },
    repair: (g) => { delete g.events; }
  },
  {
    id: "event-socket-initial-value", label: ["event initial value", "int given a string"], spec: "l.4998-5043 (an initial value MUST conform to the socket's type)", code: "GV122",
    covers: [G("graph.event.valueSocket.value"), B("value-array-length")],
    apply: (g) => { g.events = [{ values: { x: { type: T.int, value: ["one"] } } }]; },
    repair: (g) => { delete g.events; }
  },
  {
    id: "event-index-out-of-range", label: ["event/send index", "no custom events defined"], spec: "l.4572-4635 (the event configuration MUST be less than the number of custom events)", code: "GV163",
    covers: [B("event-index-range"), G("graph.node.configuration"), G("graph.node.configurationValue.value")],
    apply: (g) => { addNode(g, { declaration: ensureDecl(g, "event/send"), configuration: { event: { value: [5] } } }); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "event/send"); }
  },
  {
    id: "variable-index-out-of-range", label: ["variable/get index", "no such variable"], spec: "l.3682-3760 (the variable configuration MUST be less than the number of variables)", code: "GV158",
    covers: [B("variable-index-valid"), G("graph.node.configuration")],
    apply: (g) => { addNode(g, { declaration: ensureDecl(g, "variable/get"), configuration: { variable: { value: [7] } } }); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "variable/get"); }
  },
  {
    id: "configuration-missing", label: ["configuration missing", "variable/get without variable"], spec: "l.305-321 (an operation without a default for a required configuration property is invalid when it is absent)", code: "GV027",
    covers: [B("config-defaults-fallback"), G("graph.node.configuration")],
    apply: (g) => { addNode(g, { declaration: ensureDecl(g, "variable/get") }); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "variable/get"); }
  },
  {
    id: "pointer-type-index", label: ["pointer/get type index", "beyond types"], spec: "l.4040-4060 (the type configuration MUST index the types array)", code: "GV157",
    covers: [B("pointer-type-config-range")],
    apply: (g) => { ptrGet(g, "/nodes/0/translation", 99); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "pointer/get"); }
  },
  {
    id: "pointer-template-syntax", label: ["pointer template", "no leading slash"], spec: "l.3893-3993 (the pointer MUST be a valid JSON pointer template)", code: "GV161",
    covers: [B("pointer-template-syntax"), G("graph.node.configurationValue.value")],
    apply: (g) => { ptrGet(g, "nodes/0/translation", T.float3); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "pointer/get"); }
  },
  {
    id: "pointer-template-duplicate-parameter", label: ["pointer template", "{a} used twice"], spec: "l.3893-3993 (duplicate template parameter ids are invalid)", code: "GV161",
    covers: [B("pointer-template-syntax")],
    apply: (g) => { ptrGet(g, "/nodes/{a}/children/{a}", T.int); },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "pointer/get"); }
  },
  {
    id: "pointer-set-value-parameter", label: ["pointer/set template", "parameter named value"], spec: "l.4096-4200 (a template parameter named like an input socket of pointer/set (`value`) is invalid)", code: "GV162",
    covers: [B("pointer-set-no-value-template")],
    apply: (g) => { addNode(g, { declaration: D.ptrSet, configuration: { pointer: { value: ["/nodes/{value}/translation"] }, type: { value: [T.float3] } }, values: { value: { type: T.float3, value: [0, 0, 0] } } }); },
    repair: (g) => { g.nodes.pop(); }
  },
  {
    id: "variable-interpolate-int", label: ["variable/interpolate", "int variable"], spec: "l.3794-3799 (variable/interpolate rejects bool, int and ref variables)", code: "GV159",
    covers: [B("variable-interpolate-types")],
    apply: (g) => {
      const v = addVar(g, { type: T.int, value: [0] });
      addNode(g, { declaration: ensureDecl(g, "variable/interpolate"), configuration: { variable: { value: [v] }, useSlerp: { value: [false] } }, values: { value: { type: T.int, value: [1] }, duration: { type: T.float, value: [1] }, p1: { type: T.float2, value: [0, 0] }, p2: { type: T.float2, value: [1, 1] } } });
    },
    repair: (g) => { g.nodes.pop(); g.variables.pop(); delete g.variables; keep(g.declarations, (d) => d.op !== "variable/interpolate"); }
  },
  {
    id: "variable-interpolate-slerp-float", label: ["variable/interpolate", "useSlerp on a float"], spec: "l.3794-3799 (useSlerp MUST NOT be true unless the variable is float4)", code: "GV160",
    covers: [B("variable-interpolate-types")],
    apply: (g) => {
      const v = addVar(g, { type: T.float, value: [0] });
      addNode(g, { declaration: ensureDecl(g, "variable/interpolate"), configuration: { variable: { value: [v] }, useSlerp: { value: [true] } }, values: { value: { type: T.float, value: [1] }, duration: { type: T.float, value: [1] }, p1: { type: T.float2, value: [0, 0] }, p2: { type: T.float2, value: [1, 1] } } });
    },
    repair: (g) => { g.nodes.pop(); g.variables.pop(); delete g.variables; keep(g.declarations, (d) => d.op !== "variable/interpolate"); }
  },
  {
    id: "pointer-interpolate-int", label: ["pointer/interpolate", "int-typed pointer"], spec: "l.4203 (pointer/interpolate rejects bool, int and ref typed pointers at load time)", code: "GV159",
    covers: [B("pointer-interpolate-types")],
    apply: (g) => {
      addNode(g, { declaration: ensureDecl(g, "pointer/interpolate"), configuration: { pointer: { value: ["/nodes.length"] }, type: { value: [T.int] } }, values: { value: { type: T.int, value: [1] }, duration: { type: T.float, value: [1] }, p1: { type: T.float2, value: [0, 0] }, p2: { type: T.float2, value: [1, 1] } } });
    },
    repair: (g) => { g.nodes.pop(); keep(g.declarations, (d) => d.op !== "pointer/interpolate"); }
  }
];

/** Coverage ids of the module. */
const OK = (ids: string[]): string[] => ids.filter((id) => (KNOWN.has(id) ? true : (droppedCovers.add(id), false)));
const ID_GRAPHS_ISOLATED = "graphs-isolated";
const ALL_IDS = [...GRAPH_DEFECTS.map((d) => d.id), ID_GRAPHS_ISOLATED];
const coversOf = (id: string): string[] => (id === ID_GRAPHS_ISOLATED ? [B("graphs-isolated"), G("graph")] : [...GRAPH_DEFECTS.find((d) => d.id === id)!.covers, B("invalid-graph-rejected")]);

/** The valid base graph: onStart -> pointer/set (the check plate behind the backplate); nodes 2 (math/add int) and 3 (flow/sequence) are not connected to it. */
function baseGraph(checkNode: number, cx: number, cy: number): J {
  return {
    types: [{ signature: "float3" }, { signature: "int" }, { signature: "float" }, { signature: "bool" }, { signature: "float2" }],
    declarations: [{ op: "event/onStart" }, { op: "pointer/set" }, { op: "math/add" }, { op: "flow/sequence" }],
    nodes: [
      { declaration: D.onStart, flows: { out: { node: 1, socket: "in" } } },
      { declaration: D.ptrSet, configuration: { pointer: { value: [`/nodes/${checkNode}/translation`] }, type: { value: [T.float3] } }, values: { value: { type: T.float3, value: [cx, cy, REST_Z] } } },
      { declaration: D.add, values: { a: { type: T.int, value: [1] }, b: { type: T.int, value: [2] } } },
      { declaration: D.seq }
    ]
  };
}

const MARKER = "c00";

function buildDefect(id: string): { build(p: Params, cell: import("../../cell/cell").CellBuilder): void } {
  return {
    build(_p, cell) {
      const doc = cell.scene.doc;
      const [cx, cy] = tileCenter(0, 1);
      const isolated = id === ID_GRAPHS_ISOLATED;
      addXPlate(cell);
      const xNode = doc.json.nodes.length - 1;
      doc.json.nodes[xNode].translation = [cx, cy, LAYER_DZ];
      doc.json.nodes[xNode].name = `x.${id}`;
      // refusal cells: the green check starts in front of the X; the isolated-graphs cell is a normal reveal (starts behind the backplate)
      const checkNode = cell.addQuad({
        name: `check.${id}`, center: [cx, cy], size: [CHECK_SIZE, CHECK_SIZE], layer: CHECK_LAYER,
        material: { name: "check", image: { name: ATLAS_TL, image: geomImage(ATLAS_TL)! }, sampler: { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 } }, uv: CHECK_TL
      });
      doc.json.nodes[checkNode].translation = [cx, cy, isolated ? REST_Z : PASS_Z];
      const lbl = addLabelQuad(cell.scene, `label.${id}`, GRAPH_DEFECTS.find((d) => d.id === id)?.label ?? ["graphs isolated", "default graph 1 runs"], TILE_W - 0.1, 0.42, { scale: 2 });
      doc.json.nodes[lbl.node].translation = [cx, Math.round((cy - 0.5 - 0.04 - lbl.h / 2) * 1e4) / 1e4, 0.001];
      cell.addChild(lbl.node);
      const g = baseGraph(checkNode, cx, cy);
      let ext: J;
      if (isolated) {
        // graph 0 is invalid (a duplicate declaration), graph 1 reveals the check; `graph` selects graph 1
        const bad = JSON.parse(JSON.stringify(g));
        bad.declarations.push({ op: "math/add" });
        const good = JSON.parse(JSON.stringify(g));
        good.nodes[1].values.value.value = [cx, cy, PASS_Z];
        ext = { graphs: [bad, good], graph: 1 };
      } else {
        GRAPH_DEFECTS.find((d) => d.id === id)!.apply(g, { checkNode });
        ext = { graphs: [g] };
      }
      doc.json.extensions = { ...(doc.json.extensions ?? {}), KHR_interactivity: ext };
      // refusal cells use the mustRefuse oracle (the red X must NOT be visible): an engine that rejects the graph by failing to load the asset passes as well as one that
      // loads it and ignores the graph; only an engine that RUNS the graph (the plate moves behind the backplate and the red X shows) fails
      cell.addMarker(isolated ? {
        id: MARKER, oracle: "occlude", box: cell.boxOf([cx, cy], [CHECK_SIZE, CHECK_SIZE], CHECK_LAYER), expected: "green", samplePoints: SAMPLES_128,
        sim: { cell: id, pointer: `/nodes/${checkNode}/translation`, value: [cx, cy, PASS_Z], strict: true }
      } : {
        id: MARKER, oracle: "mustRefuse", box: cell.boxOf([cx, cy], [CHECK_SIZE, CHECK_SIZE], CHECK_LAYER), expected: "green", samplePoints: SAMPLES_128,
        sim: { cell: id, pointer: `/nodes/${checkNode}/translation`, refuse: true }
      });
    }
  };
}

const mutants = (): Mutant[] => [
  ...GRAPH_DEFECTS.map((d): Mutant => ({
    id: `repaired@${d.id}`,
    description: `the defect is ignored: the graph without it (${d.code}) is executed, so the chain hides the green check`,
    covers: coversOf(d.id),
    mutate: (p: Params) => ({ ...p, mutant: `repaired@${d.id}` }),
    appliesTo: (p: Params) => p.defect === d.id,
    rewrite: (json: J) => d.repair(graphOf(json))
  })),
  {
    id: "default-graph-ignored", description: "the engine runs graph 0 (invalid) instead of the selected default graph: an invalid graph in the array invalidates the extension", covers: coversOf(ID_GRAPHS_ISOLATED),
    mutate: (p: Params) => ({ ...p, mutant: "default-graph-ignored" }), appliesTo: (p: Params) => p.defect === ID_GRAPHS_ISOLATED,
    rewrite: (json: J) => { json.extensions.KHR_interactivity.graph = 0; }
  }
];

export const interactivityGraph: FeatureModule = registerFeature({
  id: "interactivity.graph", group: "Interactivity_Graph",
  summary: "Valid glTF assets with an INVALID KHR_interactivity graph (cycles, forward value links, missing declarations / inputs, type and index errors, bad pointer templates, ...): the graph MUST be rejected as a whole, so the green check plate stays in front of the red X (a graph that runs would hide it). Plus one asset with an invalid non-default graph next to a valid default graph that must still run.",
  axes: [{ name: "defect", values: ALL_IDS }],
  oracle: "mustRefuse",
  sheet: false,
  covers: [...new Set(OK(ALL_IDS.flatMap(coversOf)))],
  coverWhere: Object.fromEntries([...new Set(OK(ALL_IDS.flatMap(coversOf)))].map((x) => [x, { defect: ALL_IDS.filter((id) => coversOf(id).includes(x)) }])),
  extensionsUsed: ["KHR_interactivity"],
  cellSize: () => gridSize(1),
  pixelWidth: 1500,
  interactivity: () => ({ duration: 0.4, tickHz: 60 }),
  tags: (p) => [String(p.defect)],
  build: (p, cell) => buildDefect(String(p.defect)).build(p, cell),
  mutants: mutants()
});
void ({} as Params);
