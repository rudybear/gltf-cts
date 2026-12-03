/**
 * Hand-maintained NORMATIVE BEHAVIOURS of the KHR extensions that are not single schema properties.
 * Ids are `<extension>/behaviour.<slug>`; feature modules claim them in `covers` like any other id.
 * Browser-safe (data only). Titles are short paraphrases, never copied spec text; `spec` cites README line numbers.
 *   ext-behaviours-khr.ts            every ratified / RC KHR extension except KHR_interactivity
 *   ext-behaviours-interactivity.ts  KHR_interactivity (Specification.adoc)
 */
import type { SpecItem } from "./types";
import { INTERACTIVITY_BEHAVIOURS } from "./ext-behaviours-interactivity";
import { KHR_BEHAVIOURS } from "./ext-behaviours-khr";

export { eb } from "./ext-behaviour-helper";

export const EXT_BEHAVIOURS: SpecItem[] = [...KHR_BEHAVIOURS, ...INTERACTIVITY_BEHAVIOURS];
