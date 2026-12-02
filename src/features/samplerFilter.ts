/**
 * Texture_SamplerFilter (sampler.filter): sampler magFilter x minFilter (incl. mipmap modes and "unset").
 *
 * Colour classes cannot encode blur, so this is a modest comparePair + golden module, and says so:
 *   MAG pair  (when magFilter is NEAREST or LINEAR)
 *     test swatch:      2x2 texture [GREEN | WHITE] magnified over the swatch with the sampler under test, CLAMP.
 *     reference swatch: a 32x2 texture sampled NEAREST: for LINEAR it holds the exact linear-space gradient
 *                       between the two texel centres (what bilinear magnification must produce), for NEAREST the
 *                       hard step. At u = 0.4 (between the texel centres 0.25 and 0.75) NEAREST gives pure green,
 *                       LINEAR a 70/30 green/white mix; the swatches match only for the right filter.
 *   MIN pair  (when minFilter is a MIPMAP mode, so the viewer must generate mipmaps)
 *     test swatch:      64x64 one-texel green/white checker, REPEAT, UV 0..32 so the texture is heavily minified.
 *                       A mipmapped filter returns the 50/50 (linear-space) average of green and white.
 *                       reference swatch: that average as a plain baseColorFactor.
 *                       A viewer that skips mipmap generation aliases (pure green/white or noise) and differs.
 * NOT self-verified (golden screenshots only, marker absent): magFilter unset, minFilter NEAREST / LINEAR (without
 * mipmaps: aliased, viewer-dependent) and unset. The texture sizes are powers of two, as required for mipmaps in WebGL1.
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { linearToSrgb8, srgbToLinear } from "../oracle/material";
import type { Colour, MarkerMeta, SamplePoint } from "../oracle/types";
import type { SamplerSpec } from "../cell/scene";
import { RGBAImage } from "../raster/image";
import { GREEN } from "../raster/markers";
import { NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

export const MAG_FILTERS = ["NEAREST", "LINEAR", "unset"] as const;
export const MIN_FILTERS = ["NEAREST", "LINEAR", "NEAREST_MIPMAP_NEAREST", "LINEAR_MIPMAP_NEAREST", "NEAREST_MIPMAP_LINEAR", "LINEAR_MIPMAP_LINEAR", "unset"] as const;
const GL: Record<string, number> = {
  NEAREST: 9728, LINEAR: 9729, NEAREST_MIPMAP_NEAREST: 9984, LINEAR_MIPMAP_NEAREST: 9985, NEAREST_MIPMAP_LINEAR: 9986, LINEAR_MIPMAP_LINEAR: 9987
};
export const isMip = (f: string): boolean => f.includes("MIPMAP");
const U_PROBE = 0.4;
const DIFF_TOL = 24;

type RGB = [number, number, number];
const decode = (c: number[]): RGB => [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
const encode = (c: RGB): RGB => [linearToSrgb8(c[0]), linearToSrgb8(c[1]), linearToSrgb8(c[2])];
const lerp = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const G8: RGB = [GREEN[0], GREEN[1], GREEN[2]];
// The second art colour is WHITE, not red: red means FAIL in this suite, and the goldens of a correct render must contain none.
const W8: RGB = [255, 255, 255];
const AVG_LINEAR: RGB = lerp(decode(G8), decode(W8), 0.5);

export function magTexture(): RGBAImage {
  const img = new RGBAImage(2, 2, [0, 0, 0, 255]);
  for (let y = 0; y < 2; y++) {
    img.set(0, y, [...G8, 255]);
    img.set(1, y, [...W8, 255]);
  }
  return img;
}
/** 32x2 reference: exact linear-space bilinear gradient (LINEAR) or hard step (NEAREST). */
export function magReference(mag: string): RGBAImage {
  const img = new RGBAImage(32, 2, [0, 0, 0, 255]);
  for (let x = 0; x < 32; x++) {
    const u = (x + 0.5) / 32;
    const t = mag === "LINEAR" ? Math.min(1, Math.max(0, (u - 0.25) / 0.5)) : u < 0.5 ? 0 : 1;
    const c = encode(lerp(decode(G8), decode(W8), t));
    for (let y = 0; y < 2; y++) img.set(x, y, [...c, 255]);
  }
  return img;
}
export function minTexture(): RGBAImage {
  const img = new RGBAImage(64, 64, [0, 0, 0, 255]);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) img.set(x, y, [...((x + y) % 2 === 0 ? G8 : W8), 255]);
  return img;
}

