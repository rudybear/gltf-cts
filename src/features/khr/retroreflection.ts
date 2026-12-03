/**
 * KHR_materials_retroreflection (ext.retroreflection). Spec: gltf/extensions/2.0/Khronos/KHR_materials_retroreflection/README.md
 *   l.12      status: Complete, Ratified
 *   l.20-21   exclusions: not with KHR_materials_pbrSpecularGlossiness / KHR_materials_unlit (never combined here)
 *   l.25-33   MRM model: V_retro = 2 N (V.N) - V substituted for V in the metal and dielectric BRDFs; weight w blends linearly (0 = regular, 1 = retro)
 *   l.73      retroreflectionFactor, range [0, 1], default 0.0
 *   l.74      retroreflectionTexture, R channel, per-texel multiplier
 *   l.76-88   w = retroreflectionFactor * retroreflectionTexture.r (texture present) / retroreflectionFactor (absent)
 *   l.96-108  metal_brdf_blended = mix(metal_brdf, metal_brdf_retro, w), the same for the dielectric; material = mix(dielectric_blended, metal_blended, metallic)
 *   l.114-118 V_retro = reflect(-V, N); H and the Fresnel terms use V_retro
 *   l.136-138 should not be listed in extensionsRequired ("should not", so no required variant is made here)
 *
 * Physics of the design: with the light along the view direction (a headlight, L = V) the retro half vector is H = normalize(L + V_retro) = N for EVERY
 * normal, so the specular peak D(N.H = 1) is hit at any tilt, whereas the regular BRDF sees N.H = V.N = cos(tilt) (a surface tilted away from the camera
 * shows almost no highlight). The test swatch is a smooth (roughness 0.2) surface whose shading normal is bent 30 / 55 degrees away from the camera under a
 * KHR_lights_punctual directional light that travels along -Z (the camera looks down -Z), staging `lighting: "asset"` (no harness light, no ambient):
 *   - a viewer that implements the extension shows a saturated highlight (bright, near white);
 *   - a viewer that ignores it (core metallic-roughness) shows a nearly black swatch.
 * Oracle: comparePair (weak by nature, see below). References are CORE-only swatches of the same material: `refBright` faces the camera (N = V = L, the peak
 * is hit by the regular BRDF too, saturated), `refDark` has the same bent normal as the test swatch without the extension (the regular BRDF at that tilt).
 * The test swatch must match refBright when w = 1 (also w = 0.5 would saturate, only 1 / 0 are used) and refDark when w = 0. Both references are exactly
 * what a core viewer renders, so a pair of equal mean colours is a self-verifying "extension present and applied with this weight".
 * WEAK: the viewer is compared with core renders, not with a red X: the harness reports a pair mismatch, there is no red marker; engines lacking the
 * extension (three.js, Babylon.js) fail the pair. Bright vs dark is a binary decision, so a viewer that applies the retro lobe with a wrong magnitude (e.g. half
 * weight in a non-saturating configuration) would still pass; magnitudes of the blend are not verified.
 *
 * afterSpecular (dielectric only): factor 1 together with KHR_materials_specular specularFactor 0 - the specular BRDF it replaces is what the retro lobe acts on (l.126), so the swatch stays dark (refDark); mutant specular-ignored shows the highlight.
 * Axes: weight (full: factor 1; default: extension object without factor = 0; zero: factor 0; texture: factor 1 and a 2x1 mask, R = 0 / 255 per half, G
 * inverted so that reading the wrong channel is detectable) x base (metal: white, metallic 1; dielectric: black, F0 = 0.04 specular only) x tilt (30 deg
 * toward +X; 55 deg toward (-0.6, 0.8)). 16 cells.
 * Mutants (JSON rewrites): ignores-extension (core fallback: extension removed), default-one (missing factor treated as 1), factor-ignored (factor read as
 * 1), texture-ignored (mask ignored: w = factor), texture-green (mask read from G instead of R). The CPU simulator `simulate` (state bright / dark per swatch half)
 * and tests/khrRetroreflection.test.ts (independent reader of the generated JSON) prove: correct = all pairs equal; every mutant breaks a pair where effective.
 */
import { dataUri } from "../../builder/bytes";
import type { CellBuilder } from "../../cell/cell";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { RGBAImage } from "../../raster/image";
import { encodePng } from "../../raster/png";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { NEAREST_CLAMP } from "./uvCommon";

export const EXT = "KHR_materials_retroreflection";
const LIGHTS = "KHR_lights_punctual";
const SPEC = "KHR_materials_specular";

const WEIGHTS = ["full", "default", "zero", "texture", "afterSpecular"] as const;
type Weight = (typeof WEIGHTS)[number];
const BASES = ["metal", "dielectric"] as const;
const TILTS: Record<string, { deg: number; dir: [number, number] }> = { "30": { deg: 30, dir: [1, 0] }, "55": { deg: 55, dir: [-0.6, 0.8] } };
const ROUGHNESS = 0.2;
const LIGHT_LUX = 3;

