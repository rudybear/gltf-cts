import { it } from "vitest";
import { interactivityFeatures, judgeAsset } from "./interactivity-helpers";
import { validPermutations } from "../src";
it("dbg", () => {
  for (const f of interactivityFeatures())
    for (const params of validPermutations(f).valid) {
      const { outcomes } = judgeAsset(f, params);
      for (const o of outcomes) if (!o.moved || !o.passVar) console.log(f.id, params.set, o.cell, o.rows.map((r) => (r ? "1" : "0")).join(""));
    }
});
