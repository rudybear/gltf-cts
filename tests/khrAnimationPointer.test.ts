import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type FeatureModule, type MarkerMeta, type Params } from "../src";
import { animationDuration } from "../src/oracle/animation";
import { evaluate, loadBuffers, meshKind, readAccessor, visibleAt, colourAt, type EvalOptions } from "../src/oracle/sceneEval";
import { geomImage } from "../src/features/geom/common";
import { MARGIN } from "../src/features/anim/common";

const dec = new TextDecoder();
export function assetJson(f: FeatureModule, p: Params) {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc, markers } = buildCellAsset(plan);
  const out = doc.finish("glTF-Embedded", "t");
  return { json: JSON.parse(dec.decode(out.get("t.gltf")!)), markers, plan };
}
export const dur = (json: any) => {
  const bufs = loadBuffers(json);
  return animationDuration(json, (i) => readAccessor(json, bufs, i));
};
/** World corners (BL, BR, TR, TL) of a plate mesh at time t. */
export function plateCorners(json: any, name: string, t: number, opts: EvalOptions): number[][] {
  const { prims } = evaluate(json, { ...opts, time: t });
  const ps = prims.filter((x) => (name === "check.plate" ? x.mesh.startsWith("check") : x.mesh === name)).map((x) => x.positions);
  const [a, b] = [ps[0], ps[ps.length - 1]];
  return [a[0], b[1], b[2], a[5]];
}
const bil = (c: number[][], u: number, v: number) => [0, 1].map((k) => (1 - v) * ((1 - u) * c[0][k] + u * c[1][k]) + v * ((1 - u) * c[3][k] + u * c[2][k]));
export const grid = (d: number, step: number) => Array.from({ length: Math.floor(d / step) }, (_, k) => k * step + 0.0037);

export interface Look { red: number; notCheck: string[]; samples: string[] }
/** What a viewer shows at time t: is the X plate fully covered by the check plate, and are the marker's sample points green? */
export function look(json: any, markers: MarkerMeta[], t: number, opts: EvalOptions = {}, frames = false): Look {
  const { tris } = evaluate(json, { ...opts, time: t });
  const xs = plateCorners(json, "x.plate", t, opts);
  let red = 0;
  const notCheck: string[] = [];
  const N = 8;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const [x, y] = bil(xs, 0.02 + (0.96 * i) / N, 0.02 + (0.96 * j) / N);
      const hit = visibleAt(tris, x, y);
      if (!hit || meshKind(hit.tri.mesh) !== "check") (red++, notCheck.push(`${hit ? hit.tri.mesh : "nothing"}@${x.toFixed(2)},${y.toFixed(2)}`));
    }
  const samples: string[] = [];
  if (frames)
    for (const m of markers) {
      const fr = m.timed?.find((f) => f.time === t);
      if (!fr) continue;
      for (const s of fr.samplePoints ?? []) {
        const x = fr.box.min[0] + s.s * (fr.box.max[0] - fr.box.min[0]);
        const y = fr.box.max[1] - s.t * (fr.box.max[1] - fr.box.min[1]);
        const c = colourAt(json, tris, x, y, geomImage);
        if (c !== "green") samples.push(`${c}@${s.s.toFixed(2)},${s.t.toFixed(2)}`);
      }
    }
  return { red, notCheck, samples };
}

