/**
 * Texture_PngKinds (texture.pngKind): every PNG colour type and bit depth must decode as the spec says (Specification.adoc):
 *   l.2468  greyscale and greyscale + alpha: R = G = B = the grey sample          (behaviour.png-greyscale-expansion, png-grey-alpha)
 *   l.2464  no alpha channel but a `tRNS` chunk: alpha comes from the chunk       (behaviour.png-trns-alpha)
 *   l.2470  all bit depths of the PNG specification are supported (1, 2, 4, 8, 16) (behaviour.png-bit-depths)
 * Issue KhronosGroup/glTF-Sample-Assets#67 (a viewer that mishandles greyscale / palette PNGs).
 *
 * Every cell is two plates of one 2 x 1 image (texel 0 = LEFT plate "L", texel 1 = RIGHT plate "R"), NEAREST, clamp:
 *   role none     colour image without alpha (rgb16, palette 1/2/4/8 bit): L is baseColorFactor orange (1, 0.3, 0.05) x a CYAN texel = GREEN; a viewer that
 *                 does not load / decode the image shows the orange factor alone = RED. R is a white filler (no plate).
 *   role black    plain greyscale (1/2/4/8/16 bit): L is factor (0.1, 1, 0.1) x grey texel (255, or 170 for depths >= 2) = GREEN, so grey must give R = G = B (a decoder
 *                 that fills only the red channel shows dark red-brown). R is a plate with factor (1, 0.1, 0.1) over a BLACK texel: black in a correct viewer, RED when the
 *                 image is not decoded (the texture is then white). A `forbidRed` marker watches it.
 *   role discard  images with alpha (grey + alpha, tRNS on palette / grey / RGB, RGBA 8 / 16 bit): both plates are alphaMode MASK over a GREEN backdrop. L is opaque and
 *                 green (grey: factor (0.1, 1, 0.1) x grey; colour: texel (0, 255, 100)), so L shows green. R's texel has alpha 0 (a `tRNS` entry, a colour key or the alpha
 *                 channel) and is RED (grey: factor (1, 0.1, 0.1) x white), so a correct viewer discards R and shows the green backdrop; a viewer that ignores the alpha shows RED.
 * Mutants are what a wrong decoder shows: ignored alpha / tRNS, greyscale in the red channel only, bit depths below 8 taken as raw 8-bit values (no scaling), 16-bit PNGs not supported,
 * palette indices read as grey, image not loaded. Each is a JSON rewrite that re-encodes the image the way the broken viewer sees it (RGBA8) or drops the texture;
 * the CPU simulator below (the same per-texel function) shows each effective mutant not green, and red wherever the design allows it (colour kinds and the R plates).
 * The PNGs are written by `encodePngKind` and checked against an independent decoder (pngjs) in tests/pngKinds.test.ts.
 */
