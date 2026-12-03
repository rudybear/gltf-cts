/**
 * KHR_interactivity behaviour-graph builder (browser-safe; JSON out, no engine).
 *
 * Spec: Specification.adoc "JSON Syntax" (l.4887-5513): a graph has `types`, `variables`, `events`, `declarations`, `nodes`;
 * empty arrays are omitted (l.4893); one declaration per operation (equal declarations are invalid, l.5170); an input value socket
 * is an inline `{type, value:[..]}` (l.5264), a reference `{node, socket}` to an EARLIER node (l.5294, "less than the index of the
 * current node") or a type default `{type}` (l.5348); an output flow `{node, socket}` points to a LATER node (l.5385-5395,
 * "greater than the index of the current node"); configuration values are `{value:[..]}` (l.5451).
 *
 * JSON cannot hold NaN / Infinity / -0 literals, so `f()` builds those with `math/NaN`, `math/Inf`, `math/neg` nodes.
 */

export type Sig = "bool" | "float" | "float2" | "float3" | "float4" | "float2x2" | "float3x3" | "float4x4" | "int" | "ref";

/** Component count of a value type (flat, vectors XYZW, matrices column-major: spec l.4986-4990). */
export const SIG_LEN: Record<Sig, number> = { bool: 1, float: 1, float2: 2, float3: 3, float4: 4, float2x2: 4, float3x3: 9, float4x4: 16, int: 1, ref: 1 };
export const FLOAT_VEC: Sig[] = ["float", "float2", "float3", "float4"];
export const FLOAT_MAT: Sig[] = ["float2x2", "float3x3", "float4x4"];
export const FLOAT_ALL: Sig[] = [...FLOAT_VEC, ...FLOAT_MAT];
export const ALL_SIGS: Sig[] = ["bool", "float", "float2", "float3", "float4", "float2x2", "float3x3", "float4x4", "int", "ref"];

/** An output value socket of an earlier node. */
export interface Sock {
  node: number;
  socket: string;
}
/** An inline constant. */
export interface Lit {
  sig: Sig;
  value: (number | boolean | string)[];
}
export type Src = Sock | Lit;
export const isSock = (s: Src): s is Sock => "node" in s;

/** Operations defined by KHR_node_selectability / KHR_node_hoverability: the declaration needs `extension` and the output value sockets (their READMEs, "Interaction with KHR_interactivity"). */
export const EXTENSION_OPS: Record<string, { extension: string; outputs: Record<string, Sig> }> = {
  "event/onSelect": { extension: "KHR_node_selectability", outputs: { selectedNode: "ref", controllerIndex: "int", selectionPoint: "float3", selectionRayOrigin: "float3", event: "ref" } },
  "event/onHoverIn": { extension: "KHR_node_hoverability", outputs: { hoveredNode: "ref", controllerIndex: "int", event: "ref" } },
  "event/onHoverOut": { extension: "KHR_node_hoverability", outputs: { hoveredNode: "ref", controllerIndex: "int", event: "ref" } }
};

export interface GNode {
  declaration: number;
  configuration?: Record<string, { value: (number | boolean | string)[] }>;
  values?: Record<string, unknown>;
  flows?: Record<string, { node: number; socket?: string }>;
  /** `extras.cts` names the cell whose operation this node is (the node under test); graph mutants (mutantsTable.ts) rewrite only tagged nodes. */
  extras?: { cts?: string; sem?: string };
}

export interface NodeOpts {
  config?: Record<string, number | boolean | string | (number | boolean | string)[]>;
  values?: Record<string, Src>;
  flows?: Record<string, number | { node: number; socket?: string }>;
}

export class GraphBuilder {
  types: { signature: string }[] = [];
  decls: { op: string; extension?: string; outputValueSockets?: Record<string, { type: number }> }[] = [];
  nodes: GNode[] = [];
  variables: { type: number; name?: string; value?: (number | boolean | string)[] }[] = [];
  events: { id?: string; name?: string; values?: Record<string, { type: number; value?: (number | boolean | string)[] }> }[] = [];
  /** Omit the default sockets ("value" of a value reference, "in" of a flow target) like the spec allows; only the interactivity.defaults cells do. */
  omitDefaults = false;
  private nanNode = -1;
  private infNode = -1;
  private ninfNode = -1;

