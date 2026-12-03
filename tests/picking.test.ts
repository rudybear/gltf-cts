import { describe, expect, it } from "vitest";
import { getFeature, validPermutations } from "../src";
import { expectedPick, switchedOff } from "../src/oracle/picking";
import { embeddedJson } from "./gaps-helpers";

/** Harness-provided reference picking (src/oracle/picking.ts) follows the spec rule: false covers the subtree, even children saying true. */
describe("expectedPick (reference behaviour for KHR_node_selectability / hoverability)", () => {
  const f = getFeature("ext.nodeSelectability")!;
  it("every cell: the check plate unless self/ancestor says false, then the X plate behind it", () => {
    for (const p of validPermutations(f).valid) {
      const { json } = embeddedJson(f, p);
      const off = p.self === "false" || p.ancestor === "false";
      expect(expectedPick(json, 0, 0, "KHR_node_selectability", "selectable"), JSON.stringify(p)).toBe(off ? "x.plate" : "check.plate");
      // the sibling extension is a different flag: hoverability is unaffected unless the cell adds it as false on the same nodes
      expect(expectedPick(json, 0, 0, "KHR_node_hoverability", "hoverable")).toBe(p.with === "other-false" ? "x.plate" : "check.plate");
    }
  });
  it("false on an ancestor beats true on the child", () => {
    const { json } = embeddedJson(f, { self: "true", ancestor: "false", depth: 1, with: "none" });
    expect(switchedOff(json, "KHR_node_selectability", "selectable")).toEqual(new Set(["group", "check.plate"]));
  });
});
