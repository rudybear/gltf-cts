import type { Axis, AxisValue, FeatureModule, Params } from "../features/types";

export class QueryError extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = "QueryError";
  }
}

/** Cartesian product of the axes; the first axis varies slowest. Order is deterministic. */
export function cartesian(axes: Axis[]): Params[] {
  let out: Params[] = [{}];
  for (const a of axes) {
    const next: Params[] = [];
    for (const p of out) for (const v of a.values) next.push({ ...p, [a.name]: v });
    out = next;
  }
  return out;
}

export interface Rejected {
  params: Params;
  reason: string;
}

/** All valid full permutations of a module (stable order), and the ones the constraints removed. */
export function validPermutations(m: Pick<FeatureModule, "axes" | "valid">): { valid: Params[]; rejected: Rejected[] } {
  const valid: Params[] = [];
  const rejected: Rejected[] = [];
  for (const p of cartesian(m.axes)) {
    const r = m.valid ? m.valid(p) : true;
    if (r === true) valid.push(p);
    else rejected.push({ params: p, reason: r });
  }
  return { valid, rejected };
}

const pairKey = (i: number, a: AxisValue, j: number, b: AxisValue) => `${i}=${String(a)}|${j}=${String(b)}`;

/**
 * Deterministic greedy pairwise (2-way) generation over the valid permutations. Every pair of
 * values from two different axes that occurs in at least one valid permutation is covered by
 * the result. Each step picks the candidate covering the most uncovered pairs (first in
 * cartesian order on ties); no randomness. The result is returned in cartesian order.
 */
export function pairwise(m: Pick<FeatureModule, "axes" | "valid">): Params[] {
  const { valid } = validPermutations(m);
  const names = m.axes.map((a) => a.name);
  if (names.length < 2) return valid; // no pairs to cover: every value is its own test
  const pairsOf = (p: Params): string[] => {
    const keys: string[] = [];
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) keys.push(pairKey(i, p[names[i]], j, p[names[j]]));
    return keys;
  };
  const candPairs = valid.map(pairsOf);
  const uncovered = new Set(candPairs.flat());
  const chosen: number[] = [];
  while (uncovered.size > 0) {
    let best = -1;
    let bestGain = 0;
    for (let c = 0; c < valid.length; c++) {
      let gain = 0;
      for (const k of candPairs[c]) if (uncovered.has(k)) gain++;
      if (gain > bestGain) {
        bestGain = gain;
        best = c;
      }
    }
    chosen.push(best);
    for (const k of candPairs[best]) uncovered.delete(k);
  }
  chosen.sort((a, b) => a - b);
  return chosen.map((c) => valid[c]);
}

/** Every value pair (across two axes) that appears in some valid permutation. */
export function validPairs(m: Pick<FeatureModule, "axes" | "valid">): Set<string> {
  return new Set(validPermutations(m).valid.flatMap((p) => {
    const names = m.axes.map((a) => a.name);
    const keys: string[] = [];
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) keys.push(pairKey(i, p[names[i]], j, p[names[j]]));
    return keys;
  }));
}
export function coveredPairs(m: Pick<FeatureModule, "axes">, tests: Params[]): Set<string> {
  const names = m.axes.map((a) => a.name);
  const s = new Set<string>();
  for (const p of tests)
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) s.add(pairKey(i, p[names[i]], j, p[names[j]]));
  return s;
}

export type Where = Record<string, string[]>;

/**
 * Parse `--where` clauses: `axis=v1,v2` separated by `;` (or passed as several strings).
 * Returns axis -> accepted values (as strings).
 */
export function parseWhere(input: string | string[] | undefined): Where {
  const where: Where = {};
  const clauses = (Array.isArray(input) ? input : input ? [input] : []).flatMap((s) => s.split(";"));
  for (const raw of clauses) {
    const clause = raw.trim();
    if (!clause) continue;
    const eq = clause.indexOf("=");
    if (eq <= 0 || eq === clause.length - 1) throw new QueryError(`bad --where clause "${clause}" (expected axis=value[,value])`);
    const axis = clause.slice(0, eq).trim();
    const values = clause.slice(eq + 1).split(",").map((v) => v.trim()).filter(Boolean);
    where[axis] = [...(where[axis] ?? []), ...values];
  }
  return where;
}

/** Check a Where against a module's axes; throws QueryError on unknown axis/value. */
export function validateWhere(m: Pick<FeatureModule, "id" | "axes">, where: Where): void {
  for (const [axis, values] of Object.entries(where)) {
    const a = m.axes.find((x) => x.name === axis);
    if (!a) throw new QueryError(`unknown axis "${axis}" for feature ${m.id}`, { axes: m.axes.map((x) => x.name) });
    for (const v of values)
      if (!a.values.some((x) => String(x) === v))
        throw new QueryError(`unknown value "${v}" for axis ${axis}`, { values: a.values.map(String) });
  }
}

export function matchesWhere(p: Params, where: Where): boolean {
  return Object.entries(where).every(([axis, values]) => axis in p && values.includes(String(p[axis])));
}
