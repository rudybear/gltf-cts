/**
 * Normative behaviours of KHR_interactivity (extensions/2.0/Khronos/KHR_interactivity/Specification.adoc at the catalogue's
 * commit; `l.N` cites that file). Cross-cutting rules only: each node's own semantics are covered by its `node:` item.
 * Titles are short paraphrases. Ids: KHR_interactivity/behaviour.<slug>.
 */
import { eb } from "./ext-behaviour-helper";
import type { SpecItem } from "./types";

const X = "KHR_interactivity";
const b = (slug: string, area: string, title: string, lines: string, extra: Partial<SpecItem> = {}): SpecItem => eb(X, slug, area, title, `Specification.adoc l.${lines}`, extra);

const LIFE = "Behaviours: lifecycle & events";
const GRAPH = "Behaviours: graph & validation";
const TYPES = "Behaviours: type system";
const NUM = "Behaviours: numerics";
const FLOW = "Behaviours: flow";
const VARS = "Behaviours: variables";
const OM = "Behaviours: Object Model";
const ANIM = "Behaviours: animation";
const SOCK = "Behaviours: sockets & configuration";

export const INTERACTIVITY_BEHAVIOURS: SpecItem[] = [
  // lifecycle, ticks, events
  b("onstart-before-first-tick", LIFE, "Every event/onStart node activates (in JSON order) before the first event/onTick activation", "4462-4500"),
  b("onstart-after-load", LIFE, "onStart fires once all asset resources are loaded and ready for rendering and interaction", "4462-4478"),
  b("onstart-same-event-ref", LIFE, "All event/onStart nodes of a graph return the same event reference", "4462-4478"),
  b("tick-first-values", LIFE, "On the first tick timeSinceStart is 0 and timeSinceLastTick stays NaN; afterwards both advance with real time", "4479-4500"),
  b("tick-at-most-once-per-frame", LIFE, "At most one tick per rendered frame; all onTick nodes see the same outputs within a tick, activated in JSON order", "4479-4500"),
  b("event-activation-order-json", LIFE, "Several nodes for the same event (onStart, onTick, event/receive of one index) activate sequentially in JSON order", "4466-4600"),
  b("stop-propagation-immediate", LIFE, "event/stopPropagation with stopImmediate=true cancels the not-yet-activated handlers of the same event; false only cancels transitive ones", "4504-4547"),
  b("stop-propagation-invalid-ref", LIFE, "event/stopPropagation with a non-event reference just activates out", "4504-4547"),
  b("custom-event-send-receive", LIFE, "event/send emits the custom event with its input values and event/receive nodes of that index activate with those outputs", "4548-4635"),
  b("custom-event-values-reset", LIFE, "event/receive outputs not set by an external sender are reset to initial / type-default values on every activation", "4572-4590", { testable: false, note: "needs an external environment that originates the event and sets only some of its values; the harness has no host-side event API, a graph's own event/send always supplies every value" }),
  b("custom-event-loop", LIFE, "Custom events can create asynchronous loops: an event sent by a graph is delivered on a later activation, not re-entrantly", "348-356", { note: "delivery timing is application-specific; only the observable ordering is testable" }),
  b("event-index-range", LIFE, "event/send and event/receive configuration must be a valid custom event index, otherwise the graph is rejected", "4572-4635"),
  // graph / validation
  b("graph-no-cycles", GRAPH, "Behaviour graphs have no directed cycles: a flow link must target a node with a greater index", "178-186, 5375-5420"),
  b("graph-selection", GRAPH, "The graph property selects the default graph (implicitly 0); an out-of-range value means the extension object is invalid", "4930-4936", { testable: false, note: "host policy: invalid selection may be treated as no interactivity" }),
  b("graphs-isolated", GRAPH, "Graphs in the graphs array are isolated; one invalid graph does not invalidate the others", "4887-4900"),
  b("invalid-graph-rejected", GRAPH, "A graph with any invalid node, variable, event, type or declaration must be rejected as a whole, not partially run", "5515-5744"),
  b("empty-arrays-omitted", GRAPH, "Empty JSON arrays must be omitted (not written as [])", "4898-4900", { testable: false, note: "serialisation rule for authors" }),
  b("animations-not-autoplay", GRAPH, "When an asset has a behaviour graph, all glTF animations are graph-controlled and must not play automatically", "182-186"),
  b("unsupported-op-noop", GRAPH, "An operation the runtime does not support becomes a no-op: flows ignored, outputs type-default", "339-346"),
  b("declaration-required-op", GRAPH, "A declaration without op, or with an unknown op and no extension name, rejects the graph", "5089-5206"),
  b("declaration-no-duplicates", GRAPH, "Equal declarations (same op, extension and socket types) must not appear twice", "5190-5206"),
  b("declaration-builtin-no-sockets", GRAPH, "Declarations of built-in operations must not define their own value sockets; extension operations must", "5089-5206"),
  b("node-declaration-index", GRAPH, "A node must reference an existing declaration; out of range rejects the graph", "5217-5260"),
  b("graph-limits-reject", GRAPH, "Exceeding implementation-defined static limits (nodes, variables, events, sockets) rejects the graph", "384-401", { testable: false, note: "limits are implementation-defined" }),
  b("dynamic-limits-err-flow", GRAPH, "Exceeding dynamic limits (active animations, delays, interpolations) yields the err output flow, not a crash", "402-411", { testable: false, note: "the limits are implementation-defined and an engine may report them as unlimited (2147483647): there is no portable number of simultaneous delays, animations or interpolations that must fail" }),
  // type system
  b("type-table-unique-signatures", TYPES, "The types array must not contain the same non-custom signature twice", "4938-4970"),
  b("type-signature-valid", TYPES, "Type signatures are case-sensitive: one of the defined value types or custom", "4938-4970"),
  b("type-default-values", TYPES, "Type-default values: false, NaN components for floats and matrices, 0 for int, null for ref", "364-383"),
  b("value-array-length", TYPES, "A literal value array must match the type's component count and element kinds (bool, number, int-representable, JSON pointer for ref)", "4998-5043"),
  b("int-32bit-representable", TYPES, "int literals must be exactly representable as 32-bit signed integers", "4998-5043"),
  b("float-double-precision", TYPES, "float is IEEE-754 double precision; int is 32-bit two's complement", "268-304"),
  b("matrix-column-major", TYPES, "Matrix values are flat arrays whose element order is defined by the spec's combine/extract ordering", "2276-2453", { note: "element order is probed through math/combine and math/extract nodes" }),
  b("custom-type-extension", TYPES, "A custom type signature needs semantics from an additional extension", "4965-4970", { testable: false, note: "needs a third-party extension" }),
  // sockets & configuration
  b("input-socket-required", SOCK, "Every input value socket must have an inline value, a node reference, or a type-default; missing values reject the node", "5264-5350"),
  b("socket-type-match", SOCK, "A node reference's declared type must match the referenced output socket's type, otherwise the graph is rejected", "5294-5350"),
  b("value-source-exclusive", SOCK, "An input socket must not have both value and node", "5294-5350"),
  b("value-reference-backwards", SOCK, "A value link may only reference a node with a smaller index", "5294-5350"),
  b("default-socket-value", SOCK, "An omitted socket property on a value reference means the output socket named value", "5294-5350"),
  b("flow-default-socket-in", SOCK, "An omitted socket in a flow link targets the input flow in", "5375-5420"),
  b("flow-unconnected-noop", SOCK, "Activating an unconnected output flow, or one linking to a missing input flow, does nothing", "5375-5420"),
  b("flow-extra-entries-ignored", SOCK, "Entries in flows or values that match no socket are ignored but must still validate", "5375-5420"),
  b("socket-order-utf16", SOCK, "Socket ids that need an order (flow/sequence, flow/multiGate) sort by UTF-16 code units: 10 < 9", "234-267"),
  b("socket-id-scopes", SOCK, "The four socket kinds have separate id scopes (a node can have both an input and an output flow called in)", "225-233"),
  b("config-defaults-fallback", SOCK, "An absent or invalid configuration falls back to the operation's default; ops without a default reject the graph", "305-321"),
  b("config-unknown-ignored", SOCK, "Configuration properties an operation does not define are ignored", "305-321"),
  b("config-int-array-sockets", SOCK, "Configuration-derived sockets (math/switch, flow/switch cases; variable/set variables) are generated per the spec procedure, deduplicated and sorted as decimal strings", "972-1060, 3301-3364, 3709-3760"),
  b("output-values-retained", SOCK, "Output value sockets retain their values until a node with flow sockets runs (observable with math/random)", "205-215"),
  // numerics
  b("nan-inf-propagation", NUM, "Math nodes propagate NaN and infinity componentwise as specified per operation", "416-470, 1477-1750"),
  b("round-half-away", NUM, "math/round rounds half-way cases away from zero and yields negative zero for values in (-0.5, 0)", "555-581"),
  b("negative-zero-ordering", NUM, "min/max treat -0 as less than +0; comparisons treat them as equal", "705-760, 857-858"),
  b("float-componentwise", NUM, "floatN and floatNxN operations act per component, all sockets of a node share one type", "416-420"),
  b("matrix-mul-vs-matmul", NUM, "math/mul on matrices is per-element; math/matMul is the matrix product", "638-660, 1801-1824"),
  b("int-overflow-wraps", NUM, "int add, sub, mul, neg and abs wrap on overflow; -2147483648 / -1 stays -2147483648", "2454-2650"),
  b("int-division-by-zero", NUM, "Integer division and remainder by zero give 0; division truncates toward zero", "2611-2668"),
  b("int-shift-masking", NUM, "Shifts use only the low 5 bits of the count; right shift is arithmetic; results are truncated to 32 bits", "2829-2856"),
  b("int-bit-counting", NUM, "clz of 0 is 32 and of a negative is 0; ctz and popcnt follow two's complement", "2857-2915"),
  b("float-to-int-wrap", NUM, "type/floatToInt truncates toward zero and wraps modulo 2^32; zero, infinity and NaN give 0", "3236-3260"),
  b("int-to-float-no-negative-zero", NUM, "type/intToFloat must not produce negative zero", "3192-3212"),
  b("random-stable-between-flows", NUM, "math/random returns one value per access epoch: two reads without an intervening flow activation return the same value, in [0, 1)", "1062-1090"),
  b("approximate-ops-thresholds", NUM, "Quaternion/vector ops with degenerate inputs (zero-length, colinear, near +-1 dot) follow the spec's fallback branches", "1684-1748, 2114-2275"),
  b("invalid-result-flags", NUM, "math/inverse (singular or non-finite determinant) and math/normalize (zero, NaN or infinite length) return zeros with isValid=false; math/matDecompose has no flag and falls back to identity rotation for degenerate columns", "1522-1547, 1779-1800, 1896-1912"),
  b("degenerate-quat-from-directions", NUM, "math/quatFromDirections: parallel directions give the identity quaternion (w = +-1, xyz = 0); antiparallel directions give w = 0 and a unit xyz perpendicular to a", "2134-2141"),
  b("degenerate-quat-to-axis-angle", NUM, "math/quatToAxisAngle: |w| close to one gives angle 0 and an axis-aligned unit axis; otherwise the formulas apply to the unnormalized input (NaN where the square root is NaN)", "2095-2105"),
  b("degenerate-slerp-fallbacks", NUM, "math/slerp (float2, float3) with a zero-length operand, and float3 with parallel or antiparallel operands, and math/quatSlerp with parallel or antipodal quaternions, use the spec's fallback branches instead of dividing by sin(0)", "1700-1703, 1731-1741, 2247-2257"),
  b("degenerate-up-forward-colinear", NUM, "math/quatFromUpForward with colinear up and forward uses a unit direction perpendicular to forward and still maps +Z to forward", "2180-2182"),
  b("degenerate-matdecompose", NUM, "math/matDecompose: a zero, infinite or NaN column length gives scale (sx, sy, sz) and an identity rotation; a negative determinant moves one or three signs into the scale so that recomposition reproduces the matrix; shear is implementation-defined", "1906-1936"),
  b("clamp-reversed-bounds", NUM, "math/clamp is min(max(a, min(b, c)), max(b, c)) and so handles b > c", "759-782, 2693-2708"),
  b("smoothstep-reversed-edges", NUM, "math/smoothStep handles a > b through min(a, b) and |b - a|; equal edges give 0 / 1 / NaN by the division rules", "816-850"),
  b("invalid-duration-err", FLOW, "flow/setDelay, flow/throttle and variable/interpolate activate err (and nothing else) for a NaN, infinite or negative duration", "3575-3592, 3633-3640, 3830-3834"),
  b("select-same-type", NUM, "math/select and math/switch outputs share the type of their value inputs (including ref and custom types)", "953-1060"),
  // flow
  b("flow-sequence-order", FLOW, "flow/sequence activates its connected outputs one after another in socket-id order, each completing before the next", "3266-3282"),
  b("flow-loops-self-activate", FLOW, "flow/while and flow/for re-activate their own in flow after the loop body completes", "3365-3426"),
  b("flow-for-index-semantics", FLOW, "flow/for: index starts at startIndex, increments after each body, and initialIndex is only visible before the first activation", "3390-3426"),
  b("flow-donce-reset", FLOW, "flow/doN counts activations, blocks after n and resets on the reset flow", "3427-3455"),
  b("flow-multigate-modes", FLOW, "flow/multiGate cycles outputs sequentially or randomly (isRandom) and restarts (isLoop) once all were used", "3456-3509"),
  b("flow-waitall-limits", FLOW, "flow/waitAll supports 0 to 64 input flows; out until the last missing one, then completed", "3510-3562"),
  b("flow-throttle-time", FLOW, "flow/throttle suppresses repeat activations within duration seconds and reports lastRemainingTime; bad durations go to err", "3563-3603"),
  b("flow-delay-schedule", FLOW, "flow/setDelay activates done after duration seconds; invalid, negative, NaN or infinite durations activate err", "3606-3653"),
  b("flow-delay-cancel", FLOW, "A delay can be cancelled via its own cancel flow or flow/cancelDelay; null or invalid references are harmless", "3606-3677"),
  b("flow-delay-ref-unique", FLOW, "Each scheduled delay gets a unique non-null reference valid until done or cancelled", "3640-3653"),
  b("flow-switch-cases", FLOW, "flow/switch matches the int selection against cases, falling back to default when absent", "3301-3364"),
  b("flow-branch-evaluates-each-time", FLOW, "flow/branch evaluates its condition on every activation", "3283-3300"),
  // variables
  b("variable-initial-value", VARS, "Variables start at their declared initial value, else the type default; they persist until the graph ends", "357-383"),
  b("variable-index-valid", VARS, "variable/get, set, interpolate need a valid variable index, otherwise the graph is rejected", "3682-3760"),
  b("variable-set-multiple", VARS, "variable/set assigns several variables at once and cancels running interpolations of those variables", "3709-3759"),
  b("variable-interpolate-easing", VARS, "variable/interpolate eases with a cubic Bezier given by p1 and p2; p1.x and p2.x must lie in [0, 1]", "3760-3860"),
  b("variable-interpolate-restart", VARS, "Starting a new interpolation of a variable replaces the running one without firing its done flow", "3836-3838"),
  b("variable-interpolate-types", VARS, "variable/interpolate rejects bool, int and ref variables; useSlerp is only valid for float4", "3794-3799"),
  b("interpolate-invalid-input-err", VARS, "Interpolation with NaN or infinite or negative duration, or bad control points, activates err", "3830-3845"),
  // Object Model
  b("pointer-template-syntax", OM, "Pointer templates must be valid JSON pointers; [] and {} segments define int and ref input sockets; duplicate ids are invalid", "3893-3993"),
  b("pointer-template-escaping", OM, "Doubled brackets in literal segments and ~0 / ~1 in socket ids follow the spec's escape rules", "3893-4021"),
  b("pointer-effective-generation", OM, "The effective pointer substitutes runtime values: ints as decimal, refs as implementation representation", "3994-4021"),
  b("pointer-get-isvalid", OM, "pointer/get reports isValid=false and a type-default value for negative ints, null refs, unresolvable pointers or a type mismatch", "4022-4075"),
  b("pointer-get-weights-array", OM, "float[] pointers (/nodes/{}/weights) are unsupported: get is always invalid, set and interpolate always err", "4076-4095"),
  b("pointer-set-errors", OM, "pointer/set activates err for unresolvable, read-only or type-mismatched pointers, else sets and activates out", "4146-4162"),
  b("pointer-set-invalid-value-undefined", OM, "Setting a value invalid for the property leaves it implementation-defined (not an error)", "4120-4135", { testable: false, note: "the spec leaves the effect of writing an invalid value implementation-defined: there is no defined outcome to check" }),
  b("pointer-set-no-value-template", OM, "A pointer template using a parameter named value (set) or value, duration, p1, p2 (interpolate) rejects the graph", "4096-4200"),
  b("pointer-interpolate-slerp-quaternion", OM, "pointer/interpolate uses slerp for quaternion properties (e.g. node rotation) and linear interpolation otherwise", "4164-4277"),
  b("pointer-interpolate-restart", OM, "A new interpolation of the same effective pointer replaces the running one; a pointer/set cancels it", "4096-4277"),
  b("pointer-interpolate-types", OM, "pointer/interpolate rejects bool, int and ref typed pointers at load time", "4203"),
  b("pointer-type-config-range", OM, "The type configuration of pointer ops must be a valid index into the types array", "4040-4060"),
  b("pointer-animated-state-first", OM, "If an active animation affects the property, the animation state is applied before get and set", "3880-3892"),
  b("pointer-scene-independent", OM, "Pointers address the whole asset, independent of the current scene or of node membership in it", "3865-3880"),
  b("pointer-node-trs-matrix", OM, "With a static node matrix, rotation and scale pointers are undefined while translation is always defined", "ObjectModel.adoc 198", { note: "cited from specification/2.0/ObjectModel.adoc" }),
  b("pointer-node-global-matrix", OM, "/nodes/{}/globalMatrix and /matrix report the effective runtime transforms", "ObjectModel.adoc 262", { note: "cited from specification/2.0/ObjectModel.adoc" }),
  b("pointer-length-zero-when-absent", OM, "*.length pointers return zero for arrays the asset does not define", "ObjectModel.adoc 260", { note: "cited from specification/2.0/ObjectModel.adoc" }),
  b("asset-capability-version", OM, "asset/majorVersion and minorVersion report the minimum of the asset's glTF version and the supported one", "4736-4749"),
  b("asset-capability-extensions", OM, "asset/extensions/<NAME>/enabled is true exactly for extensions in extensionsUsed that the runtime supports", "4736-4763"),
  b("limits-pointers-min-one", OM, "limits/max* pointers are at least 1 (or 2147483647 when undisclosed)", "4764-4788"),
  b("active-camera-nan-when-unavailable", OM, "activeCamera position, rotation or projection read NaN when the runtime provides none; the non-active projection type is NaN", "4789-4819"),
  b("animation-state-pointers", OM, "animations/*/extensions/KHR_interactivity isPlaying, minTime, maxTime, playhead and virtualPlayhead report the runtime animation state", "4820-4854"),
  b("delay-and-event-ref-pointers", OM, "pointer/get on delays/{} and events/{} is valid only for live delay and event references, otherwise null with isValid false", "4855-4886"),
  // animation
  b("animation-start-arguments", ANIM, "animation/start activates err for invalid animation refs, NaN times, infinite start, or non-positive / NaN / infinite speed", "4337-4358"),
  b("animation-timeline-mapping", ANIM, "Requested timestamps map to effective ones modulo the animation length T (looping; T=0 maps to 0)", "4296-4318"),
  b("animation-direction-and-speed", ANIM, "start < end plays forward, start > end backward; infinite endTime loops forever; speed scales elapsed time", "4310-4398"),
  b("animation-done-flow", ANIM, "done fires when the end time is reached (state applied at the end time) or immediately when start equals end", "4340-4398"),
  b("animation-restart-no-done", ANIM, "Restarting a playing animation replaces its entry and the earlier done flow is never activated", "4344-4360, 4327-4332"),
  b("animation-stop-keeps-values", ANIM, "animation/stop leaves animated properties at their current values and does not fire done", "4415-4425"),
  b("animation-stopat-scheduling", ANIM, "animation/stopAt schedules a stop at stopTime inside the running span and fires its own done flow", "4426-4457"),
  b("animation-conflicting-targets-undefined", ANIM, "Two active animations targeting one property leave it undefined while both run", "4385-4392", { testable: false, note: "the spec leaves the result undefined while two animations drive one property: there is no defined outcome to check" }),
  b("animation-stopat-nan-err", ANIM, "animation/stopAt with a NaN stop time or invalid animation activates err", "4426-4457")
];