  type(sig: Sig): number {
    let i = this.types.findIndex((t) => t.signature === sig);
    if (i < 0) i = this.types.push({ signature: sig }) - 1;
    return i;
  }
  decl(op: string): number {
    let i = this.decls.findIndex((d) => d.op === op);
    if (i < 0) {
      // operations of additional interactivity extensions carry `extension` and their output sockets (spec l.5108-5160)
      const ext = EXTENSION_OPS[op];
      i = this.decls.push(ext ? { op, extension: ext.extension, outputValueSockets: Object.fromEntries(Object.entries(ext.outputs).map(([k, sig]) => [k, { type: this.type(sig) }])) } : { op }) - 1;
    }
    return i;
  }

  // ---- constants --------------------------------------------------------------
  lit(sig: Sig, value: (number | boolean | string)[]): Lit {
    return { sig, value };
  }
  i(n: number): Src {
    return { sig: "int", value: [n] };
  }
  b(v: boolean): Src {
    return { sig: "bool", value: [v] };
  }
  /** Null reference (type default of `ref`). */
  nullRef(): Src {
    return { sig: "ref", value: [] };
  }
  /** A float constant; NaN, +-Infinity and -0 cannot be JSON literals, so they come from math nodes. */
  f(x: number): Src {
    if (Number.isNaN(x)) {
      if (this.nanNode < 0) this.nanNode = this.node("math/NaN");
      return this.out(this.nanNode);
    }
    if (x === Infinity) {
      if (this.infNode < 0) this.infNode = this.node("math/Inf");
      return this.out(this.infNode);
    }
    if (x === -Infinity) {
      if (this.ninfNode < 0) this.ninfNode = this.node("math/neg", { values: { a: this.f(Infinity) } });
      return this.out(this.ninfNode);
    }
    if (Object.is(x, -0)) return this.out(this.node("math/neg", { values: { a: { sig: "float", value: [0] } } }));
    return { sig: "float", value: [x] };
  }
  /** A floatN / floatNxN constant (inline when every component is a JSON number, else built with combine nodes). */
  vec(sig: Sig, comps: number[]): Src {
    if (SIG_LEN[sig] !== comps.length) throw new Error(`${sig} needs ${SIG_LEN[sig]} components, got ${comps.length}`);
    if (sig === "float") return this.f(comps[0]);
    if (comps.every((c) => Number.isFinite(c) && !Object.is(c, -0))) return { sig, value: comps };
    const op = ({ float2: "math/combine2", float3: "math/combine3", float4: "math/combine4", float2x2: "math/combine2x2", float3x3: "math/combine3x3", float4x4: "math/combine4x4" } as Record<string, string>)[sig];
    const names = "abcdefghijklmnop";
    const values: Record<string, Src> = {};
    comps.forEach((c, k) => (values[names[k]] = this.f(c)));
    return this.out(this.node(op, { values }));
  }
  /** Constant of any value type from its flat component list. */
  konst(sig: Sig, v: number | boolean | number[]): Src {
    if (sig === "bool") return this.b(v as boolean);
    if (sig === "int") return this.i(v as number);
    if (sig === "ref") return this.nullRef();
    return this.vec(sig, Array.isArray(v) ? v : [v as number]);
  }

