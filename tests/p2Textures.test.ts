import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Colour, type Params } from "../src";

const dec = new TextDecoder();
const planOf = (id: string, p: Params) => planTests({ features: [id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
export const assetOf = (id: string, p: Params) => {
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

describe("Material_AlphaEdge (material.alphaEdge)", () => {
  it("correct reading green; every mutant bites and shows red", () => {
    const { valid } = proveModule("material.alphaEdge");
    expect(valid.length).toBe(5);
  });
});

describe("Lit_NormalScale (lit.normalScale)", () => {
  it("correct reading green; every mutant bites and shows red", () => {
    const { valid } = proveModule("lit.normalScale");
    expect(valid.length).toBe(5);
  });
});

describe("Material_MetalRough (material.metalRough)", () => {
  it("correct reading green; every mutant bites and shows red", () => {
    const { valid } = proveModule("material.metalRough");
    expect(valid.length).toBe(3);
  });
});

describe("Material_DefaultDark (material.defaultDark)", () => {
  it("correct reading green; the matte default is caught (mustDiffer: red cannot be made)", () => {
    const { valid } = proveModule("material.defaultDark");
    expect(valid.length).toBe(1);
  });
});

describe("Material_Shared (material.shared)", () => {
  it("correct reading green; both variant-reuse mutants show red", () => {
    const { valid } = proveModule("material.shared");
    expect(valid.length).toBe(4);
  });
});

describe("Texture_MinFilter (sampler.minFilter)", () => {
  it("correct reading green; the un-mipmapped / averaged readings show red", () => {
    const { valid } = proveModule("sampler.minFilter");
    expect(valid.length).toBe(6);
  });
});

describe("Texture_SharedImage (texture.sharedImage)", () => {
  it("correct reading green; a shared sampler shows a red tile", () => {
    const { valid } = proveModule("texture.sharedImage");
    expect(valid.length).toBe(3);
  });
});
describe("Texture_SharedTexture (texture.sharedTexture)", () => {
  it("correct reading green; the wrong decodes are not green (the linear tint cannot reach red)", () => {
    const { valid } = proveModule("texture.sharedTexture", { allowNoRed: ["emissive-decoded-as-linear"] });
    expect(valid.length).toBe(1);
  });
});

import { RGBAImage } from "../src";
import { encodeJpeg } from "../src/raster/jpeg";
describe("Texture_ImageOpaque (texture.imageOpaque)", () => {
  it("correct reading green; every mutant bites (grey as red only is dark, not red)", () => {
    const { valid } = proveModule("texture.imageOpaque", { allowNoRed: ["grey-as-red-only"] });
    expect(valid.length).toBe(5);
  });
  it("the JPEG encoder writes the one-component and progressive variants the cells name", () => {
    const img = new RGBAImage(16, 16, [10, 200, 30, 255]);
    const markers = (b: Uint8Array): number[] => { const out: number[] = []; for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) out.push(b[i + 1]); return out; };
    const nf = (b: Uint8Array): number => { for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return b[i + 9]; return -1; };
    expect([markers(encodeJpeg(img)), nf(encodeJpeg(img))]).toEqual([[0xc0], 3]);
    expect([markers(encodeJpeg(img, 92, { progressive: true })), nf(encodeJpeg(img, 92, { progressive: true }))]).toEqual([[0xc2], 3]);
    expect([markers(encodeJpeg(img, 92, { grey: true })), nf(encodeJpeg(img, 92, { grey: true }))]).toEqual([[0xc0], 1]);
    // the default encoder output is unchanged by the options
    expect(Array.from(encodeJpeg(img)).length).toBe(Array.from(encodeJpeg(img, 92, {})).length);
  });
});
describe("Texture_ImageMime (texture.imageMime)", () => {
  it("correct reading green; the viewer that cannot type the image shows red", () => {
    const { valid } = proveModule("texture.imageMime");
    expect(valid.length).toBe(3);
  });
});

describe("Texture_WrapExtra (sampler.wrapExtra)", () => {
  it("correct reading green; every wrong wrap mode lands on a red tile somewhere", () => {
    const { valid } = proveModule("sampler.wrapExtra");
    expect(valid.length).toBe(36);
  });
});