interface FilterSim {
  kind: "mag" | "min";
  mag?: string; // truth
  min?: string;
}
const diff = (a: number[], b: number[]) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** Colours of (test, reference) under the viewer's filter semantics. */
export function filterColours(sim: FilterSim, viewer: Params): { test: RGB; ref: RGB } {
  if (sim.kind === "mag") {
    const mag = String(viewer.magFilter);
    const test: RGB = mag === "NEAREST" ? G8 : encode(lerp(decode(G8), decode(W8), Math.min(1, Math.max(0, (U_PROBE - 0.25) / 0.5))));
    const refImg = magReference(sim.mag!);
    const ref = refImg.get(Math.min(31, Math.floor(U_PROBE * 32)), 0);
    return { test, ref: [ref[0], ref[1], ref[2]] };
  }
  const test: RGB = isMip(String(viewer.minFilter)) ? encode(AVG_LINEAR) : G8; // no mipmaps: aliased, pure texel
  return { test, ref: encode(AVG_LINEAR) };
}

const samplerOf = (mag: string, min: string, wrap: boolean): SamplerSpec | null => {
  const s: SamplerSpec = {};
  if (mag !== "unset") s.magFilter = GL[mag];
  if (min !== "unset") s.minFilter = GL[min];
  if (wrap) {
    s.wrapS = 33071;
    s.wrapT = 33071;
  }
  return Object.keys(s).length ? s : null;
};

const mutants: Mutant[] = [
  {
    id: "mag-nearest-as-linear", covers: ["sampler.magFilter", "sampler.magFilter=9728"],
    description: "magFilter NEAREST is rendered with bilinear filtering",
    mutate: (p) => ({ ...p, magFilter: p.magFilter === "NEAREST" ? "LINEAR" : p.magFilter })
  },
  {
    id: "mag-linear-as-nearest", covers: ["sampler.magFilter", "sampler.magFilter=9729"],
    description: "magFilter LINEAR is rendered NEAREST (blocky)",
    mutate: (p) => ({ ...p, magFilter: p.magFilter === "LINEAR" ? "NEAREST" : p.magFilter })
  },
  {
    id: "no-mipmaps-generated", covers: ["sampler.minFilter", "sampler.minFilter=9984", "sampler.minFilter=9985", "sampler.minFilter=9986", "sampler.minFilter=9987", "behaviour.mipmap-generation"],
    description: "the viewer never generates mipmaps: mipmap min filters fall back to NEAREST/LINEAR",
    mutate: (p) => ({ ...p, minFilter: isMip(String(p.minFilter)) ? String(p.minFilter).startsWith("NEAREST") ? "NEAREST" : "LINEAR" : p.minFilter })
  },
  {
    id: "ignores-sampler-filters", covers: ["sampler.magFilter", "sampler.minFilter", "sampler.magFilter=9729", "sampler.minFilter=9729"],
    description: "sampler filters are ignored: LINEAR magnification and no mipmaps",
    mutate: (p) => ({ ...p, magFilter: "LINEAR", minFilter: "LINEAR" })
  }
];