  // ---- nodes ------------------------------------------------------------------
  node(op: string, o: NodeOpts = {}): number {
    const n: GNode = { declaration: this.decl(op) };
    if (o.config) n.configuration = Object.fromEntries(Object.entries(o.config).map(([k, v]) => [k, { value: Array.isArray(v) ? v : [v] }]));
    if (o.values && Object.keys(o.values).length) n.values = Object.fromEntries(Object.entries(o.values).map(([k, v]) => [k, this.src(v)]));
    if (o.flows) n.flows = Object.fromEntries(Object.entries(o.flows).map(([k, v]) => [k, typeof v === "number" ? { node: v } : v]));
    this.nodes.push(n);
    return this.nodes.length - 1;
  }
  /** Value-socket JSON of a source. A `ref` literal with no value is the type default (null reference). */
  private src(s: Src): unknown {
    if (isSock(s)) return this.omitDefaults && s.socket === "value" ? { node: s.node } : { node: s.node, socket: s.socket };
    const t = this.type(s.sig);
    return s.value.length ? { type: t, value: s.value } : { type: t };
  }
  out(node: number, socket = "value"): Sock {
    return { node, socket };
  }
  /** Add a node and return its (default) output socket. */
  val(op: string, values: Record<string, Src>, config?: NodeOpts["config"]): Sock {
    return this.out(this.node(op, { values, config }));
  }
  /** Mark node `n` as the operation under test of cell `cellId` (`extras.cts`). */
  tag(n: number, cellId: string): number {
    this.nodes[n].extras = { ...this.nodes[n].extras, cts: cellId };
    return n;
  }
  /** Give node `n` a role name (`extras.sem`) that the graph rewrites of the semantics module (semanticsCases.ts) look for. */
  role(n: number, name: string): number {
    this.nodes[n].extras = { ...this.nodes[n].extras, sem: name };
    return n;
  }
  /** Connect an output flow socket to the `in` (or named) input flow of a LATER node. */
  link(from: number, socket: string, to: number, toSocket?: string): void {
    if (to <= from) throw new Error(`flow ${from}.${socket} -> ${to}: target must be a later node`);
    const n = this.nodes[from];
    // the input socket is written explicitly even when it is the default "in" (spec l.5398 allows omitting it; the reference interpreter drops the default for some queued flows, see tests/interactivity.test.ts)
    (n.flows ??= {})[socket] = this.omitDefaults && (toSocket ?? "in") === "in" ? { node: to } : { node: to, socket: toSocket ?? "in" };
  }
  variable(sig: Sig, value?: (number | boolean | string)[] | number | boolean, name?: string): number {
    const v: GraphBuilder["variables"][number] = { type: this.type(sig) };
    if (name) v.name = name;
    if (value !== undefined) v.value = Array.isArray(value) ? value : [value];
    this.variables.push(v);
    return this.variables.length - 1;
  }
  event(id: string | undefined, values?: Record<string, { sig: Sig; value?: (number | boolean | string)[] }>, name?: string): number {
    const e: GraphBuilder["events"][number] = {};
    if (id !== undefined) e.id = id;
    if (name) e.name = name;
    if (values) e.values = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { type: this.type(v.sig), ...(v.value ? { value: v.value } : {}) }]));
    this.events.push(e);
    return this.events.length - 1;
  }

  // ---- common expression helpers (pure value nodes) -------------------------------
  and(parts: Src[]): Src {
    if (!parts.length) return this.b(true);
    return parts.reduce((acc, p) => this.val("math/and", { a: acc, b: p }));
  }
  or2(a: Src, b: Src): Src {
    return this.val("math/or", { a, b });
  }
  not(a: Src): Src {
    return this.val("math/not", { a });
  }
  eq(a: Src, b: Src): Src {
    return this.val("math/eq", { a, b });
  }
  get(variable: number): Src {
    return this.out(this.node("variable/get", { config: { variable } }));
  }

  /** The graph object of the extension (empty arrays omitted, spec l.4893). */
  toJSON(): Record<string, unknown> {
    const g: Record<string, unknown> = {};
    if (this.types.length) g.types = this.types;
    if (this.variables.length) g.variables = this.variables;
    if (this.events.length) g.events = this.events;
    if (this.decls.length) g.declarations = this.decls;
    if (this.nodes.length) g.nodes = this.nodes;
    return g;
  }
}

/** The `extensions.KHR_interactivity` object of an asset holding one graph. */
export const extensionOf = (g: GraphBuilder | Record<string, unknown>): Record<string, unknown> => ({ graphs: [g instanceof GraphBuilder ? g.toJSON() : g] });
