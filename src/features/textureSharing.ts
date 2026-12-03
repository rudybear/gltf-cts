/**
 * Texture sharing (spec audit G46, G49). Engines cache at exactly these joints: an image used by two textures, a texture used by two slots.
 *
 * texture.sharedImage  (Texture_SharedImage, G46; Specification.adoc l.2332-2372: a texture is an image PLUS a sampler)
 *   One image under TWO samplers: two textures that share `source` but differ in `sampler`, each on the wrap-window design of sampler.wrap (the atlas has the check on tile 0; the window of
 *   each marker lands on it only under that marker's own wrap mode). A viewer that lets the second texture inherit the first one's sampler (a cache keyed by the image) or the reverse
 *   shows a red X tile in one of the two markers. Cases: REPEAT / CLAMP_TO_EDGE, MIRRORED_REPEAT / REPEAT, CLAMP_TO_EDGE / MIRRORED_REPEAT.
 *
 * texture.sharedTexture  (Texture_SharedTexture, G49; l.2667: "The same texture object SHOULD NOT be used by material parameters that use different transfer functions" - SHOULD NOT, so allowed)
 *   ONE texture (one image, one sampler, one glTF texture index) used by an sRGB slot and a linear slot of the same material: a 2x1 image [P | Q], the emissive slot reads P through
 *   TEXCOORD_0 and the normal slot reads Q through TEXCOORD_1.
 *     P = (160, 0, 0)   emissive tint: sRGB-decoded it is 0.35 linear, shown as sRGB 160. With an asset-light metal gate (lit.normalGate: a GGX highlight only at the expected normal)
 *                       the plate is green (G 255) + the tint (R 160): GREEN needs G > R + 60. A tint read as linear (0.63, shown 206) leaves the plate "other".
 *     Q = a 32 degree normal texel: decoded LINEARLY it points where the light was placed (highlight: green). sRGB-decoded it is a different direction (tens of degrees away): no
 *                       highlight, only the tint: RED.
 *   Mutants: `normal-decoded-as-srgb` (one decode for both, the sRGB one) and `emissive-decoded-as-linear` (the linear one), as JSON rewrites that point the slot at a copy of the
 *   image holding the texel the broken decoder would see.
 */
import { CellBuilder } from "../cell/cell";
import { SceneBuilder } from "../cell/scene";
import { dataUri, fromDataUri } from "../builder/bytes";
import { norm3, type V3 } from "../oracle/lit";
import { simulateUvSelect, WRAP_GL, type WrapName } from "../oracle/uvselect";
import type { Colour, MarkerMeta } from "../oracle/types";
import { RGBAImage, type RGBA } from "../raster/image";
import { decodePng, encodePng } from "../raster/png";
import { srgbDecode, srgbEncode } from "./khr/common";
import { ATLAS_KEY, samplePoints, wrapAtlas, WINDOW } from "./textureSampler";
import { NEAREST_CLAMP } from "./materialCommon";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";
import { GATE_MAT, LUX_SPEC, SW_Y, PLATE, buildDesign, decodeTexel, mirrorLight, per, q8, quad, rad, rotationTo, shadeAsset, square, STD_UV, type Design, type V4 } from "./lit/normalGate";

/* ================================================================ G46: one image, two samplers */
const PAIRS: Record<string, [WrapName, WrapName]> = {
  "repeat-clamp": ["REPEAT", "CLAMP_TO_EDGE"],
  "mirror-repeat": ["MIRRORED_REPEAT", "REPEAT"],
  "clamp-mirror": ["CLAMP_TO_EDGE", "MIRRORED_REPEAT"]
};
const X = [-0.23, 0.23];

