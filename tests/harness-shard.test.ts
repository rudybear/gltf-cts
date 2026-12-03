import { describe, expect, it } from "vitest";
import { shardTests, testCost } from "../harness/run";

const mk = (name: string, mutants: number, extra: Record<string, unknown> = {}) => ({ name, mutants: new Array(mutants).fill(0), ...extra });

describe("render sharding", () => {
  const tests = [
    mk("a", 0), mk("b", 14, { interactivity: { duration: 2 } }), mk("c", 3, { times: [0, 1, 2] }), mk("d", 1),
    mk("e", 20, { interactivity: { duration: 0.2 } }), mk("f", 2, { layout: "sheet" }), mk("g", 5), mk("h", 0)
  ];

  it("partitions every test into exactly one shard, keeping the original order", () => {
    for (const n of [1, 2, 3, 5]) {
      const parts = Array.from({ length: n }, (_, k) => shardTests(tests, { i: k + 1, n }));
      const names = parts.flat().map((t) => t.name).sort();
      expect(names).toEqual(tests.map((t) => t.name).sort());
      for (const p of parts) expect(p.map((t) => t.name)).toEqual(tests.filter((t) => p.includes(t)).map((t) => t.name));
    }
  });

  it("is deterministic and balances cost (greedy LPT)", () => {
    const a = shardTests(tests, { i: 2, n: 3 }).map((t) => t.name);
    const b = shardTests(tests, { i: 2, n: 3 }).map((t) => t.name);
    expect(a).toEqual(b);
    const loads = [1, 2, 3].map((i) => shardTests(tests, { i, n: 3 }).reduce((s, t) => s + testCost(t), 0));
    const max = Math.max(...tests.map(testCost));
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(max);
  });

  it("weights interactivity assets and sample times above plain cells", () => {
    expect(testCost(mk("x", 0, { interactivity: { duration: 2 } }))).toBeGreaterThan(testCost(mk("y", 0)));
    expect(testCost(mk("x", 0, { times: [0, 1, 2, 3] }))).toBe(4);
  });
});