/** Shared lockstep checks for a module whose check plate is a mesh moved by the animation. */
export function lockstepSuite(id: string, extra?: (f: FeatureModule, assets: ReturnType<typeof assetJson>[]) => void) {
  const f = getFeature(id);
  describe(`lockstep oracle: ${id}`, () => {
    const { valid } = validPermutations(f!);
    const assets = valid.map((p) => ({ p, ...assetJson(f!, p) }));
    it("has permutations; every pointer channel is node-less and valid JSON pointer syntax", () => {
      expect(assets.length).toBeGreaterThan(0);
      for (const { json, p } of assets) {
        expect(json.extensionsUsed, JSON.stringify(p)).toContain("KHR_animation_pointer");
        for (const a of json.animations)
          for (const c of a.channels) if (c.target.path === "pointer") {
            expect(c.target.node).toBeUndefined();
            expect(c.target.extensions.KHR_animation_pointer.pointer).toMatch(/^\/[a-zA-Z_]/);
          }
      }
    });
    it("correct viewer: covered X plate and all-green sample points at a dense time grid and at the manifest times", () => {
      for (const { p, json, markers } of assets) {
        const times = new Set([...grid(dur(json), 1 / 12), ...f!.times!(p)]);
        for (const t of times) {
          const l = look(json, markers, t, {}, f!.times!(p).includes(t));
          expect(l.notCheck, `${JSON.stringify(p)} t=${t}`).toEqual([]);
          expect(l.samples, `${JSON.stringify(p)} t=${t}`).toEqual([]);
        }
      }
    });
    it("a viewer that does not animate shows the red X at rest", () => {
      for (const { p, json } of assets) {
        const clone = structuredClone(json);
        delete clone.animations;
        expect(look(clone, [], 0).red, JSON.stringify(p)).toBeGreaterThan(0);
      }
    });
    it("mutants: red at some manifest time exactly where `mutate` says they are effective", () => {
      const bitten = new Map<string, number>();
      const problems: string[] = [];
      for (const m of f!.mutants!) {
        for (const { p, json, markers } of assets) {
          const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          const times = f!.times!(p);
          const reds = times.filter((t) => look(clone, markers, t, m.evalOptions).red > 0);
          const fails = times.filter((t) => look(clone, markers, t, m.evalOptions, true).samples.length > 0);
          if (effective) {
            if (!reds.length) problems.push(`${m.id}: no red at any manifest time on ${JSON.stringify(p)}`);
            else if (!fails.length) problems.push(`${m.id}: sample points never fail on ${JSON.stringify(p)}`);
            else bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
          } else if (reds.length) problems.push(`${m.id}: declared ineffective but red at t=${reds.join(",")} on ${JSON.stringify(p)}`);
        }
      }
      for (const m of f!.mutants!) if (!(bitten.get(m.id) ?? 0)) problems.push(`${m.id} bites nowhere`);
      expect(problems).toEqual([]);
    });
    extra?.(f!, assets);
  });
}
void MARGIN;

lockstepSuite("khr.animationPointer.node");
lockstepSuite("khr.animationPointer.objects");

// ---------------------------------------------------------------------------------------------------------------------
// texture transform: the green block of the alpha-masked texture follows the animated transform; the X plate is a node-channel reference
import { blockCorners, ttAt, BLOCK_WORLD } from "../src/features/khr/animationPointerTexture";

const inQuad = (c: number[][], x: number, y: number, slack = 0): boolean => {
  // convex quad BL, BR, TR, TL (any rotation): point-in-polygon by consistent cross-product sign, `slack` shrinks the quad
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const cr = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / len;
    if (cr < slack * (sign || 1) && sign !== 0 && Math.sign(cr) !== sign) return false;
    if (Math.abs(cr) <= slack) return false;
    const s = Math.sign(cr);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
};