type ShareViewer = "correct" | "second-inherits-first" | "first-inherits-second";
const wrapsOf = (p: Params, v: ShareViewer): [WrapName, WrapName] => {
  const [a, b] = PAIRS[String(p.pair)];
  return v === "second-inherits-first" ? [a, a] : v === "first-inherits-second" ? [b, b] : [a, b];
};
const markerSamplers = (j: GltfJson): number[] => ["marker.A", "marker.B"].map((n) => j.textures[j.materials.find((m: GltfJson) => m.name === n).pbrMetallicRoughness.baseColorTexture.index].sampler as number);
const shareMutants: Mutant[] = (["second-inherits-first", "first-inherits-second"] as const).map((id) => ({
  id, covers: ["behaviour.image-two-samplers", "texture.sampler", "texture.source"],
  description: id === "second-inherits-first" ? "a cache keyed by the image gives the second texture the sampler of the first" : "a cache keyed by the image gives the first texture the sampler of the second",
  mutate: (p: Params) => ({ ...p, viewer: id }),
  rewrite: (j: GltfJson) => {
    const [sa, sb] = markerSamplers(j);
    const [ta, tb] = ["marker.A", "marker.B"].map((n) => j.textures[j.materials.find((m: GltfJson) => m.name === n).pbrMetallicRoughness.baseColorTexture.index]);
    if (id === "second-inherits-first") tb.sampler = sa;
    else ta.sampler = sb;
  }
}));