const HW = 0.215;
const SW_Y = 0.05;
const X = { ref: -0.235, test: 0.235 };
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

export type ViewerId = "correct" | "ignores-extension" | "default-one" | "factor-ignored" | "texture-ignored" | "texture-green" | "specular-ignored";

/** w (retroreflection weight) a viewer computes for one half of the swatch (0 = left, 1 = right; both equal unless the mask is used). */
export function weightOf(weight: Weight, half: 0 | 1, viewer: ViewerId): number {
  if (viewer === "ignores-extension") return 0;
  // afterSpecular: factor 1 on a dielectric whose specular BRDF KHR_materials_specular (specularFactor 0) has replaced: retro acts on THAT BRDF (l.126), so the swatch stays dark; a viewer that retro-reflects the unmodified BRDF shows the saturated highlight
  if (weight === "afterSpecular") return viewer === "specular-ignored" ? 1 : 0;
  let factor = weight === "default" ? 0 : weight === "zero" ? 0 : 1;
  if (weight === "default" && viewer === "default-one") factor = 1;
  if (viewer === "factor-ignored" && weight === "zero") factor = 1; // an explicit factor is what is ignored (an absent one is the default-one mutant)
  if (weight !== "texture" || viewer === "texture-ignored") return factor;
  const maskR = half === 1 ? 1 : 0;
  return factor * (viewer === "texture-green" ? 1 - maskR : maskR);
}
/** The swatch half is saturated-bright (the retro lobe dominates) or dark (regular lobe at the tilt). */
export const isBright = (w: number): boolean => w >= 0.5;

/** The 2x1 mask: left texel R = 0, G = 255; right texel R = 255, G = 0. `swap` copies G into R (what the texture-green viewer reads). */
function maskImage(swap = false): RGBAImage {
  const img = new RGBAImage(2, 1, [0, 0, 0, 255]);
  img.set(0, 0, swap ? [255, 255, 0, 255] : [0, 255, 0, 255]);
  img.set(1, 0, swap ? [0, 0, 0, 255] : [255, 0, 0, 255]);
  return img;
}

const normalOf = (tilt: string): [number, number, number] => {
  const t = TILTS[tilt];
  const s = Math.sin((t.deg * Math.PI) / 180);
  const l = Math.hypot(t.dir[0], t.dir[1]);
  return [r6((s * t.dir[0]) / l), r6((s * t.dir[1]) / l), r6(Math.cos((t.deg * Math.PI) / 180))];
};

function baseMaterial(name: string, base: string): Record<string, unknown> {
  const pbr = base === "metal" ? { baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: ROUGHNESS } : { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: ROUGHNESS };
  return { name, pbrMetallicRoughness: pbr };
}

function addSwatch(cell: CellBuilder, name: string, x: number, y: number, w: number, h: number, material: number, normal: [number, number, number], uvs: boolean): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const pos = [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0];
  const attributes: Record<string, number> = {
    POSITION: doc.addPositions(pos, [-w / 2, -h / 2, 0], [w / 2, h / 2, 0]),
    NORMAL: doc.addFloats([...normal, ...normal, ...normal, ...normal], "VEC3")
  };
  if (uvs) attributes.TEXCOORD_0 = doc.addTexCoords([0, 1, 1, 1, 1, 0, 0, 0]);
  const mesh = doc.push("meshes", { name, primitives: [{ attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4 }] });
  cell.addChild(scene.node({ name, mesh, translation: [x, y, 0.01] }));
}

