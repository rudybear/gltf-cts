import { describe, expect, it } from "vitest";
import { getFeature, validPermutations } from "../src";
import { embeddedJson, verdict } from "./gaps-helpers";

/** KHR_node_selectability / KHR_node_hoverability / KHR_xmp_json_ld: loads-and-ignored modules. */
describe.each(["ext.nodeSelectability", "ext.nodeHoverability", "ext.xmp"])("%s", (id) => {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  it("every permutation: correct reading is all green, declared extensions listed in extensionsUsed", () => {
    expect(valid.length).toBeGreaterThan(10);
    for (const p of valid) {
      const { json, markers } = embeddedJson(f, p);
      expect(verdict(json, markers), JSON.stringify(p)).toEqual([]);
      for (const n of Object.keys(json.extensions ?? {})) expect(json.extensionsUsed).toContain(n);
      const used = JSON.stringify(json.nodes) + JSON.stringify(json.asset) + JSON.stringify(json.meshes ?? []) + JSON.stringify(json.scenes ?? []);
      for (const n of ["KHR_node_selectability", "KHR_node_hoverability", "KHR_xmp_json_ld"]) if (used.includes(n) || JSON.stringify(json.extensions ?? {}).includes(n)) expect(json.extensionsUsed, n).toContain(n);
    }
  });
  it("every effective mutant shows red / not green; every mutant bites somewhere", () => {
    const bitten = new Map<string, number>();
    for (const p of valid) {
      const { json, markers } = embeddedJson(f, p);
      for (const m of f.mutants!) {
        const viewer = m.mutate(p);
        const effective = Object.keys(viewer).some((k) => viewer[k] !== p[k]);
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        const fails = verdict(clone, markers);
        if (effective) { expect(fails.length, `${m.id} ${JSON.stringify(p)}`).toBeGreaterThan(0); bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1); }
        else expect(fails, `${m.id} declared a no-op on ${JSON.stringify(p)}`).toEqual([]);
      }
    }
    for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, m.id).toBeGreaterThan(0);
  });
});

describe("shapes", () => {
  it("node flags: hierarchy wrapper and payload", () => {
    const f = getFeature("ext.nodeSelectability")!;
    const { json } = embeddedJson(f, { self: "true", ancestor: "false", depth: 2, with: "other-false" });
    const chk = json.nodes.findIndex((n: any) => n.name === "check.plate");
    const mid = json.nodes.findIndex((n: any) => (n.children ?? []).includes(chk));
    const top = json.nodes.findIndex((n: any) => (n.children ?? []).includes(mid));
    expect(json.nodes[chk].extensions).toEqual({ KHR_node_selectability: { selectable: true }, KHR_node_hoverability: { hoverable: false } });
    expect(json.nodes[mid].extensions).toBeUndefined();
    expect(json.nodes[top].extensions.KHR_node_selectability).toEqual({ selectable: false });
    expect(json.extensionsUsed).toEqual(expect.arrayContaining(["KHR_node_selectability", "KHR_node_hoverability"]));
  });
  it("xmp: every host kind references the last packet", () => {
    const f = getFeature("ext.xmp")!;
    const { json } = embeddedJson(f, { host: "all", packets: 3, kind: "dublinCore" });
    expect(json.extensions.KHR_xmp_json_ld.packets).toHaveLength(3);
    expect(json.asset.extensions.KHR_xmp_json_ld.packet).toBe(0);
    for (const o of [json.scenes[0], json.meshes.find((m: any) => m.name === "check.plate"), json.images.find((i: any) => i.name === "geom_atlas_bl"), json.animations[0]]) expect(o.extensions.KHR_xmp_json_ld.packet).toBeGreaterThanOrEqual(0);
    expect(json.animations).toHaveLength(1);
  });
});