import { addMaterialQuad, type MatSpec } from "../cell/materialQuad";
import { linearToSrgb8, srgbToLinear } from "../oracle/material";
import type { Colour, MarkerMeta, SamplePoint } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { classifyColour } from "../raster/markers";
import { dataUri } from "../builder/bytes";
import { encodePng, encodePngKind, type PngColorType } from "../raster/png";
import { NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

type V3 = [number, number, number];
type Role = "none" | "black" | "discard";
interface Kind {
  ct: PngColorType;
  bd: 1 | 2 | 4 | 8 | 16;
  l: RGBA;
  r: RGBA;
  /** colour key of a tRNS chunk on colour types 0 / 2 */
  key?: V3;
  role: Role;
  fL: V3;
  fR: V3;
  /** the cell has an alpha channel or a tRNS chunk: both plates are MASK */
  alpha: boolean;
  grey: boolean;
  palette: boolean;
}

const ORANGE: V3 = [1, 0.3, 0.05];
const GREENISH: V3 = [0.1, 1, 0.1];
const REDDISH: V3 = [1, 0.1, 0.1];
const WHITE3: V3 = [1, 1, 1];
const CYAN: RGBA = [0, 255, 255, 255];
const WHITE: RGBA = [255, 255, 255, 255];
const GREEN_T: RGBA = [0, 255, 100, 255];
const RED_T0: RGBA = [255, 0, 0, 0];
const BACKDROP: V3 = [0, 0.35, 0.06]; // an opaque matte plate of this albedo reads (0, 160, 70)
const grey = (v: number, a = 255): RGBA => [v, v, v, a];

const kind = (ct: PngColorType, bd: Kind["bd"], role: Role, o: Partial<Kind>): Kind => {
  const isGrey = ct === 0 || ct === 4;
  return {
    ct, bd, role, grey: isGrey, palette: ct === 3, alpha: role === "discard",
    l: o.l ?? (isGrey ? grey(bd === 1 ? 255 : 170) : role === "discard" ? GREEN_T : CYAN),
    r: o.r ?? (isGrey ? (role === "discard" ? grey(255, 0) : grey(0)) : role === "discard" ? RED_T0 : WHITE),
    fL: o.fL ?? (isGrey ? GREENISH : role === "discard" ? WHITE3 : ORANGE),
    fR: o.fR ?? (isGrey ? REDDISH : WHITE3),
    ...(o.key ? { key: o.key } : {})
  };
};
const greyKey = (bd: Kind["bd"]): Partial<Kind> => (bd === 1 ? { r: grey(0, 0), key: [0, 0, 0] } : { key: [255, 255, 255] });

export const KINDS: Record<string, Kind> = {
  rgb16: kind(2, 16, "none", {}),
  palette1: kind(3, 1, "none", {}),
  palette2: kind(3, 2, "none", {}),
  palette4: kind(3, 4, "none", {}),
  palette8: kind(3, 8, "none", {}),
  grey1: kind(0, 1, "black", {}),
  grey2: kind(0, 2, "black", {}),
  grey4: kind(0, 4, "black", {}),
  grey8: kind(0, 8, "black", {}),
  grey16: kind(0, 16, "black", {}),
  greyAlpha8: kind(4, 8, "discard", {}),
  greyAlpha16: kind(4, 16, "discard", {}),
  greyTrns1: kind(0, 1, "discard", greyKey(1)),
  greyTrns2: kind(0, 2, "discard", greyKey(2)),
  greyTrns4: kind(0, 4, "discard", greyKey(4)),
  greyTrns8: kind(0, 8, "discard", greyKey(8)),
  greyTrns16: kind(0, 16, "discard", greyKey(16)),
  paletteTrns1: kind(3, 1, "discard", {}),
  paletteTrns4: kind(3, 4, "discard", {}),
  paletteTrns8: kind(3, 8, "discard", {}),
  rgbTrns8: kind(2, 8, "discard", { key: [255, 0, 0] }),
  rgbTrns16: kind(2, 16, "discard", { key: [255, 0, 0] }),
  rgba8: kind(6, 8, "discard", {}),
  rgba16: kind(6, 16, "discard", {})
};
const NAMES = Object.keys(KINDS);

/** The logical 2 x 1 image of a kind. */
const logical = (k: Kind): RGBAImage => {
  const img = new RGBAImage(2, 1, k.l);
  img.set(1, 0, k.r);
  return img;
};
export const pngOf = (name: string): Uint8Array => {
  const k = KINDS[name];
  return encodePngKind(logical(k), { colorType: k.ct, bitDepth: k.bd, ...(k.key ? { colorKey: k.key } : {}) });
};

/* ---------- what a (broken) viewer sees ---------- */
type ViewerId = "correct" | "alpha-ignored" | "grey-as-red-only" | "no-bit-depth-scaling" | "depth-unsupported" | "palette-index-as-grey" | "image-not-loaded";
/** The texel (index 0 = L, 1 = R) a viewer reads from the decoded image; null = the image is not loaded (the texture is absent, which reads 1.0). */
export function viewerTexel(k: Kind, i: 0 | 1, v: ViewerId): RGBA | null {
  const t = i === 0 ? k.l : k.r;
  switch (v) {
    case "correct": return t;
    case "image-not-loaded": return null;
    case "depth-unsupported": return k.bd === 16 ? null : t;
    case "alpha-ignored": return [t[0], t[1], t[2], 255];
    case "grey-as-red-only": return k.grey ? [t[0], 0, 0, t[3]] : t;
    case "no-bit-depth-scaling": {
      if (!k.grey || k.bd >= 8) return t;
      const s = Math.round((t[0] * ((1 << k.bd) - 1)) / 255);
      return [s, s, s, t[3]];
    }
    case "palette-index-as-grey": return k.palette ? [i, i, i, 255] : t;
  }
}
const display = (c: V3): V3 => [linearToSrgb8(c[0]), linearToSrgb8(c[1]), linearToSrgb8(c[2])];
const backdropRgb = display(BACKDROP);
/** Display colour of plate L or R (the backdrop shows through a discarded MASK fragment). */
function plate(k: Kind, i: 0 | 1, v: ViewerId): V3 {
  const tex = viewerTexel(k, i, v) ?? WHITE;
  const f = i === 0 ? k.fL : k.fR;
  if (k.alpha && tex[3] / 255 < 0.5) return backdropRgb;
  return display([f[0] * srgbToLinear(tex[0]), f[1] * srgbToLinear(tex[1]), f[2] * srgbToLinear(tex[2])]);
}
const POINTS: SamplePoint[] = [{ s: 0.2, t: 0.2 }, { s: 0.8, t: 0.2 }, { s: 0.5, t: 0.5 }, { s: 0.2, t: 0.8 }, { s: 0.8, t: 0.8 }];
/** One entry per marker (L, then R when the kind has one): the class at every sample point. A `forbidRed` marker reports "green" when it shows no red. */
function colours(k: Kind, v: ViewerId): { id: string; c: Colour }[] {
  const out = [{ id: "L", c: classifyColour(plate(k, 0, v)) as Colour }];
  if (k.role === "discard") out.push({ id: "R", c: classifyColour(plate(k, 1, v)) as Colour });
  if (k.role === "black") out.push({ id: "R", c: classifyColour(plate(k, 1, v)) === "red" ? "red" : "green" });
  return out;
}
const effective = (id: ViewerId) => (p: Params): boolean => colours(KINDS[String(p.kind)], id).some((x) => x.c !== "green");

/* ---------- mutant rewrites ---------- */
function rewriteImage(id: ViewerId) {
  return (json: GltfJson, p: Params): void => {
    const k = KINDS[String(p.kind)];
    const mats = (json.materials ?? []).filter((m: GltfJson) => m.name === "L" || m.name === "R");
    const first = mats[0].pbrMetallicRoughness.baseColorTexture;
    if (viewerTexel(k, 0, id) === null) {
      for (const m of mats) delete m.pbrMetallicRoughness.baseColorTexture;
      return;
    }
    const img = new RGBAImage(2, 1);
    ([0, 1] as const).forEach((i) => img.set(i, 0, viewerTexel(k, i, id)!));
    const source = json.textures[first.index].source as number;
    json.images[source].uri = dataUri(encodePng(img), "image/png");
    delete json.images[source].bufferView;
  };
}
const spec: { id: Exclude<ViewerId, "correct">; description: string; covers: string[]; applies?: (k: Kind) => boolean }[] = [
  { id: "alpha-ignored", description: "alpha is ignored: the tRNS chunk / alpha channel does not make the texel transparent (opaque RGB shows)", covers: ["behaviour.png-trns-alpha", "behaviour.png-grey-alpha", "behaviour.png-all-colour-types"] },
  { id: "grey-as-red-only", description: "a greyscale sample is expanded into the red channel only (G = B = 0) instead of R = G = B", covers: ["behaviour.png-greyscale-expansion"] },
  { id: "no-bit-depth-scaling", description: "samples of 1, 2 and 4 bits are taken as raw 8-bit values (no scaling to 0..255)", covers: ["behaviour.png-bit-depths"] },
  { id: "depth-unsupported", description: "16-bit PNGs are not supported: the image does not load", covers: ["behaviour.png-bit-depths"] },
  { id: "palette-index-as-grey", description: "a palette PNG is read as greyscale: the palette index is the colour", covers: ["behaviour.png-all-colour-types"] },
  { id: "image-not-loaded", description: "the image does not decode: the texture reads 1.0", covers: ["behaviour.png-all-colour-types", "image.mimeType=image/png"] }
];
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => (effective(s.id)(p) ? { ...p, viewer: s.id } : p),
  appliesTo: effective(s.id),
  rewrite: rewriteImage(s.id)
}));

