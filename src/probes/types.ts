/**
 * Writer-neutral PROPERTY PROBE: how one glTF Object Model property is made VISIBLE, independent of how its value is written.
 *
 * A probe is authored with the decoy value W, which renders clearly NOT green (red tint, black, white, ...); the target value V renders GREEN. Whoever
 * writes V into the property (a static asset, a KHR_animation_pointer channel, a KHR_interactivity pointer/set, ...) is judged by the same marker: a viewer that
 * ignores the write keeps the decoy. A probe therefore owns the staging (plate or sphere, backdrop, lighting, own light, scenery) and the two values, and builds
 * no graph and no animation (that is the writer's job).
 */
import type { MatSpec } from "../cell/materialQuad";
import type { Box, SamplePoint, ScreenBox } from "../oracle/types";
import type { StageApi } from "../features/interactivity/asset";
import type { Sig } from "../features/interactivity/graph";
import type { V } from "../features/interactivity/ptr/kit";

export type { Sig, V };
/** The signature of a probe value: an Object Model type the graph can write, or `float[]` (node weights: animation only, KHR_interactivity cannot read or write arrays). */
export type ProbeSig = Sig | "float[]";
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

/** What a probe's scenery and `place` may touch of the stage it is placed in (the tile centre is the probe's position). */
export type ProbeStage = Pick<StageApi, "doc" | "addNode" | "uses" | "cell" | "scene" | "center" | "index">;

/** Where `Probe.place` put the probe's objects. */
export interface Placement {
  /** Object Model pointer of the property in this asset (the template filled with the indices of the objects `place` added). */
  pointer: string;
  /**
   * Markers when they are not the plate at the tile centre: screen rectangles with sample points (probes viewed through their own camera). A `forbidRed`
   * marker passes while nothing red shows in it (a red object that the property under test must clip) and is caught by red, no green is required.
   */
  markers?: { screenBox?: ScreenBox; samplePoints?: SamplePoint[]; box?: Box; forbidRed?: true }[];
}

export interface Probe {
  /** Unique id: the Object Model template (the catalogue id of the property). */
  id: string;
  /** Object Model pointer template the probe makes visible (`/materials/{}/extensions/KHR_materials_clearcoat/clearcoatFactor`). */
  tmpl: string;
  label: string[];
  /** Spec references. */
  spec: string;
  lighting: Lighting;
  /** The probe's material authored with the property value `v` (v = W, the decoy, in the asset). Absent for probes with `place`. */
  material?(name: string, v: V): MatSpec;
  /**
   * Probes of objects that are not a material plate (nodes, morph weights, cameras): add the probe's objects authored with the decoy `w` at the tile of
   * `st` and return the concrete pointer. A writer reads the probe through this instead of `material` / `light`.
   */
  place?(st: ProbeStage, w: V): Placement;
  /** Extra edits of the material JSON of the probe (texture transforms). */
  post?(m: Json, v: V): void;
  /** JSON path of the property inside the material (or inside the light). */
  path: string[];
  sig: ProbeSig;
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
  /**
   * An INVALID-WRITE probe (value class `invalid`, src/probes/invalid.ts): the probe is an ordinary plate (`V` / `W` / `sig` / pointer are those of its visible property, which the
   * graph reveals with a valid write once the invalid write was answered with `err`), and `invalid` names the write that must be rejected.
   */
  invalid?: {
    /** Pointer (template) the rejected write targets, for the plate's material index. */
    pointer(material: number): string;
    /** Integer template parameter values (`[i]` sockets). */
    params?: Record<string, number>;
    sig: Sig;
    value: V;
    /** The value the property must still read after the rejected write (absent: only `err` is checked). */
    read?: V;
    /** Why the write is invalid, with the spec line. */
    why: string;
  };
  /** The property can be the target of a KHR_animation_pointer channel (Object Model "animatable"). */
  animatable?: boolean;
  /** The property changes the whole view (camera yfov, active camera): the probe cannot share a sheet with other probes. */
  solo?: boolean;
  /** Viewport (pixels) of the render through the asset's camera 0: set on the probes whose `place` adds a camera (they are `solo`). */
  view?: { width: number; height: number };
  /** Shading normal of the plate (all four vertices), for probes whose effect needs a bent normal (retroreflection). */
  normal?: [number, number, number];
}
