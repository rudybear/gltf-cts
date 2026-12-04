/**
 * Writer registry types. A WRITER is one way of putting a probe's target value V into its property (see src/probes/types.ts for the probe):
 * a static asset, a KHR_animation_pointer channel (STEP / LINEAR / CUBICSPLINE / slerp), later KHR_interactivity pointer/set and friends.
 *
 * Contract of `build`: the probe is staged authored with the DECOY W (so a viewer that ignores the writer keeps W and shows not-green / red), except
 * for the static writer, which authors V directly (its mutants rewrite the property back to W). At the writer's capture time `time` a correct engine shows V.
 * The asset records every cell in `extras.gltfCts.cells` (`CellRecord`), which is what the mutants read: a mutant is "the asset as a broken viewer reads it".
 */
import type { Probe, ProbeStage, V } from "../probes";
import type { Staged } from "../probes/stage";

export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What the asset records about one cell of a sheet (root `extras.gltfCts.cells`), read by the writer mutants. */
export interface CellRecord {
  /** Probe id (the Object Model template). */
  probe: string;
  /** Concrete Object Model pointer of the property in this asset. */
  pointer: string;
  V: V;
  W: V;
  sig: Probe["sig"];
}

export interface WriterMutant {
  /** Stable id (`channel-dropped`). */
  id: string;
  description: string;
  /** Spec ids this mutant breaks (narrower than the module's claims), see `Mutant.covers` of FeatureModule. */
  covers?: string[];
  /** The broken render is "not green" only, never a red X. */
  notRed?: boolean;
  /** The mutant changes this probe's cell (cells it does not apply to are left alone). */
  applies(probe: Probe, cell: CellRecord): boolean;
  /** Rewrite the asset JSON the way the broken viewer reads it; `cells` are the cells of the sheet this mutant applies to. */
  rewrite(json: Json, cells: CellRecord[]): void;
}

export interface Writer {
  /** `static`, `anim.step`, ... */
  id: string;
  label: string;
  /** One-line description (README, summary). */
  summary: string;
  /** Capture time in seconds (a KHR_animation_pointer sheet is judged at exactly this time); undefined: no animation, one static render. */
  time?: number;
  /** Extensions the writer itself adds to `extensionsUsed` (besides the probe's). */
  extensions: string[];
  /** Whether the writer can drive this probe (signature, animatable / read-only, solo ...), or why not. */
  valid(probe: Probe): true | string;
  /** Stage the probe into the tile of `st` and write it (channel / authored value). */
  build(st: ProbeStage, probe: Probe): Staged;
  mutants: WriterMutant[];
}
