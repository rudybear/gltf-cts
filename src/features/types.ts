import type { CellBuilder } from "../cell/cell";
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
}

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
  mutants?: Mutant[];
  /**
   * CPU simulation of what a viewer behaving as `viewer` shows at every sample point of the
   * markers that `build` produced (one Colour[] per marker). Used to prove markers catch mutants.
   */
  simulate?(markers: MarkerMeta[], viewer: Params): Colour[][];
}

export const describeValue = (axis: Axis, v: AxisValue): string => (axis.describe ? axis.describe(v) : String(v));