export const samplerFilter: FeatureModule = registerFeature({
  id: "sampler.filter",
  group: "Texture_SamplerFilter",
  summary: "Sampler magFilter x minFilter (incl. mipmap modes): comparePair against analytic reference swatches where the result is deterministic, golden otherwise.",
  axes: [
    { name: "magFilter", values: [...MAG_FILTERS] },
    { name: "minFilter", values: [...MIN_FILTERS] }
  ],
  oracle: "comparePair",
  covers: [
    "sampler.magFilter",
    "sampler.minFilter",
    "sampler.magFilter=9728",
    "sampler.magFilter=9729",
    "sampler.minFilter=9728",
    "sampler.minFilter=9729",
    "sampler.minFilter=9984",
    "sampler.minFilter=9985",
    "sampler.minFilter=9986",
    "sampler.minFilter=9987",
    "behaviour.mipmap-generation"
  ],
  coverWhere: {
    "sampler.magFilter=9728": { magFilter: ["NEAREST"] },
    "sampler.magFilter=9729": { magFilter: ["LINEAR"] },
    "sampler.minFilter=9728": { minFilter: ["NEAREST"] },
    "sampler.minFilter=9729": { minFilter: ["LINEAR"] },
    "sampler.minFilter=9984": { minFilter: ["NEAREST_MIPMAP_NEAREST"] },
    "sampler.minFilter=9985": { minFilter: ["LINEAR_MIPMAP_NEAREST"] },
    "sampler.minFilter=9986": { minFilter: ["NEAREST_MIPMAP_LINEAR"] },
    "sampler.minFilter=9987": { minFilter: ["LINEAR_MIPMAP_LINEAR"] },
    "behaviour.mipmap-generation": { minFilter: ["NEAREST_MIPMAP_NEAREST", "LINEAR_MIPMAP_NEAREST", "NEAREST_MIPMAP_LINEAR", "LINEAR_MIPMAP_LINEAR"] }
  },
  golden: true,
  mutants,
  build(p, cell) {
    const mag = String(p.magFilter);
    const min = String(p.minFilter);
    const w = 0.43;
    const h = 0.3;
    const rows: [number, "mag" | "min"][] = [[0.27, "mag"], [-0.1, "min"]];
    for (const [y, kind] of rows) {
      const isMag = kind === "mag";
      const testImg = isMag ? magTexture() : minTexture();
      const uv = isMag ? { u: [0, 1] as [number, number], v: [0, 1] as [number, number] } : { u: [0, 32] as [number, number], v: [0, 32] as [number, number] };
      addMaterialQuad(cell, {
        name: `${kind}.test`, center: [-0.235, y], size: [w, h], layer: 1, uv0: uv,
        material: { name: `${kind}.test`, baseTex: { img: { name: `${kind}_test`, image: testImg }, sampler: samplerOf(mag, min, isMag) } }
      });
      if (isMag) {
        addMaterialQuad(cell, {
          name: "mag.ref", center: [0.235, y], size: [w, h], layer: 1, uv0: { u: [0, 1], v: [0, 1] },
          material: { name: "mag.ref", baseTex: { img: { name: `mag_ref_${mag === "LINEAR" ? "linear" : "step"}`, image: magReference(mag) }, sampler: NEAREST_CLAMP } }
        });
      } else {
        addMaterialQuad(cell, {
          name: "min.ref", center: [0.235, y], size: [w, h], layer: 1,
          material: { name: "min.ref", baseColorFactor: [AVG_LINEAR[0], AVG_LINEAR[1], AVG_LINEAR[2], 1].map((x) => Math.round(x * 1e6) / 1e6) as [number, number, number, number] }
        });
      }
      const verifiable = isMag ? mag !== "unset" : isMip(min);
      if (!verifiable) continue;
      const box = cell.boxOf([0, y], [0.9, h], 1);
      const toS = (x: number): number => (x - -0.45) / 0.9;
      const pts: SamplePoint[] = isMag
        ? [{ s: toS(-0.235 - w / 2 + w * U_PROBE), t: 0.5 }, { s: toS(0.235 - w / 2 + w * U_PROBE), t: 0.5 }]
        : [{ s: toS(-0.235), t: 0.5 }, { s: toS(0.235), t: 0.5 }];
      cell.addMarker({ id: kind, oracle: "comparePair", box, expected: "green", samplePoints: pts, sim: { kind, mag, min } satisfies FilterSim });
    }
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    return markers.map((m) => {
      const { test, ref } = filterColours(m.sim as FilterSim, viewer);
      return [diff(test, ref) <= DIFF_TOL ? "green" : "red"];
    });
  }
});
