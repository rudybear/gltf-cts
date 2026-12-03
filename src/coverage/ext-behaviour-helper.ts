import type { SpecItem } from "./types";

/** `eb("KHR_lights_punctual", "spot-cone-falloff", "Lights", "title", "README.md l.101-120")`. */
export const eb = (ext: string, slug: string, area: string, title: string, spec: string, extra: Partial<SpecItem> = {}): SpecItem => ({
  id: `${ext}/behaviour.${slug}`, extension: ext, area, schema: `spec: ${spec}`, title, kind: "behaviour", ...extra
});