const where = (pred: (k: Kind) => boolean): { kind: string[] } => ({ kind: NAMES.filter((n) => pred(KINDS[n])) });

export const texturePngKinds: FeatureModule = registerFeature({
  id: "texture.pngKind",
  group: "Texture_PngKinds",
  summary: "PNG colour types and bit depths: greyscale (1-16 bit) gives R = G = B, greyscale + alpha, tRNS on palette / grey / RGB and RGBA 16 bit decode with their alpha; wrong decodes turn the plates red or not green.",
  axes: [{ name: "kind", values: NAMES }],
  oracle: "reveal",
  covers: ["behaviour.png-greyscale-expansion", "behaviour.png-grey-alpha", "behaviour.png-trns-alpha", "behaviour.png-bit-depths", "behaviour.png-all-colour-types", "image.mimeType=image/png", "material.alphaMode=MASK"],
  coverWhere: {
    "behaviour.png-greyscale-expansion": where((k) => k.grey || k.ct === 0),
    "behaviour.png-grey-alpha": where((k) => k.ct === 4),
    "behaviour.png-trns-alpha": where((k) => k.alpha && (k.ct === 3 || k.ct === 0 || k.ct === 2)),
    "behaviour.png-bit-depths": where((k) => k.bd !== 8),
    "behaviour.png-all-colour-types": "implicit",
    "image.mimeType=image/png": "implicit",
    "material.alphaMode=MASK": where((k) => k.alpha)
  },
  coverNotes: {
    "behaviour.png-greyscale-expansion": "plain greyscale cells fail not green (dark) when grey fills only red; their R plate turns red when the image is not decoded",
    "behaviour.png-bit-depths": "the sample points see the maximum and the 170 level: a scaling bug that lands in the same green class (e.g. 2-bit 2 -> 128) is not isolated"
  },
  mutants,
  build(p, cell) {
    const name = String(p.kind);
    const k = KINDS[name];
    const png = pngOf(name);
    const L = { name: "L", center: [-0.21, 0] as [number, number], u: [0.1, 0.4] as [number, number] };
    const R = { name: "R", center: [0.21, 0] as [number, number], u: [0.6, 0.9] as [number, number] };
    if (k.role === "discard") {
      const backdrop: MatSpec = { name: "backdrop", baseColorFactor: [...BACKDROP, 1], metallicFactor: 0, roughnessFactor: 1 };
      addMaterialQuad(cell, { name: "backdrop", center: [0, 0], size: [0.84, 0.84], layer: 1, material: backdrop });
    }
    const plates: [typeof L, V3][] = k.role === "none" ? [[L, k.fL]] : [[L, k.fL], [R, k.fR]];
    for (const [pl, f] of plates) {
      const material: MatSpec = {
        name: pl.name, baseColorFactor: [...f, 1], metallicFactor: 0, roughnessFactor: 1,
        baseTex: { img: { name: `png_${name}`, image: logical(k), bytes: png }, sampler: NEAREST_CLAMP },
        ...(k.alpha ? { alphaMode: "MASK" as const } : {})
      };
      addMaterialQuad(cell, { name: pl.name, center: pl.center, size: [0.42, 0.84], layer: 2, material, uv0: { u: pl.u, v: [0, 1] } });
    }
    const box = (c: [number, number]) => cell.boxOf(c, [0.42, 0.84], 2);
    cell.addMarker({ id: "L", oracle: "reveal", box: box(L.center), expected: "green", samplePoints: POINTS });
    if (k.role === "discard") cell.addMarker({ id: "R", oracle: "reveal", box: box(R.center), expected: "green", samplePoints: POINTS });
    if (k.role === "black") cell.addMarker({ id: "R", oracle: "reveal", box: box(R.center), expected: "green", samplePoints: POINTS, forbidRed: true });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const cs = colours(KINDS[String(viewer.kind)], (viewer.viewer as ViewerId | undefined) ?? "correct");
    return markers.map((m) => POINTS.map(() => cs.find((x) => x.id === m.id)!.c));
  }
});
