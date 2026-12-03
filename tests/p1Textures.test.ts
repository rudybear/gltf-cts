import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Colour, type Params } from "../src";
import { fromDataUri } from "../src/builder/bytes";

const dec = new TextDecoder();
const planOf = (id: string, p: Params) => planTests({ features: [id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
const assetOf = (id: string, p: Params) => {
  const { doc, markers } = buildCellAsset(planOf(id, p));
  return { json: JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as Record<string, any>, markers }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** Generic proof for a module: correct reading all green; every mutant not green (and red where `redOk`) somewhere; no-op mutants stay green; every rewrite changes the asset. */
export function proveModule(id: string, opts: { allowNoRed?: string[] } = {}) {
  const f = getFeature(id)!;
  const { valid } = validPermutations(f);
  const stats = new Map<string, { effective: number; red: number }>(f.mutants!.map((m) => [m.id, { effective: 0, red: 0 }]));
  for (const p of valid) {
    const { json, markers } = assetOf(id, p);
    const good = f.simulate!(markers, p).flat();
    expect(good.every((c) => c === "green"), `${id} ${JSON.stringify(p)} correct reading: ${good}`).toBe(true);
    for (const m of f.mutants!) {
      const viewer = m.mutate(p);
      const applies = m.appliesTo ? m.appliesTo(p) : true;
      const noop = Object.keys(viewer).every((k) => viewer[k] === p[k]);
      const cols: Colour[] = f.simulate!(markers, viewer).flat();
      const s = stats.get(m.id)!;
      if (noop || !applies) {
        expect(cols.every((c) => c === "green"), `${m.id} is a no-op on ${JSON.stringify(p)}`).toBe(true);
        continue;
      }
      s.effective++;
      expect(cols.some((c) => c !== "green"), `${m.id} not visible on ${JSON.stringify(p)}`).toBe(true);
      if (cols.includes("red")) s.red++;
      const clone = JSON.parse(JSON.stringify(json));
      m.rewrite!(clone, p);
      expect(JSON.stringify(clone) !== JSON.stringify(json), `${m.id} rewrite changes nothing on ${JSON.stringify(p)}`).toBe(true);
    }
  }
  for (const [mid, s] of stats) {
    expect(s.effective, `mutant ${mid} is effective somewhere`).toBeGreaterThan(0);
    if (!opts.allowNoRed?.includes(mid)) expect(s.red, `mutant ${mid} shows red somewhere`).toBeGreaterThan(0);
  }
  return { f, valid, stats };
}

describe("Texture_PngKinds (texture.pngKind)", () => {
  it("correct reading green; every mutant bites, mostly red", () => {
    const { valid } = proveModule("texture.pngKind", { allowNoRed: ["grey-as-red-only", "no-bit-depth-scaling", "palette-index-as-grey"] });
    expect(valid.length).toBe(24);
  });
  it("the PNGs are the colour type and bit depth the kind names", () => {
    for (const [kind, ct, bd] of [["grey1", 0, 1], ["grey4", 0, 4], ["greyAlpha16", 4, 16], ["paletteTrns4", 3, 4], ["rgba16", 6, 16], ["rgbTrns8", 2, 8]] as const) {
      const { json } = assetOf("texture.pngKind", { kind });
      const png = fromDataUri(json.images.find((i: any) => i.name.startsWith("png_"))!.uri); // eslint-disable-line @typescript-eslint/no-explicit-any
      expect([png[24], png[25]], kind).toEqual([bd, ct]);
    }
  });
});

describe("Texture_EmbeddedColour (texture.embeddedColour)", () => {
  it("correct reading green; every honouring viewer is not green (red for the swaps and the orientations)", () => {
    const { valid } = proveModule("texture.embeddedColour", { allowNoRed: ["honours-gama"] });
    expect(valid.length).toBe(10);
  });
});

describe("Material_SlotChannels (material.slotChannels)", () => {
  it("correct reading green; every wrong slot reading is not green (red: the probes are binary)", () => {
    const { valid } = proveModule("material.slotChannels");
    expect(valid.length).toBe(8);
  });
});

import { decodePng } from "../src";
import { colours as slotColours, slotAtlas, slotInfoOf } from "../src/features/khr/textureTransformSlots";
import { designOf as ttDesign, viewerMap as ttMap, type TT, type ViewerId as TTViewer } from "../src/features/khr/textureTransform";
import { atQuad, materialNamed, meshNamed, readFloats, TILE_SAMPLES, type V2 } from "../src/features/khr/uvCommon";
import { slotClass, type Slot as SlotName } from "../src/features/slotCommon";
import { sampleNearest } from "../src/oracle/uvselect";

describe("KHR_texture_transform on every slot (ext.textureTransformSlots)", () => {
  /** An independent reader: a viewer implementing KHR_texture_transform per the spec reads the generated JSON and classifies the slot texel at every sample point. */
  const read = (json: Record<string, any>, slot: SlotName): Colour[] => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const mesh = meshNamed(json, "marker.tt")!;
    const info = slotInfoOf(materialNamed(json, "probe")!, slot)!;
    const ext = json.extensionsUsed?.includes("KHR_texture_transform") ? info.extensions?.KHR_texture_transform : undefined;
    const set = ext?.texCoord ?? info.texCoord ?? 0;
    const f = readFloats(json, mesh.primitives[0].attributes[`TEXCOORD_${set}`]);
    const corners: V2[] = [0, 1, 2, 3].map((i) => [f[2 * i], f[2 * i + 1]]);
    const tt: TT = { offset: ext?.offset ?? [0, 0], rotation: ext?.rotation ?? 0, scale: ext?.scale ?? [1, 1] };
    const img = decodePng(fromDataUri(json.images[json.textures[info.index].source].uri));
    return TILE_SAMPLES.map((p) => {
      const [u, v] = atQuad(corners, p.s, p.t);
      const c = Math.cos(tt.rotation), s = Math.sin(tt.rotation);
      const x = tt.scale[0] * u, y = tt.scale[1] * v;
      const uv = ext ? [c * x + s * y + tt.offset[0], -s * x + c * y + tt.offset[1]] : [u, v];
      return slotClass(slot, sampleNearest(img, uv[0], uv[1], "REPEAT", "REPEAT") as never);
    });
  };
  const f = getFeature("ext.textureTransformSlots")!;
  it("the generated asset read per spec is green at every sample point; the core fallback is red", () => {
    const { valid } = validPermutations(f);
    expect(valid.length).toBe(48);
    for (const p of valid) {
      const { json } = assetOf(f.id, p);
      expect(read(json, p.slot as SlotName), JSON.stringify(p)).toEqual(["green", "green", "green", "green", "green"]);
      expect(slotColours(ttDesign({ transform: p.transform, texCoord: p.texCoord }), p.slot as SlotName, "ignores-extension").filter((c) => c === "red").length).toBeGreaterThanOrEqual(2);
      expect(slotAtlas(p.slot as SlotName, 0).width).toBe(2);
    }
  });
  it("every mutant: the simulator equals the rewritten asset read per spec; effective ones are red somewhere", () => {
    const { valid } = validPermutations(f);
    for (const m of f.mutants!) {
      let bites = 0, red = 0;
      for (const p of valid) {
        const viewer = m.mutate(p);
        const { json, markers } = assetOf(f.id, p);
        const sim = f.simulate!(markers, viewer).flat();
        const clone = JSON.parse(JSON.stringify(json));
        m.rewrite!(clone, p);
        const got = read(clone, p.slot as SlotName);
        if (viewer === p || Object.keys(viewer).every((k) => viewer[k] === p[k])) continue; // not counted: fewer than 3 sample points move
        expect(got, `${m.id} ${JSON.stringify(p)}`).toEqual(sim);
        expect(got.some((c) => c !== "green")).toBe(true);
        bites++;
        if (got.includes("red")) red++;
      }
      expect(bites, m.id).toBeGreaterThan(0);
      expect(red, `${m.id} never red`).toBeGreaterThan(0);
    }
  });
  void ttMap;
});
export type { TTViewer };

describe("Material_SlotDefaults (material.slotDefaults)", () => {
  it("correct reading green; the emissive default turns red, the sRGB-decoded COLOR_0 is not green", () => {
    const { valid } = proveModule("material.slotDefaults", { allowNoRed: ["vertex-colour-srgb-decoded"] });
    expect(valid.length).toBe(2);
  });
  it("the emissive default cell has an emissiveTexture and NO emissiveFactor", () => {
    const { json } = assetOf("material.slotDefaults", { case: "emissiveDefault" });
    const m = json.materials.find((x: any) => x.name === "plate"); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(m.emissiveTexture).toBeDefined();
    expect(m.emissiveFactor).toBeUndefined();
  });
});

describe("KHR_texture_transform pair (ext.textureTransformPair)", () => {
  it("two different transforms on one material: correct green, every shared / ignored matrix red", () => {
    proveModule("ext.textureTransformPair");
    const { json } = assetOf("ext.textureTransformPair", { case: "baseAndEmissive" });
    const m = json.materials.find((x: any) => x.name === "pair"); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(m.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform).not.toEqual(m.emissiveTexture.extensions.KHR_texture_transform);
  });
});