export const textureSharedImage: FeatureModule = registerFeature({
  id: "texture.sharedImage",
  group: "Texture_SharedImage",
  summary: "One image shared by two textures with different samplers (REPEAT / CLAMP, MIRRORED / REPEAT, CLAMP / MIRRORED): each marker's UV window lands on the check tile only under its own wrap mode.",
  axes: [{ name: "pair", values: Object.keys(PAIRS) }],
  oracle: "uvSelect",
  covers: ["behaviour.image-two-samplers", "texture.sampler", "texture.source", "sampler.wrapS", "sampler.wrapT"],
  coverNotes: { "behaviour.image-two-samplers": "the two textures are separate glTF textures that share `source`; the markers are on the same material-free quads of sampler.wrap's window design" },
  mutants: shareMutants,
  build(p, cell) {
    const [wa, wb] = PAIRS[String(p.pair)];
    ([wa, wb] as WrapName[]).forEach((w, i) => {
      cell.addUvMarker({
        id: i === 0 ? "A" : "B", oracle: "uvSelect", center: [X[i], 0.05], size: [0.4, 0.4], layer: 1,
        atlas: { key: ATLAS_KEY, image: wrapAtlas() },
        sampler: { magFilter: 9728, minFilter: 9728, wrapS: WRAP_GL[w], wrapT: WRAP_GL[w] },
        uv: { u: WINDOW[w], v: WINDOW[w] }, samplePoints: samplePoints()
      });
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const [wa, wb] = wrapsOf(viewer, (viewer.viewer as ShareViewer | undefined) ?? "correct");
    return markers.map((m) => { const w = m.id === "A" ? wa : wb; return simulateUvSelect(m, wrapAtlas(), w, w); });
  }
});

/* ================================================================ G49: one texture, two transfer functions */
const P: RGBA = [160, 0, 0, 255];
const Q_TILT = 32;
const Q: RGBA = [q8((Math.sin(rad(Q_TILT)) * 0.6 + 1) / 2), q8((Math.sin(rad(Q_TILT)) * 0.8 + 1) / 2), q8((Math.cos(rad(Q_TILT)) + 1) / 2), 255];
const stripImage = (): RGBAImage => { const i = new RGBAImage(2, 1, P); i.set(1, 0, Q); return i; };
const win = (u0: number, u1: number): [number, number][] => STD_UV.map(([s, t]) => [u0 + (u1 - u0) * s, t] as [number, number]);

export function sharedDesign(): Design {
  const half = PLATE / 2;
  const prim = quad("triangles", half, half, () => 0, STD_UV);
  prim.normals = per(4, [0, 0, 1] as V3);
  prim.tangents = per(4, [1, 0, 0, 1] as V4);
  prim.uv0 = win(0.05, 0.45);
  prim.uv1 = win(0.55, 0.95);
  const nExp = decodeTexel(Q);
  const tex = { img: { name: "shared_strip", image: stripImage() }, sampler: NEAREST_CLAMP };
  const mat = GATE_MAT("shared-texture", { emissiveFactor: [1, 1, 1], emissiveTex: { ...tex, texCoord: 0 as const }, normalTex: { ...tex, texCoord: 1 as const } });
  return { prim, mat, at: [0, SW_Y], box: square(), nExp: norm3(nExp), lighting: "asset", light: { lux: LUX_SPEC, rot: rotationTo(mirrorLight(norm3(nExp))) } };
}

/** A copy of the shared image appended to the JSON; returns its texture index (same sampler as the original texture `from`). */
function addTextureCopy(j: GltfJson, from: number, fn: (x: number, t: RGBA) => RGBA): number {
  const src = j.textures[from];
  const pic = decodePng(fromDataUri(j.images[src.source].uri));
  for (let x = 0; x < pic.width; x++) pic.set(x, 0, fn(x, pic.get(x, 0) as RGBA));
  j.images.push({ name: "shared_strip_copy", uri: dataUri(encodePng(pic), "image/png") });
  return j.textures.push({ source: j.images.length - 1, ...(src.sampler !== undefined ? { sampler: src.sampler } : {}) }) - 1;
}
const mat0 = (j: GltfJson): GltfJson => j.materials.find((m: GltfJson) => m.name === "shared-texture");
const sharedMutants: Mutant[] = [
  {
    id: "normal-decoded-as-srgb", covers: ["behaviour.same-texture-two-transfer-functions", "material.normalTexture"],
    description: "one decode for both slots, the sRGB one: the normal slot reads the sRGB-decoded texel of the shared texture",
    mutate: (p) => ({ ...p, viewer: "normal-decoded-as-srgb" }),
    rewrite: (j) => {
      const m = mat0(j);
      m.normalTexture.index = addTextureCopy(j, m.normalTexture.index, (_x, t) => [Math.round(srgbDecode(t[0]) * 255), Math.round(srgbDecode(t[1]) * 255), Math.round(srgbDecode(t[2]) * 255), t[3]]);
    }
  },
  {
    id: "emissive-decoded-as-linear", covers: ["behaviour.same-texture-two-transfer-functions", "material.emissiveTexture"],
    description: "one decode for both slots, the linear one: the emissive slot reads the texel without the sRGB decode (brighter)",
    mutate: (p) => ({ ...p, viewer: "emissive-decoded-as-linear" }),
    rewrite: (j) => {
      const m = mat0(j);
      m.emissiveTexture.index = addTextureCopy(j, m.emissiveTexture.index, (_x, t) => [srgbEncode(t[0] / 255), srgbEncode(t[1] / 255), srgbEncode(t[2] / 255), t[3]]);
    }
  }
];

function sharedColours(p: Params): Colour[] {
  const scene = new SceneBuilder({ extensionsUsed: ["KHR_lights_punctual"] });
  const cell = new CellBuilder(scene, "sim", []);
  buildDesign(sharedDesign(), cell, {});
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  sharedMutants.find((x) => x.id === p.viewer)?.rewrite!(json, p);
  return shadeAsset(json, { lighting: "asset", box: sharedDesign().box });
}

export const textureSharedTexture: FeatureModule = registerFeature({
  id: "texture.sharedTexture",
  group: "Texture_SharedTexture",
  summary: "One texture used by an sRGB slot (emissive) and a linear slot (normal) of one material (SHOULD NOT, but allowed): each slot must be decoded with its own transfer function.",
  axes: [{ name: "slots", values: ["emissive+normal"] }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  extensionsUsed: ["KHR_lights_punctual"],
  covers: ["behaviour.same-texture-two-transfer-functions", "behaviour.srgb-color-textures", "material.emissiveTexture", "material.normalTexture", "material.textureInfo.texCoord"],
  coverNotes: {
    "behaviour.same-texture-two-transfer-functions": "SHOULD NOT (l.2667), so a viewer MAY decode once; the emissive-decoded-as-linear failure is judged 'not green' (a brighter tint cannot reach red next to the highlight), the normal one is red",
    "behaviour.srgb-color-textures": "only the emissive / normal pair of one shared texture"
  },
  mutants: sharedMutants,
  build(_p, cell) { buildDesign(sharedDesign(), cell, {}); },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const c = sharedColours(viewer);
    return markers.map(() => c);
  }
});
