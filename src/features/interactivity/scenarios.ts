/** Scenario modules: cells for the compiled graphs in ./graphs (sources: interactivity/tests/*.ts). */
import featuresGraph from "./graphs/features.json";
import flowGraph from "./graphs/flow.json";
import { scenarioMutants } from "./mutants";
import { defineScenarioModule, type ScenarioCell } from "./scenario";

const N = (id: string) => `KHR_interactivity/node:${id}`;
const P = (t: string) => `KHR_interactivity/pointer:${t}`;
const BASE = [N("event/onStart"), N("flow/branch"), N("variable/set"), N("pointer/set"), N("pointer/get")];

export const featureCells: ScenarioCell[] = [
  { id: "node translation + scale (math/add float3)", label: ["node T + S", "math/add float3"], effect: "translation", spec: "pointer/get of /nodes/{}/translation and /scale (l.4022), math/add (l.608), result written to /nodes/{}/translation (l.4096)",
    carrier: { translation: [0.25, -0.5, 0.01], scale: [-0.25, 0.5, 0.01] },
    covers: [...BASE, N("math/add"), N("math/add#float3"), N("math/eq"), N("math/eq#float3"), P("/nodes/{}/translation"), P("/nodes/{}/scale")] },
  { id: "node translation * scale (math/mul float3)", label: ["node T * S", "math/mul float3"], effect: "translation", spec: "math/mul per component (l.638)",
    carrier: { translation: [0, 0, 0.01], scale: [5, 5, 2] },
    covers: [...BASE, N("math/mul"), N("math/mul#float3"), P("/nodes/{}/translation"), P("/nodes/{}/scale")] },
  { id: "node rotation (math/rotate3D, math/dot)", label: ["node rotation", "rotate3D, dot"], effect: "translation", spec: "math/rotate3D (l.1608) of the glTF rotation quaternion read through /nodes/{}/rotation",
    carrier: { rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
    covers: [...BASE, N("math/rotate3D"), N("math/dot"), N("math/dot#float3"), N("math/abs"), N("math/lt"), P("/nodes/{}/rotation"), P("/nodes/{}/translation")] },
  { id: "material baseColorFactor (math/add float4)", label: ["baseColorFactor", "math/add float4"], effect: "material", spec: "pointer/get and pointer/set of /materials/{}/pbrMetallicRoughness/baseColorFactor; the check plate is alphaMode MASK with factor alpha 0 until the graph sets it",
    carrier: { material: { pbrMetallicRoughness: { baseColorFactor: [0.25, 0.5, 0.75, 0.5] } } },
    covers: [...BASE, N("math/add"), N("math/add#float4"), N("math/eq#float4"), P("/materials/{}/pbrMetallicRoughness/baseColorFactor")] },
  { id: "KHR_node_visibility (math/not)", label: ["node_visibility", "math/not bool"], effect: "visibility", spec: "/nodes/{}/extensions/KHR_node_visibility/visible read (carrier: false) and written (the hidden check plate becomes visible)",
    carrier: { translation: [0, 0, 0], nodeExtensions: { KHR_node_visibility: { visible: false } } },
    covers: [...BASE, N("math/not"), N("math/not#bool"), P("/nodes/{}/extensions/KHR_node_visibility/visible")] },
  { id: "KHR_texture_transform offset (math/sub float2)", label: ["texture_transform", "offset float2"], effect: "texTransform", spec: "pointer/set of baseColorTexture KHR_texture_transform/offset: offset (0.5, 0) shows the X tile, (0, 0) the check tile; emissiveFactor read through /materials/{}/emissiveFactor",
    carrier: { material: { emissiveFactor: [0.5, 0.25, 0.125] } },
    covers: [...BASE, N("math/sub"), N("math/sub#float3"), P("/materials/{}/emissiveFactor"), P("/materials/{}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/offset")] },
  { id: "KHR_materials_emissive_strength (math/mul float)", label: ["emissive_strength", "math/mul float"], effect: "translation", spec: "/materials/{}/extensions/KHR_materials_emissive_strength/emissiveStrength read as float",
    carrier: { material: { emissiveFactor: [1, 1, 1], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2.5 } } } },
    covers: [...BASE, N("math/mul"), N("math/mul#float"), N("math/combine3"), P("/materials/{}/extensions/KHR_materials_emissive_strength/emissiveStrength")] },
  { id: "camera yfov (math/mul float)", label: ["camera yfov", "math/mul float"], effect: "translation", spec: "/cameras/{}/perspective/yfov read as float",
    carrier: { camera: { yfov: 0.5 } },
    covers: [...BASE, N("math/mul"), N("math/mul#float"), P("/cameras/{}/perspective/yfov")] },
  { id: "pointer/get of a node outside the scene", label: ["node outside scene", "pointer/get"], effect: "translation", spec: "l.3868-3871: pointers also work for nodes that are not in the current scene",
    carrier: { translation: [0.25, -0.5, 0.01], scale: [-0.25, 0.5, 0.01], outsideScene: true },
    covers: [...BASE, N("math/add#float3"), P("/nodes/{}/translation"), P("/nodes/{}/scale")] }
];

export const interactivityFeatures = defineScenarioModule({
  id: "interactivity.feature", group: "Interactivity_Feature",
  summary: "KHR_interactivity tests wired to real glTF features: inputs read with pointer/get from node TRS, material factors and KHR_* extension properties; the graph checks the math itself and writes the result to a real property (translation, baseColorFactor, KHR_node_visibility, KHR_texture_transform) so the green check appears. Compiled from TypeScript (interactivity/tests/features.ts).",
  graph: featuresGraph as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  cells: featureCells,
  mutants: (cells) => scenarioMutants(cells.flatMap((c) => c.covers)),
  extraExtensions: ["KHR_node_visibility", "KHR_texture_transform", "KHR_materials_emissive_strength"]
});

export const flowCells: ScenarioCell[] = [
  { id: "flow/branch", label: ["flow/branch", "true side only"], effect: "translation", spec: "l.3283", covers: [N("flow/branch"), N("event/onStart"), N("variable/get"), N("variable/set"), N("math/eq"), N("pointer/set")] },
  { id: "flow/switch", label: ["flow/switch", "case 0 / default"], effect: "translation", spec: "l.3301", covers: [N("flow/switch"), N("flow/switch.config:cases"), N("variable/set"), N("pointer/set")] },
  { id: "flow/while", label: ["flow/while", "3 iterations"], effect: "translation", spec: "l.3365", covers: [N("flow/while"), N("math/lt"), N("math/add"), N("variable/set"), N("pointer/set")] },
  { id: "flow/doN", label: ["flow/doN", "N = 2 of 3"], effect: "translation", spec: "l.3427", covers: [N("flow/doN"), N("flow/sequence"), N("variable/set"), N("pointer/set")] }
];
export const interactivityFlowCompiled = defineScenarioModule({
  id: "interactivity.flow.compiled", group: "Interactivity_Flow_Compiled",
  summary: "KHR_interactivity flow nodes compiled from TypeScript (interactivity/tests/flow.ts): branch, switch, while, doN; each cell writes its check plate's translation when its counters match.",
  graph: flowGraph as Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  cells: flowCells,
  mutants: (cells) => scenarioMutants(cells.flatMap((c) => c.covers))
});
