/** Shared (browser-safe) types of the spec-coverage matrix. */
export const AREAS = [
  "Asset", "Scenes & Nodes", "Meshes & Primitives", "Accessors & Buffers", "Materials",
  "Textures/Images/Samplers", "Skins", "Morph targets", "Animations", "Cameras", "Extensions/Extras"
] as const;
export type Area = (typeof AREAS)[number];

/** Where an item's extension stands in the Khronos registry (extensions/README.md; the extension's own README for ones the registry table omits). */
export type ExtStatus = "ratified" | "rc";
/** Report sections of the coverage page: core, ratified KHR extensions, release candidates, KHR_interactivity (its own). */
export const SECTIONS = ["core", "ratified", "rc", "interactivity"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = { core: "Core glTF 2.0", ratified: "Ratified KHR extensions", rc: "Release candidates", interactivity: "KHR_interactivity" };

export interface SpecItem {
  id: string;
  /** Core: one of AREAS. Extensions: a short category (Lights, Materials, ...); KHR_interactivity: its node category (Math, Flow, ...). */
  area: string;
  /** "core" (absent in spec-2.0.json) or the extension name, e.g. KHR_texture_transform. */
  extension?: string;
  extStatus?: ExtStatus;
  /** Schema file the item comes from (or "spec text ..." for names the schemas do not enumerate). */
  schema: string;
  title: string;
  /** node / overload / config / pointer are KHR_interactivity items (see ext-catalogue.json). */
  kind: "property" | "enum" | "behaviour" | "node" | "overload" | "config" | "pointer";
  required?: true;
  default?: unknown;
  /** Extra facts the UI shows: pointer {valueType, access, origin}, node {op, category}, ... */
  meta?: Record<string, string | number | boolean>;
  /** false: not visually testable (bookkeeping / hints). */
  testable?: false;
  note?: string;
}

export const STATUSES = ["covered", "weak", "partial", "planned", "none", "na"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  covered: "covered", weak: "weak", partial: "partial", planned: "planned", none: "not covered", na: "n/a"
};

/** Status of one `pair: <probe template> x <writer>` of the property x writer matrix. */
export type PairStatus = "covered" | "weak" | "na";
export const PAIR_STATUS_LABEL: Record<PairStatus, string> = { covered: "proven", weak: "weak", na: "n/a" };

export interface PairCell {
  status: PairStatus;
  /** Why: the writer's own reason (n/a), or what is missing (weak). */
  reason: string;
  /** Distinct writer mutants that change this cell (over every trigger / value class the family runs), and how many of them count as red. */
  mutants: { total: number; red: number };
  /** Cell tests (sheets) that contain the pair, and the trigger / value classes among them. */
  tests: string[];
  axes: { trigger: string; value: string }[];
}

export interface PairRow {
  /** Probe id = Object Model template of the property. */
  probe: string;
  label: string;
  cells: Record<string, PairCell>;
}

export interface PairFamily {
  /** `matrix.material.clearcoat` */
  id: string;
  title: string;
  writers: string[];
  rows: PairRow[];
  /** Pairs per status. */
  counts: Record<PairStatus, number>;
}

/** The property x writer coverage dimension: `pair: <probe template> x <writer>`. Separate from the per-item percentage of the report. */
export interface PairReport {
  families: PairFamily[];
  /** Pairs that are not n/a ("M"), and how many of them are proven ("N"). */
  total: number;
  proven: number;
  weak: number;
}

/** Key of a pair in render-side data (`render/matrix-pairs.json`, red-evidence.json `neverRedPairs`): `<probe id>|<writer id>` inside a family. */
export const pairKey = (probe: string, writer: string): string => `${probe}|${writer}`;