function lookTT(json: any, markers: MarkerMeta[], t: number, frames = false): Look & { outside: number } {
  const bufs = loadBuffers(json);
  const read = (i: number) => readAccessor(json, bufs, i);
  const tt = ttAt(json, read, t);
  const plate = json.nodes.find((n: any) => n.name === "check.holder");
  const origin = markers[0]?.box ? [0, 0] : [0, 0];
  void plate; void origin;
  // cell origin: the X plate's world corners tell where the cell sits (rest X at its pose is compared in world space)
  const { prims } = evaluate(json, { time: t });
  const xp = prims.find((x) => x.mesh === "x.plate")!;
  const xs = [xp.positions[0], xp.positions[1], xp.positions[2], xp.positions[5]];
  // the check holder's world position: the block corners are plate-local; find the check.plate placeholder via evaluating the plate mesh
  const cp = prims.find((x) => x.mesh.startsWith("check"))!;
  const c0 = [(cp.positions[0][0] + cp.positions[2][0]) / 2, (cp.positions[0][1] + cp.positions[2][1]) / 2];
  const blk = blockCorners(tt).map(([x, y]) => [x + c0[0], y + c0[1]]);
  let red = 0;
  const notCheck: string[] = [];
  const N = 8;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const [x, y] = bil(xs, 0.02 + (0.96 * i) / N, 0.02 + (0.96 * j) / N);
      if (!inQuad(blk, x, y)) (red++, notCheck.push(`@${x.toFixed(2)},${y.toFixed(2)}`));
    }
  const samples: string[] = [];
  let outside = 0;
  if (frames)
    for (const m of markers) {
      const fr = m.timed?.find((f) => f.time === t);
      if (!fr) continue;
      for (const s of fr.samplePoints ?? []) {
        const x = fr.box.min[0] + s.s * (fr.box.max[0] - fr.box.min[0]);
        const y = fr.box.max[1] - s.t * (fr.box.max[1] - fr.box.min[1]);
        if (!inQuad(blk, x, y)) (samples.push(`@${s.s.toFixed(2)},${s.t.toFixed(2)}`), outside++);
      }
    }
  // the block must stay inside the plate quad (its uv window [0,1]^2) so no clipping hides part of it
  const plateQ = [[-0.48, -0.48], [0.48, -0.48], [0.48, 0.48], [-0.48, 0.48]];
  const clipped = blockCorners(tt).filter(([x, y]) => !inQuad(plateQ, x, y)).length;
  return { red, notCheck, samples, outside: outside + clipped * 1000 };
}

