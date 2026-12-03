import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { CASES, classify, designOf, irradiance, kindOf, shadeAsset, type LightDef, type WorldLight } from "../src/features/khr/lightsPunctual";

const f = getFeature("khr.lightsPunctual")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const plan = (p: Params) => planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
const asset = (p: Params) => JSON.parse(dec.decode(buildCellAsset(plan(p)).doc.finish("glTF-Embedded", "t").get("t.gltf")!));
const worldLight = (def: LightDef, pos: [number, number, number], dir: [number, number, number]): WorldLight => ({ def, pos, dir, scale: 1 });

describe("KHR_lights_punctual (khr.lightsPunctual)", () => {
  it("has one valid permutation per case, lists the extension, asks for the asset-lights staging", () => {
    expect(valid).toHaveLength(CASES.length);
    expect(f.lighting).toBe("asset");
    for (const p of valid) expect(asset(p).extensionsUsed).toContain("KHR_lights_punctual");
    expect(asset({ case: "hidden-node" }).extensionsUsed).toContain("KHR_node_visibility");
  });

  it("evaluator matches the spec formulas by hand (README l.104-106, l.160-169)", () => {
    const N: [number, number, number] = [0, 0, 1];
    // directional, lux E, head on: albedo * E / PI
    expect(irradiance([worldLight({ type: "directional", intensity: Math.PI }, [0, 0, 0], [0, 0, -1])], [0, 0, 0], N)[1]).toBeCloseTo(1, 9);
    // point, candela I, 2 m away: I / d^2 / PI
    expect(irradiance([worldLight({ type: "point", intensity: 4 * Math.PI }, [0, 0, 2], [0, 0, -1])], [0, 0, 0], N)[0]).toBeCloseTo(1, 9);
    // range window max(min(1 - (d/r)^4, 1), 0): at d = r / 2 it is 15/16; beyond r it is 0
    const pt = (range: number) => worldLight({ type: "point", intensity: Math.PI, range }, [0, 0, 1], [0, 0, -1]);
    expect(irradiance([pt(2)], [0, 0, 0], N)[0]).toBeCloseTo(15 / 16, 9);
    expect(irradiance([pt(0.9)], [0, 0, 0], N)[0]).toBe(0);
    // spot: at the outer angle 0, at the inner angle 1 (relative), halfway in cos the square
    const sp = worldLight({ type: "spot", intensity: Math.PI, spot: { innerConeAngle: 0.2, outerConeAngle: 0.6 } }, [0, 0, 1], [0, 0, -1]);
    const at = (a: number) => irradiance([sp], [Math.tan(a), 0, 0], N)[0] / (Math.cos(a) / (1 + Math.tan(a) ** 2));
    expect(at(0.2)).toBeCloseTo(1, 6);
    expect(at(0.6 + 1e-3)).toBe(0);
    const mid = (Math.cos(0.2) + Math.cos(0.6)) / 2;
    expect(at(Math.acos(mid))).toBeCloseTo(0.25, 6);
    // the spec's defaults: inner 0, outer PI/4
    const def = worldLight({ type: "spot", intensity: Math.PI, spot: {} }, [0, 0, 1], [0, 0, -1]);
    expect(irradiance([def], [Math.tan(0.8), 0, 0], N)[0]).toBe(0);
    expect(irradiance([def], [Math.tan(0.7), 0, 0], N)[0]).toBeGreaterThan(0);
  });

  it("every probe is unambiguous: lit probes >= 0.5, dark probes <= 0.3", () => {
    for (const c of CASES) {
      const d = designOf({ case: c });
      for (const p of d.probes) expect(() => kindOf(d, p), `${c}/${p.id}`).not.toThrow();
      expect(d.probes.some((p) => kindOf(d, p) === "lit"), c).toBe(true);
    }
  });

  it("an independent read of the generated glTF: correct = all green; no lights = every lit probe red", () => {
    for (const p of valid) {
      const json = asset(p);
      const out = shadeAsset(json);
      for (const s of out) expect(s.colours, `${p.case}/${s.id}`).toEqual(["green", "green", "green", "green", "green"]);
      // the viewer that ignores the extension
      const bare = structuredClone(json);
      bare.extensionsUsed = bare.extensionsUsed.filter((e: string) => e !== "KHR_lights_punctual");
      const none = shadeAsset(bare);
      expect(none.some((s) => s.colours.includes("red")), String(p.case)).toBe(true);
    }
  });

  it("simulate: correct = all green; every declared mutant is not green and shows red or non-green", () => {
    const ps = valid.map((p) => plan(p));
    let n = 0;
    for (const t of ps) {
      const markers = buildCellAsset(t).markers;
      const ok = f.simulate!(markers, t.params);
      expect(ok.flat().every((c) => c === "green"), String(t.params.case)).toBe(true);
      for (const m of f.mutants!) {
        if (m.appliesTo && !m.appliesTo(t.params)) continue;
        n++;
        const bad = f.simulate!(markers, m.mutate(t.params));
        expect(bad.flat().some((c) => c !== "green"), `${t.params.case} / ${m.id}`).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(40);
  });

  it("mutant rewrites applied to the real asset JSON are caught by the independent reader", () => {
    for (const p of valid) {
      const json = asset(p);
      for (const m of f.mutants!) {
        if (m.appliesTo && !m.appliesTo(p)) continue;
        const j = structuredClone(json);
        m.rewrite!(j, p);
        const out = shadeAsset(j);
        expect(out.some((s) => s.colours.some((c) => c !== "green")), `${p.case} / ${m.id}`).toBe(true);
      }
    }
  });

  it("probe classification: a dark probe stays green until it is really lit; a lit probe needs the light", () => {
    expect(classify([0.9, 0.9, 0.9], [0, 0.55, 0.2], [0, 0, 0])).toBe("green");
    expect(classify([0.9, 0.9, 0.9], [0, 0.55, 0.2], [0.9, 0.9, 0.9])).toBe("other");
    expect(classify([0, 1, 0.1], [0.15, 0, 0], [0, 0, 0])).toBe("red");
    expect(classify([0, 1, 0.1], [0.15, 0, 0], [0.9, 0.9, 0.9])).toBe("green");
  });
});
