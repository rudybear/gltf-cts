import type { CellBuilder } from "../cell/cell";
import type { Doc, Format } from "../builder/doc";
import type { EvalOptions } from "../oracle/sceneEval";
import type { Colour, MarkerMeta, OracleKind } from "../oracle/types";

export type AxisValue = string | number | boolean;
export type Params = Record<string, AxisValue>;

export interface Axis {
  name: string;
  values: AxisValue[];
  /** Human-readable text for a value (labels, README); defaults to String(v). */
  describe?(v: AxisValue): string;
}

/** "What a broken viewer would do": the params a defective viewer effectively renders with. */
export interface Mutant {
  id: string;
  description: string;
  mutate(p: Params): Params;
  /** Geometric oracles: rewrite the generated glTF JSON the way this broken viewer reads it (in place, on a clone). */
  rewrite?(json: any, p: Params): void; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Geometric oracles: evaluator behaviour of this broken viewer (e.g. ignoring the determinant rule). */
  evalOptions?: EvalOptions;
  /** False when the mutant is a no-op for these params (it is then left out of the manifest). Default: true. */
  appliesTo?(p: Params): boolean;
}

/** Loosely typed glTF JSON, as seen by mutant rewrites. */
export type GltfJson = Record<string, any>;

export interface FeatureModule {
  /** Stable id, e.g. "sampler.wrap". */
  id: string;
  /** Output folder / README group, e.g. "Texture_Sampler". */
  group: string;
  /** One-line description used in metadata.json and READMEs. */
  summary: string;
  axes: Axis[];
  /** Validity constraint on a full parameter set: true, or the reason it is filtered out. */
  valid?(p: Params): true | string;
  oracle: OracleKind;
  /** The oracle alone cannot judge every aspect; golden screenshots complement it. */
  golden?: boolean;
  minVersion?: "2.0" | "2.1";
  extensionsUsed?: string[];
  /** Place the test object and its markers into the cell. */
  build(p: Params, cell: CellBuilder): void;
  /** Formats that cannot carry this permutation (e.g. a second buffer is a data URI, which GLB flags with a warning). */
  unsupportedFormats?(p: Params): Format[];
  /** `false`: the permutations cannot share one asset (e.g. they differ in scene setup); no sheet is emitted. */
  sheet?: false;
  /** Runs on the finished single-cell document (scenes are set up); lets a module restructure scenes. */
  finalize?(p: Params, doc: Doc): void;
  mutants?: Mutant[];
  /**
   * CPU simulation of what a viewer behaving as `viewer` shows at every sample point of the
   * markers that `build` produced (one Colour[] per marker). Used to prove markers catch mutants.
   */
  simulate?(markers: MarkerMeta[], viewer: Params): Colour[][];
}

export const describeValue = (axis: Axis, v: AxisValue): string => (axis.describe ? axis.describe(v) : String(v));