describe("lockstep oracle: khr.animationPointer.texture", () => {
  const f = getFeature("khr.animationPointer.texture")!;
  const { valid } = validPermutations(f);
  const assets = valid.map((p) => ({ p, ...assetJson(f, p) }));
  it("permutations exist; channels are node-less pointers into the baseColorTexture transform of the animated material", () => {
    expect(assets.length).toBe(21);
    for (const { json, p } of assets) {
      expect(json.extensionsUsed).toEqual(expect.arrayContaining(["KHR_animation_pointer", "KHR_texture_transform"]));
      const c = json.animations[0].channels.find((x: any) => x.target.path === "pointer");
      expect(c.target.extensions.KHR_animation_pointer.pointer, JSON.stringify(p)).toMatch(/^\/materials\/\d+\/pbrMetallicRoughness\/baseColorTexture\/extensions\/KHR_texture_transform\/(offset|scale|rotation)$/);
    }
  });
  it("correct viewer: the X plate stays inside the green block, the block never clips the plate window, samples inside the block", () => {
    for (const { p, json, markers } of assets) {
      const times = new Set([...grid(dur(json), 1 / 12), ...f.times!(p)]);
      for (const t of times) {
        const l = lookTT(json, markers, t, f.times!(p).includes(t));
        expect(l.notCheck, `${JSON.stringify(p)} t=${t}`).toEqual([]);
        expect(l.samples, `${JSON.stringify(p)} t=${t}`).toEqual([]);
        expect(l.outside, `${JSON.stringify(p)} t=${t} (block clipped by the plate window)`).toBe(0);
      }
    }
  });
  it("a viewer that does not animate shows the red X at rest", () => {
    for (const { p, json } of assets) {
      const clone = structuredClone(json);
      delete clone.animations;
      expect(lookTT(clone, [], 0).red, JSON.stringify(p)).toBeGreaterThan(0);
    }
  });
  it("mutants: red exactly where `mutate` says they are effective", () => {
    const bitten = new Map<string, number>();
    const problems: string[] = [];
    for (const m of f.mutants!) {
      for (const { p, json, markers } of assets) {
        const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
        const clone = structuredClone(json);
        m.rewrite!(clone, p);
        const times = f.times!(p);
        const reds = times.filter((t) => lookTT(clone, markers, t).red > 0);
        const fails = times.filter((t) => lookTT(clone, markers, t, true).samples.length > 0);
        if (effective) {
          if (!reds.length) problems.push(`${m.id}: no red at any manifest time on ${JSON.stringify(p)}`);
          else if (!fails.length) problems.push(`${m.id}: sample points never fail on ${JSON.stringify(p)}`);
          else bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1);
        } else if (reds.length) problems.push(`${m.id}: declared ineffective but red at t=${reds.join(",")} on ${JSON.stringify(p)}`);
      }
    }
    for (const m of f.mutants!) if (!(bitten.get(m.id) ?? 0)) problems.push(`${m.id} bites nowhere`);
    expect(problems).toEqual([]);
  });
  it("block size matches the check plate sample frame", () => {
    expect(BLOCK_WORLD[0]).toBeGreaterThan(0.39);
    expect(BLOCK_WORLD[1]).toBeGreaterThan(0.23);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Object Model applier: what a correct KHR_animation_pointer viewer does to the JSON at time t, then the static scene evaluator
import { pointerChannels, sampleChannel } from "../src/oracle/animation";

/** Apply every pointer channel (not node TRS) at time t to a clone of the JSON, following the pointer into the document. */
export function applyPointers(json: any, t: number): any {
  const out = structuredClone(json);
  const bufs = loadBuffers(json);
  const read = (i: number) => readAccessor(json, bufs, i);
  (json.animations ?? []).forEach((_: unknown, ai: number) => {
    for (const { pointer, data } of pointerChannels(json, read, ai)) {
      const v = sampleChannel(data, t);
      if (!v) continue;
      const seg = pointer.split("/").slice(1);
      let o = out;
      for (const k of seg.slice(0, -1)) {
        if (o[k] === undefined) { o = undefined; break; }
        o = o[k];
      }
      if (o === undefined) continue; // unresolvable pointer: nothing animated
      const last = seg[seg.length - 1];
      const cur = o[last];
      if (typeof cur === "boolean") o[last] = v[0] !== 0;
      else if (Array.isArray(cur) || (cur === undefined && v.length > 1)) o[last] = v;
      else o[last] = v[0];
    }
  });
  return out;
}
const srgb = (c: number) => { const x = Math.max(0, Math.min(1, c)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };

/** Static view of an applied document: material display colour, MASK discard, hidden nodes. */
export function viewOf(applied: any): any {
  const j = structuredClone(applied);
  for (const m of j.materials ?? []) {
    const base = m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
    const es = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const em = (Array.isArray(m.emissiveFactor) ? m.emissiveFactor : [0, 0, 0]).map((x: number) => x * es);
    if (m.name === "fx.anim") {
      m.__discard = m.alphaMode === "MASK" && base[3] < (m.alphaCutoff ?? 0.5);
      m.pbrMetallicRoughness.baseColorFactor = [0, 1, 2].map((c) => srgb(base[c] + em[c])).concat([1]);
    }
  }
  const discarded = new Set<number>((j.materials ?? []).map((m: any, i: number) => (m.__discard ? i : -1)).filter((i: number) => i >= 0));
  for (const m of j.meshes) if (m.primitives.some((p: any) => discarded.has(p.material))) m.primitives = m.primitives.filter((p: any) => !discarded.has(p.material));
  const hide = (i: number) => { const n = j.nodes[i]; delete n.mesh; (n.children ?? []).forEach(hide); };
  j.nodes.forEach((n: any, i: number) => n.extensions?.KHR_node_visibility?.visible === false && hide(i));
  for (const m of j.meshes) m.primitives = m.primitives.length ? m.primitives : [];
  return j;
}
function staticLook(json: any, markers: MarkerMeta[], t: number): { classes: string[] } {
  const v = viewOf(applyPointers(json, t));
  // drop empty meshes the evaluator would choke on
  v.nodes.forEach((n: any) => n.mesh !== undefined && !v.meshes[n.mesh].primitives.length && delete n.mesh);
  const { tris } = evaluate(v, {});
  const classes: string[] = [];
  for (const m of markers) for (const s of m.samplePoints ?? []) {
    const x = m.box.min[0] + s.s * (m.box.max[0] - m.box.min[0]);
    const y = m.box.max[1] - s.t * (m.box.max[1] - m.box.min[1]);
    classes.push(colourAt(v, tris, x, y, geomImage));
  }
  return { classes };
}

for (const id of ["khr.animationPointer.material", "khr.animationPointer.visibility"]) {
  describe(`pointer applier oracle: ${id}`, () => {
    const f = getFeature(id)!;
    const { valid } = validPermutations(f);
    const assets = valid.map((p) => ({ p, ...assetJson(f, p) }));
    it("pointers are node-less channels; every pointer resolves to a defined property of the asset", () => {
      for (const { json, p } of assets) {
        expect(json.extensionsUsed, JSON.stringify(p)).toContain("KHR_animation_pointer");
        for (const c of json.animations[0].channels) {
          expect(c.target.node).toBeUndefined();
          const seg = c.target.extensions.KHR_animation_pointer.pointer.split("/").slice(1);
          let o = json;
          // README l.43-45: the parent object must exist; the property itself may be implied by its default (the `...Default` properties)
          const defaulted = String(p.property).endsWith("Default");
          seg.forEach((k: string, i: number) => { if (defaulted && i === seg.length - 1) { expect(o?.[k], `${JSON.stringify(p)} ${seg.join("/")} is omitted`).toBeUndefined(); return; } expect(o?.[k], `${JSON.stringify(p)} ${seg.join("/")}`).not.toBeUndefined(); o = o[k]; });
        }
      }
    });
    it("correct viewer: every sample point green at a dense grid and at the manifest times; keys valid", () => {
      for (const { p, json, markers } of assets) {
        const times = [...grid(dur(json), 1 / 12), ...f.times!(p)];
        for (const t of times) {
          const { classes } = staticLook(json, markers, t);
          expect(classes.filter((c) => c !== "green"), `${JSON.stringify(p)} t=${t}`).toEqual([]);
        }
      }
    });
    it("rest (no pointer support): the plate is not green at any sample time", () => {
      for (const { p, json, markers } of assets) {
        const clone = structuredClone(json);
        delete clone.animations;
        const { classes } = staticLook(clone, markers, 0);
        expect(classes.filter((c) => c !== "green").length, JSON.stringify(p)).toBeGreaterThan(0);
        if (!String(p.property).startsWith("emissiveStrength") && !String(p.property).endsWith("Default")) expect(classes.filter((c) => c === "red").length, `${JSON.stringify(p)} falls back to red`).toBeGreaterThan(0);
      }
    });
    it("mutants: non-green where effective, green where declared ineffective", () => {
      const problems: string[] = [];
      const bitten = new Map<string, number>();
      for (const m of f.mutants!) {
        for (const { p, json, markers } of assets) {
          const effective = Object.keys(m.mutate(p)).some((k) => m.mutate(p)[k] !== p[k]);
          const clone = structuredClone(json);
          m.rewrite!(clone, p);
          const bad = f.times!(p).filter((t) => staticLook(clone, markers, t).classes.some((c) => c !== "green"));
          if (effective) bad.length ? bitten.set(m.id, (bitten.get(m.id) ?? 0) + 1) : problems.push(`${m.id}: still green on ${JSON.stringify(p)}`);
          else if (bad.length) problems.push(`${m.id}: declared ineffective but not green on ${JSON.stringify(p)}`);
        }
      }
      for (const m of f.mutants!) if (!bitten.get(m.id)) problems.push(`${m.id} bites nowhere`);
      expect(problems).toEqual([]);
    });
  });
}
