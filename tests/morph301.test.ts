/**
 * Oracle proof for the morph-target modules that answer glTF-Sample-Assets issue #301: with the CPU reference renderer
 * (src/oracle/morphRender.ts, which follows the spec's morph arithmetic) every generated cell is all-green and shows no red anywhere
 * in the correct reading, and every mutant (a JSON rewrite that models a broken viewer) that the module declares effective is
 * not green at some sample point AND, unless listed in SOFT below, shows RED somewhere in the cell; an ineffective mutant leaves
 * every sample point green.
 */
import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { colourOf, prepare } from "../src/oracle/morphRender";
import type { Colour } from "../src/oracle/types";

export const MORPH301_IDS = ["mesh.morphInit", "mesh.morphInitLit", "mesh.morphPartial", "mesh.morphColorClamp", "mesh.morphTexCoords", "mesh.morphNormals", "mesh.morphColorAlpha"];

/**
 * Mutants whose wrong reading is only "not green" (dim / mixed colour) in some cells, never red, with the reason.
 * key: `${featureId}/${mutantId}`; the predicate selects the cells.
 */
const SOFT: Record<string, { why: string; where: (p: Params) => boolean }> = {
  "mesh.morphColorClamp/ignores-morph-targets": { why: "javagl's red-channel numbers: the unmorphed 0.25 red is (137, 114, 0), not green but not red either", where: (p) => p.case === "rgbJavagl" },
  "mesh.morphColorClamp/clamp-sum-then-add": { why: "javagl's red-channel numbers: wrong1 = 0.25 is (137, 114, 0), not green but not red either", where: (p) => p.case === "rgbJavagl" },
  "mesh.morphInit/snaps-fractional-weights-up": { why: "a plate twice its size still covers the X; only the check art moves off its sample points (white / green mix, not red)", where: (p) => p.attribute === "POSITION" },
  "mesh.morphInit/clamps-weights-to-unit": { why: "a clamped w=2 colour delta gives half the green, a dim green-brown (other), not red", where: (p) => p.attribute === "COLOR_0" && p.weights === "over" }
};

const dec = new TextDecoder();
function assetOf(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)), markers };
}
const stagingOf = (f: FeatureModule, p: Params) => ((typeof f.lighting === "function" ? f.lighting(p) : f.lighting) === "lit" ? "lit" : "flat") as "lit" | "flat";

function samples(markers: MarkerMeta[]): { id: string; x: number; y: number }[] {
  const out: { id: string; x: number; y: number }[] = [];
  for (const m of markers) {
    if (m.oracle === "goldenOnly") continue;
    for (const s of m.samplePoints ?? [{ s: 0.5, t: 0.5 }]) {
      out.push({ id: m.id, x: m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]), y: m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]) });
    }
  }
  return out;
}
/** Colours at the marker sample points and over a grid of the cell's 1 x 1 backplate (is red visible anywhere?). */
function look(json: any, markers: MarkerMeta[], staging: "lit" | "flat") { // eslint-disable-line @typescript-eslint/no-explicit-any
  const pr = prepare(json, { staging });
  const pts = samples(markers).map((s) => colourOf(pr, s.x, s.y));
  let red = pts.includes("red");
  for (let i = 0; i <= 20 && !red; i++) for (let j = 0; j <= 20 && !red; j++) if (colourOf(pr, -0.5 + i / 20, -0.5 + j / 20) === "red") red = true;
  return { pts, red };
}
const green = (c: Colour[]) => c.every((x) => x === "green");

for (const id of MORPH301_IDS) {
  const f = getFeature(id);
  if (!f) continue;
  describe(`morph oracle: ${id}`, () => {
    const { valid } = validPermutations(f);
    it("has permutations and mutants with rewrites", () => {
      expect(valid.length).toBeGreaterThan(0);
      expect(f.mutants!.length).toBeGreaterThanOrEqual(3);
      for (const m of f.mutants!) expect(m.rewrite, m.id).toBeTruthy();
    });
    it("correct reading: every sample point green and no red anywhere in the cell", () => {
      for (const p of valid) {
        const { json, markers } = assetOf(f, p);
        const v = look(json, markers, stagingOf(f, p));
        expect(v.pts, JSON.stringify(p)).toEqual(v.pts.map(() => "green"));
        expect(v.red, `red visible in ${JSON.stringify(p)}`).toBe(false);
      }
    });
    it("every mutant is caught (red) exactly where its `mutate` says it is effective", () => {
      const bitten = new Map<string, number>();
      for (const m of f.mutants!) {
        for (const p of valid) {
          const { json, markers } = assetOf(f, p);
          const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          const v = look(clone, markers, stagingOf(f, p));
          if (effective) {
            expect(green(v.pts), `${m.id} must not be all green on ${JSON.stringify(p)}`).toBe(false);
            const soft = SOFT[`${id}/${m.id}`]?.where(p);
            if (!soft) expect(v.red, `${m.id} must show red on ${JSON.stringify(p)}`).toBe(true);
            bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else expect(green(v.pts), `${m.id} is declared ineffective on ${JSON.stringify(p)}`).toBe(true);
        }
      }
      for (const m of f.mutants!) expect(bitten.get(m.id) ?? 0, `${m.id} bites somewhere`).toBeGreaterThan(0);
    });
  });
}
