import { describe, expect, it } from "vitest";
import { cartesian, coveredPairs, pairwise, parseWhere, QueryError, validateWhere, validPairs, validPermutations, matchesWhere, textureSampler } from "../src";
import type { Axis } from "../src";

const axes = (spec: Record<string, (string | number | boolean)[]>): Axis[] => Object.entries(spec).map(([name, values]) => ({ name, values }));

describe("permute", () => {
  it("cartesian counts and order", () => {
    const a = axes({ a: [1, 2], b: ["x", "y", "z"] });
    const all = cartesian(a);
    expect(all).toHaveLength(6);
    expect(all[0]).toEqual({ a: 1, b: "x" });
    expect(all[1]).toEqual({ a: 1, b: "y" });
    expect(all[5]).toEqual({ a: 2, b: "z" });
  });

  it("applies constraints with reasons", () => {
    const m = { axes: axes({ a: [1, 2], b: [1, 2] }), valid: (p: Record<string, unknown>) => (p.a === p.b ? true : "a must equal b") as true | string };
    const { valid, rejected } = validPermutations(m);
    expect(valid).toHaveLength(2);
    expect(rejected).toHaveLength(2);
    expect(rejected[0].reason).toBe("a must equal b");
  });

  it("Texture_Sampler: 18 cartesian, 10 valid, samplerPresent=false only with REPEAT/REPEAT", () => {
    expect(cartesian(textureSampler.axes)).toHaveLength(18);
    const { valid } = validPermutations(textureSampler);
    expect(valid).toHaveLength(10);
    for (const p of valid.filter((p) => p.samplerPresent === false)) expect(p).toMatchObject({ wrapS: "REPEAT", wrapT: "REPEAT" });
    expect(valid.filter((p) => p.samplerPresent === false)).toHaveLength(1);
  });

  it("pairwise covers every valid value pair (unconstrained, 4 axes x 3 values)", () => {
    const m = { axes: axes({ a: [1, 2, 3], b: [1, 2, 3], c: [1, 2, 3], d: [1, 2, 3] }) };
    const tests = pairwise(m);
    const need = validPairs(m);
    expect(need.size).toBe(6 * 9);
    const got = coveredPairs(m, tests);
    for (const k of need) expect(got.has(k), k).toBe(true);
    expect(tests.length).toBeLessThan(81);
    expect(tests.length).toBeLessThanOrEqual(15); // a greedy 3^4 covering array is near 9
  });

  it("pairwise respects constraints and still covers all VALID pairs", () => {
    const m = {
      axes: axes({ a: ["p", "q", "r"], b: [1, 2, 3], c: [true, false], d: ["x", "y"] }),
      valid: (p: Record<string, unknown>) => (p.a === "p" && p.c === false ? "no" : p.b === 3 && p.d === "y" ? "no" : true) as true | string
    };
    const tests = pairwise(m);
    for (const t of tests) expect(m.valid(t)).toBe(true);
    const got = coveredPairs(m, tests);
    const need = validPairs(m);
    for (const k of need) expect(got.has(k), k).toBe(true);
    // pairs that exist only in invalid permutations are not required
    expect(need.has("0=p|2=false")).toBe(false);
  });

  it("pairwise is deterministic", () => {
    const m = { axes: axes({ a: [1, 2, 3], b: [1, 2, 3], c: [1, 2, 3] }) };
    expect(pairwise(m)).toEqual(pairwise(m));
  });

  it("Texture_Sampler pairwise covers all valid pairs", () => {
    const tests = pairwise(textureSampler);
    const got = coveredPairs(textureSampler, tests);
    for (const k of validPairs(textureSampler)) expect(got.has(k), k).toBe(true);
  });

  it("query parser: axis=v[,v] clauses separated by ; or repeated", () => {
    expect(parseWhere("wrapS=REPEAT,CLAMP_TO_EDGE;wrapT=REPEAT")).toEqual({ wrapS: ["REPEAT", "CLAMP_TO_EDGE"], wrapT: ["REPEAT"] });
    expect(parseWhere(["a=1", "a=2", "b=x"])).toEqual({ a: ["1", "2"], b: ["x"] });
    expect(parseWhere(undefined)).toEqual({});
    expect(() => parseWhere("nonsense")).toThrow(QueryError);
    expect(() => parseWhere("a=")).toThrow(QueryError);
  });

  it("where validation and matching", () => {
    expect(() => validateWhere(textureSampler, { nope: ["x"] })).toThrow(/unknown axis/);
    expect(() => validateWhere(textureSampler, { wrapS: ["DIAGONAL"] })).toThrow(/unknown value/);
    validateWhere(textureSampler, { samplerPresent: ["false"] });
    const { valid } = validPermutations(textureSampler);
    expect(valid.filter((p) => matchesWhere(p, { wrapS: ["MIRRORED_REPEAT"] }))).toHaveLength(3);
  });
});