/** One directional light along -Z (the view direction) per document (directional lights light the whole scene). */
function addHeadlight(cell: CellBuilder): void {
  const doc = cell.scene.doc;
  const root = (doc.json.extensions ??= {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (root[LIGHTS]) return;
  root[LIGHTS] = { lights: [{ type: "directional", color: [1, 1, 1], intensity: LIGHT_LUX }] };
  cell.addRoot(doc.push("nodes", { name: "headlight", extensions: { [LIGHTS]: { light: 0 } } }));
  (doc.json.extensionsUsed ??= []) as string[];
  if (!doc.json.extensionsUsed.includes(LIGHTS)) doc.json.extensionsUsed.push(LIGHTS);
}

export function build(p: Params, cell: CellBuilder): void {
  const weight = p.weight as Weight;
  const base = String(p.base);
  const n = normalOf(String(p.tilt));
  const scene = cell.scene;
  const ext: Record<string, unknown> = {};
  if (weight === "full" || weight === "texture" || weight === "afterSpecular") ext.retroreflectionFactor = 1;
  if (weight === "zero") ext.retroreflectionFactor = 0;
  if (weight === "texture") {
    const img = scene.image("retro_mask", maskImage());
    ext.retroreflectionTexture = { index: scene.texture(img, scene.sampler(NEAREST_CLAMP)) };
  }
  const testMat = scene.doc.push("materials", { ...baseMaterial("retro", base), extensions: { [EXT]: ext, ...(weight === "afterSpecular" ? { [SPEC]: { specularFactor: 0 } } : {}) } });
  const refMat = scene.doc.push("materials", baseMaterial("core", base));
  const hh = 0.2;
  const refY = [SW_Y + 0.115, SW_Y - 0.115];
  addSwatch(cell, "refBright", X.ref, refY[0], 2 * HW, hh, refMat, [0, 0, 1], false);
  addSwatch(cell, "refDark", X.ref, refY[1], 2 * HW, hh, refMat, n, false);
  addSwatch(cell, "test", X.test, SW_Y, 2 * HW, 2 * HW, testMat, n, weight === "texture");
  addHeadlight(cell);
  const box = (x: number, y: number, w: number, h: number) => cell.boxOf([x, y], [w, h], 1);
  cell.addMarker({ id: "refBright", oracle: "comparePair", box: box(X.ref, refY[0], 2 * HW, hh), expected: "green" });
  cell.addMarker({ id: "refDark", oracle: "comparePair", box: box(X.ref, refY[1], 2 * HW, hh), expected: "green" });
  if (weight === "texture") {
    // left half of the mask is 0 (regular lobe) and pairs with refDark; the right half is 1 (retro) and pairs with refBright
    const hw = HW / 2;
    cell.addMarker({ id: "testLeft", oracle: "comparePair", pairWith: "refDark", box: box(X.test - hw, SW_Y, 2 * hw - 0.02, 2 * HW), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { weight, half: 0 } });
    cell.addMarker({ id: "testRight", oracle: "comparePair", pairWith: "refBright", box: box(X.test + hw, SW_Y, 2 * hw - 0.02, 2 * HW), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { weight, half: 1 } });
  } else {
    const bright = weight === "full";
    cell.addMarker({ id: "test", oracle: "comparePair", pairWith: bright ? "refBright" : "refDark", box: box(X.test, SW_Y, 2 * HW, 2 * HW), expected: "green", samplePoints: [{ s: 0.5, t: 0.5 }], sim: { weight, half: 1 } });
  }
}

/** Colours: a pair "matches" (green) when the viewer's bright / dark state of the swatch equals the correct viewer's. */
export function pairColour(weight: Weight, half: 0 | 1, viewer: ViewerId): Colour {
  return isBright(weightOf(weight, half, viewer)) === isBright(weightOf(weight, half, "correct")) ? "green" : "red";
}

function simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
  const id = (viewer.viewer as ViewerId | undefined) ?? "correct";
  return markers.map((m) => {
    const s = m.sim as { weight: Weight; half: 0 | 1 } | undefined;
    return [s ? pairColour(s.weight, s.half, id) : "green"] as Colour[];
  });
}

const effective = (id: ViewerId) => (p: Params): boolean => {
  const w = p.weight as Weight;
  return ([0, 1] as const).some((h) => pairColour(w, h, id) !== "green");
};

const extOf = (j: GltfJson): Record<string, any> => j.materials.find((m: any) => m.name === "retro").extensions[EXT]; // eslint-disable-line @typescript-eslint/no-explicit-any
const dropExtension = (j: GltfJson): void => {
  const m = j.materials.find((x: any) => x.name === "retro"); // eslint-disable-line @typescript-eslint/no-explicit-any
  delete m.extensions[EXT];
  if (!Object.keys(m.extensions).length) delete m.extensions;
  j.extensionsUsed = (j.extensionsUsed ?? []).filter((e: string) => e !== EXT);
};

const spec: { id: ViewerId; description: string; covers: string[]; rewrite(j: GltfJson): void }[] = [
  { id: "ignores-extension", description: "Viewer does not implement KHR_materials_retroreflection: the material renders as core metallic-roughness", covers: [`${EXT}/retroreflectionFactor`, `${EXT}/behaviour.view-reflected-about-normal`], rewrite: dropExtension },
  { id: "default-one", description: "a missing retroreflectionFactor is read as 1 instead of the default 0", covers: [`${EXT}/retroreflectionFactor`, `${EXT}/behaviour.factor-times-texture-r`], rewrite: (j) => { const e = extOf(j); e.retroreflectionFactor ??= 1; } },
  { id: "factor-ignored", description: "retroreflectionFactor is ignored (weight 1 whenever the extension is present)", covers: [`${EXT}/retroreflectionFactor`], rewrite: (j) => { const e = extOf(j); if (e.retroreflectionFactor === 0) e.retroreflectionFactor = 1; } },
  { id: "texture-ignored", description: "retroreflectionTexture is ignored: w = retroreflectionFactor everywhere", covers: [`${EXT}/retroreflectionTexture`], rewrite: (j) => { delete extOf(j).retroreflectionTexture; } },
  {
    id: "specular-ignored", description: "the retro lobe is applied to the unmodified dielectric BRDF: KHR_materials_specular (specularFactor 0) is ignored", covers: [`${EXT}/behaviour.applied-after-other-brdf-extensions`],
    rewrite: (j) => { const m = j.materials.find((x: any) => x.name === "retro"); delete m.extensions[SPEC]; } // eslint-disable-line @typescript-eslint/no-explicit-any
  },
  {
    id: "texture-green", description: "retroreflectionTexture is read from the G channel instead of R", covers: [`${EXT}/retroreflectionTexture`, `${EXT}/behaviour.factor-times-texture-r`],
    rewrite: (j) => {
      const i = j.images.findIndex((x: any) => x.name === "retro_mask"); // eslint-disable-line @typescript-eslint/no-explicit-any
      if (i < 0) return;
      j.images[i].uri = dataUri(encodePng(maskImage(true)));
      j.images[i].mimeType = "image/png";
    }
  }
];
const applies: Record<ViewerId, (p: Params) => boolean> = {
  correct: () => false,
  "ignores-extension": effective("ignores-extension"),
  "default-one": (p) => p.weight === "default",
  "factor-ignored": (p) => p.weight === "zero",
  "texture-ignored": (p) => p.weight === "texture",
  "texture-green": (p) => p.weight === "texture",
  "specular-ignored": (p) => p.weight === "afterSpecular"
};
const mutants: Mutant[] = spec.map((s) => ({
  id: s.id,
  description: s.description,
  covers: s.covers,
  mutate: (p) => ({ ...p, viewer: s.id }),
  rewrite: (j) => s.rewrite(j),
  appliesTo: applies[s.id]
}));

export const retroreflectionModule: FeatureModule = registerFeature({
  id: "ext.retroreflection",
  group: "KHR_materials_retroreflection",
  summary: "KHR_materials_retroreflection: under a headlight a smooth surface tilted away from the camera shows a saturated highlight (retro lobe), core PBR shows black; weight = factor x texture.r, default 0.",
  axes: [
    { name: "weight", values: [...WEIGHTS] },
    { name: "base", values: [...BASES] },
    { name: "tilt", values: Object.keys(TILTS) }
  ],
  valid: (p) => (p.weight === "afterSpecular" && p.base !== "dielectric" ? "the specular layer only changes the dielectric BRDF" : true),
  oracle: "comparePair",
  lighting: "asset",
  sheet: false, // the Sample Renderer takes V from the camera position even for the orthographic camera: off-centre swatches of a sheet are no longer headlit and the roughness 0.2 lobe is too narrow for that (single cells pass)
  extensionsUsed: [EXT, LIGHTS, SPEC],
  covers: [
    `${EXT}/retroreflectionFactor`, `${EXT}/retroreflectionTexture`,
    `${EXT}/behaviour.view-reflected-about-normal`, `${EXT}/behaviour.factor-times-texture-r`,
    `${EXT}/behaviour.weight-blends-brdfs`, `${EXT}/behaviour.applied-after-other-brdf-extensions`
  ],
  coverWhere: {
    [`${EXT}/retroreflectionFactor`]: { weight: ["full", "zero", "default"] },
    [`${EXT}/retroreflectionTexture`]: { weight: ["texture"] },
    [`${EXT}/behaviour.view-reflected-about-normal`]: { weight: ["full", "texture"] },
    [`${EXT}/behaviour.factor-times-texture-r`]: { weight: ["texture", "default"] },
    [`${EXT}/behaviour.weight-blends-brdfs`]: { weight: ["full", "zero", "texture"] },
    [`${EXT}/behaviour.applied-after-other-brdf-extensions`]: { weight: ["afterSpecular"] }
  },
  coverNotes: {
    [`${EXT}/behaviour.weight-blends-brdfs`]: "weak: the endpoints w = 0 and w = 1 are checked for both the metal and the dielectric BRDF, not the linear blend in between",
    [`${EXT}/behaviour.applied-after-other-brdf-extensions`]: "weak: comparePair against a core dark swatch; only KHR_materials_specular (specularFactor 0 on a dielectric) is combined, not anisotropy or iridescence",
    [`${EXT}/behaviour.view-reflected-about-normal`]: "weak: comparePair of a bent-normal swatch against core renders (bright vs dark under a headlight); the blend magnitude between 0 and 1 is not verified",
    [`${EXT}/retroreflectionFactor`]: "weak: only the endpoints 0, 1 and the default are checked (a saturated bright / dark decision)"
  },
  mutants,
  build,
  simulate
});
