/**
 * Red evidence: did a mutant's broken render ever show a red X in an engine? Pure (no I/O) so `scripts/red-evidence.ts`,
 * the `render:merge` CI guard and the tests share it.
 *
 * A (feature, mutant) has red evidence when, in at least one engine, a result carries a marker whose oracle is self-verifying
 * (occlude / reveal / uvSelect / subtractive / mustRefuse / lockstep) with fRed at or above the red threshold of its mode
 * (comparePair / mustDiffer differences are NOT red), or when the mutant was caught without any marker (a hard load failure).
 * A mutant with no non-skipped result anywhere was not rendered (evaluator-only, or a partial run): no evidence either way.
 */
import { THRESHOLDS } from "./thresholds";
import type { Result } from "./report";

const RED_ORACLES = new Set(["occlude", "reveal", "uvSelect", "subtractive", "mustRefuse", "lockstep"]);

export interface Evidence {
  /** `feature\0mutant` keys with at least one rendered (non-skipped) result. */
  rendered: Set<string>;
  /** `feature\0mutant` keys with red evidence. */
  red: Set<string>;
  renderers: string[];
}

export const evidenceKey = (feature: string, mutant: string): string => `${feature}\0${mutant}`;

export const markerShowsRed = (m: NonNullable<Result["markers"]>[number]): boolean => RED_ORACLES.has(m.oracle) && m.fRed >= (m.mode === "points" ? THRESHOLDS.pointsRedMin : THRESHOLDS.mutantRedMin);

export function showsRed(r: Result): boolean {
  if (r.status === "caught" && !(r.markers?.length)) return true;
  return (r.markers ?? []).some(markerShowsRed);
}

export function computeEvidence(results: Result[]): Evidence {
  const rendered = new Set<string>(), red = new Set<string>(), renderers = new Set<string>();
  for (const r of results) {
    if (!r.mutant) continue;
    renderers.add(r.renderer);
    if (r.status === "skipped" || r.status === "error") continue;
    const k = evidenceKey(r.feature, r.mutant);
    rendered.add(k);
    if (showsRed(r)) red.add(k);
  }
  return { rendered, red, renderers: [...renderers].sort() };
}

/** Rendered mutants that never showed red, sorted (feature, mutant). */
export function neverRed(e: Evidence): [string, string][] {
  return [...e.rendered].filter((k) => !e.red.has(k)).sort().map((k) => k.split("\0") as [string, string]);
}
