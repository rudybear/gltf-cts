/**
 * Writer-neutral PROPERTY PROBE: how one glTF Object Model property is made VISIBLE, independent of how its value is written.
 *
 * A probe is authored with the decoy value W, which renders clearly NOT green (red tint, black, white, ...); the target value V renders GREEN. Whoever
 * writes V into the property (a static asset, a KHR_animation_pointer channel, a KHR_interactivity pointer/set, ...) is judged by the same marker: a viewer that
 * ignores the write keeps the decoy. A probe therefore owns the staging (plate or sphere, backdrop, lighting, own light, scenery) and the two values, and builds
 * no graph and no animation (that is the writer's job).
 */
import type { MatSpec } from "../cell/materialQuad";
import type { SamplePoint } from "../oracle/types";
import type { StageApi } from "../features/interactivity/asset";
import type { Sig } from "../features/interactivity/graph";
import type { V } from "../features/interactivity/ptr/kit";

export type { Sig, V };
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Plate side of a probe (world units). */
export const GATE_PLATE = 0.6;
/**
 * UV rectangle of a textured probe: u in the LEFT texel of a two-texel image, v in its upper part, so that every texture transform of the probes
 * (offset 0.5, rotation 1.5 rad, scale 6) moves EVERY sample point of the plate into the RIGHT texel (a transform that is not applied keeps all of them on the left).
 */
export const GATE_UV = { u: [0.1, 0.45] as [number, number], v: [0.55, 0.95] as [number, number] };
/** Sample points inside the probe plate (the probe is uniform: texel, factor or specular peak). */
export const GATE_POINTS: SamplePoint[] = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];

/** The module lighting a probe needs: the uniform white environment (albedo-exact), or the asset's own lights (none, or the scenery of the probe). */
export type Lighting = "furnace" | "asset";

/** What a probe's scenery may touch of the stage it is placed in. */
export type ProbeStage = Pick<StageApi, "doc" | "addNode" | "uses">;

export interface Probe {
  /** Unique id: the Object Model template (the catalogue id of the property). */
  id: string;
  /** Object Model pointer template the probe makes visible (`/materials/{}/extensions/KHR_materials_clearcoat/clearcoatFactor`). */
  tmpl: string;
  label: string[];
  /** Spec references. */
  spec: string;
  lighting: Lighting;
  /** The probe's material authored with the property value `v` (v = W, the decoy, in the asset). */
  material(name: string, v: V): MatSpec;
  /** Extra edits of the material JSON of the probe (texture transforms). */
  post?(m: Json, v: V): void;
  /** JSON path of the property inside the material (or inside the light). */
  path: string[];
  sig: Sig;
  /** Target value (makes the probe green) and decoy (authored, not green). */
  V: V;
  W: V;
  /** Extensions the probe's objects use. */
  uses: string[];
  /** Plate size (default GATE_PLATE). */
  size?: number;
  tangent?: boolean;
  /** UV set 0 spans the LEFT texel of a two-texel image (texture transforms move the lookup to the right texel). */
  textured?: boolean;
  /** A sphere (transmission / volume designs; the marker is the small centre square) instead of the plate. */
  sphere?: boolean;
  /** Opaque backdrop behind the probe (transmission designs): colour, smaller than the probe. */
  backdrop?: [number, number, number];
  /** The probe is lit by its own light and the pointer addresses that light (`path` is relative to the light). */
  light?: { type: "point" | "spot"; props(v: V): Record<string, unknown>; pos?: [number, number, number]; rotation?: [number, number, number, number] };
  /** Shared scenery of the asset (directional lights), added once per asset. */
  scenery?(st: ProbeStage): void;
  /** The Object Model marks the property read-only: writers may only test that the write is rejected. */
  readOnly?: boolean;
  /** The property can be the target of a KHR_animation_pointer channel (Object Model "animatable"). */
  animatable?: boolean;
  /** The property changes the whole view (camera yfov, active camera): the probe cannot share a sheet with other probes. */
  solo?: boolean;
}
