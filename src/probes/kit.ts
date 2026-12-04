/** Helpers shared by the probe tables: texel images, template builders, the texture-transform expansion and shared scenery. */
import type { MatSpec, TexSlot } from "../cell/materialQuad";
import type { RGBA } from "../raster/image";
import { NEAREST_CLAMP } from "../features/materialCommon";
import { texels } from "../features/khr/common";
import { probeSpec, type Slot } from "../features/slotCommon";
import catalogue from "../coverage/ext-catalogue.json";
import type { Lighting, Probe, ProbeStage, Sig, V } from "./types";

export const px = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a];
export const tex = (name: string, bad: RGBA, good: RGBA): TexSlot => ({ img: { name, image: texels(bad, good) }, sampler: NEAREST_CLAMP });
export const M = (p: string) => `/materials/{}/${p}`;
export const E = (n: string) => `KHR_materials_${n}`;
export const TT_URI = "KHR_texture_transform";

/** Schema reference of a pointer template in the extension catalogue. */
export const schemaOf = (tmpl: string): string => ((catalogue.items as { id: string; schema?: string }[]).find((i) => i.id === `KHR_interactivity/pointer:${tmpl}`)?.schema ?? "").replace("spec: ", "");
const SPEC = "Specification.adoc l.4022 (pointer/get), l.4096 (pointer/set)";
export const note = (tmpl: string, what: string) => `${SPEC}; ${schemaOf(tmpl)} (${tmpl}, mutable). ${what}`;

/** A normal texel tilted by `deg` degrees about X. */
export const norm = (deg: number): RGBA => {
  const t = (deg * Math.PI) / 180;
  const v = [0, Math.sin(t), Math.cos(t)];
  const l = Math.hypot(...v);
  return [128, Math.round(((v[1] / l + 1) / 2) * 255), Math.round(((v[2] / l + 1) / 2) * 255), 255];
};
export const ttSig = (f: string): Sig => (f === "rotation" ? "float" : "float2");

/** The staging a family of probes needs, set on each of them. */
export const staged = (lighting: Lighting, defs: Def[]): Probe[] => defs.map((d) => ({ ...d, lighting }));

/** KHR_lights_punctual light named `name`, added once per asset. */
export function sharedLight(st: ProbeStage, name: string, light: Record<string, unknown>, node: Record<string, unknown> = {}): void {
  const ext = ((st.doc.json.extensions ??= {}).KHR_lights_punctual ??= { lights: [] });
  if (ext.lights.some((l: { name?: string }) => l.name === name)) return;
  ext.lights.push({ name, ...light });
  st.addNode({ name: `${name}.node`, ...node, extensions: { KHR_lights_punctual: { light: ext.lights.length - 1 } } });
  st.uses("KHR_lights_punctual");
}

/** The texture transform field values of the probes: the decoy keeps the left texel, the target moves every sample point to the right texel (see GATE_UV). */
export const GATE_TT: { field: "offset" | "rotation" | "scale"; V: V; W: V }[] = [
  { field: "offset", V: [0.5, 0], W: [0, 0] },
  { field: "rotation", V: 1.5, W: 0 },
  { field: "scale", V: [6, 1], W: [1, 1] }
];

interface TtSlot {
  /** Object Model template of the textureInfo (`/materials/{}/...`). */
  tmpl: string;
  /** JSON path of the textureInfo inside the material. */
  jsonPath: string[];
  label: string;
  /** Probe material for the slot with a (bad, good) two-texel texture. */
  material(name: string, t: TexSlot): MatSpec;
  uses: string[];
  backdrop?: Probe["backdrop"];
  sphere?: boolean;
  tangent?: boolean;
  scenery?: Probe["scenery"];
  what: string;
}
/** offset / rotation / scale of one textureInfo's KHR_texture_transform: three probes of the same two-texel design. */
export function ttGates(s: TtSlot, bad: RGBA, good: RGBA): Def[] {
  return GATE_TT.map((f) => ({
    id: `${s.tmpl}/extensions/${TT_URI}/${f.field}`, tmpl: `${s.tmpl}/extensions/${TT_URI}/${f.field}`, label: [s.label, `TT ${f.field}`],
    spec: note(`${s.tmpl}/extensions/${TT_URI}/${f.field}`, `${s.what} The probe reads the LEFT texel (decoy) and shows GREEN only after the written ${f.field} moved the lookup to the RIGHT texel.`),
    material: (name) => s.material(name, tex(`gate_${s.label.replace(/\W+/g, "_")}`, bad, good)),
    post(m, v) { const info = s.jsonPath.reduce((o: any, key) => o[key], m); info.extensions = { [TT_URI]: { [f.field]: v } }; }, // eslint-disable-line @typescript-eslint/no-explicit-any
    path: [...s.jsonPath, "extensions", TT_URI, f.field], sig: ttSig(f.field), V: f.V, W: f.W, uses: [...s.uses, TT_URI],
    textured: true, backdrop: s.backdrop, sphere: s.sphere, tangent: s.tangent, scenery: s.scenery
  }));
}

export const slotMaterial = (slot: Slot) => (name: string, t: TexSlot): MatSpec => ({ ...probeSpec(slot, t), name });
export const red = (): Probe["backdrop"] => [1, 0, 0];

/** A probe before its family stamps the staging on it. */
export type Def = Omit<Probe, "lighting">;
