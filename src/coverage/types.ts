/** Shared (browser-safe) types of the spec-coverage matrix. */
export const AREAS = [
  "Asset", "Scenes & Nodes", "Meshes & Primitives", "Accessors & Buffers", "Materials",
  "Textures/Images/Samplers", "Skins", "Morph targets", "Animations", "Cameras", "Extensions/Extras"
] as const;
export type Area = (typeof AREAS)[number];

export interface SpecItem {
  id: string;
  area: Area;
  /** Schema file the item comes from (or "spec text ..." for names the schemas do not enumerate). */
  schema: string;
  title: string;
  kind: "property" | "enum" | "behaviour";
  required?: true;
  default?: unknown;
  /** false: not visually testable (bookkeeping / hints). */
  testable?: false;
  note?: string;
}

export const STATUSES = ["covered", "weak", "partial", "planned", "none", "na"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  covered: "covered", weak: "weak", partial: "partial", planned: "planned", none: "not covered", na: "n/a"
};
