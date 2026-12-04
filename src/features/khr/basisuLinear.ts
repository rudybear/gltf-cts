/**
 * KHR_texture_basisu in a LINEAR texture slot (ext.basisuLinear). Spec: Khronos/KHR_texture_basisu/README.md l.146-153 (RGB / RGBA textures: the sRGB transfer function is
 * for colour data; data textures are linear), l.186-189 (the DFD says which: colour data BT709 + sRGB, everything else linear). core Specification.adoc l.2873 (the normal texture
 * holds LINEAR tangent-space vectors: no sRGB decode).
 *
 * Design: the self-verifying normal-texture cells of lit.normalGate (case bitangent-w+1 / -1: a METAL plate under ONE directional light placed on the mirror direction of the expected
 * shading normal: GGX peak = green, any other normal = black with a red ghost X, tens of degrees off) with the normal texture stored as a KTX2 / Basis Universal image whose DFD transfer
 * function is LINEAR (encoded with isSetKTX2SRGBTransferFunc false, isPerceptual false, isNormalMap true: scripts/ktx2Blobs.ts). The PNG of the optional form holds the same texels
 *  that transcodes the KTX2 to an sRGB GPU format (BC7_SRGB, ETC2_SRGB,
 * ASTC_SRGB ... as it must for a COLOUR slot) and decodes the texel sRGB -> linear bends every channel of the normal ((0.82, 0.78, 0.94) becomes (0.64, 0.58, 0.87) after the decode:
 * tens of degrees), so the highlight is gone.
 *   case   bitangent-w+1 | bitangent-w-1 (explicit TANGENT w = +1 / -1, texel tilted along both +X and +Y so channel swaps and the green direction show too)
 *   encoding   uastc (UASTC LDR 4x4 + Zstandard) | etc1s (ETC1S + BasisLZ; 5-bit endpoints: a quantisation error of a few degrees on the normal, tolerated by the harness'
 *              15% shrunk area, 50% green bar)
 * The metallic-roughness slot (G55 design) is NOT covered here: a robust self-verifying discriminator needs a calibrated microfacet model for the roughness decode (no other
 * lobe or colour changes with a mis-decoded linear value); see the gap-audit report.
 * Mutants: ignores-extension (the flat decoy PNG), srgb-transcode (the texel values after an sRGB -> linear decode, delivered as the only source).
 */
import { fromB64 } from "../../builder/bytes";
import { SceneBuilder } from "../../cell/scene";
import { CellBuilder } from "../../cell/cell";
import type { Colour, MarkerMeta } from "../../oracle/types";
import { build as normalGateBuild, constImage, designOf, shadeAsset, TEXEL } from "../lit/normalGate";
import { mapSlotImages } from "../rewrite";
import { encodePng } from "../../raster/png";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { BASISU_LINEAR_BLOBS } from "./blobs/basisuLinearBlobs";

export const EXT = "KHR_texture_basisu";
const srgbToLinear8 = (c: number): number => {
  const x = c / 255;
  return Math.round((x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)) * 255);
};
const gateParams = (p: Params): Params => ({ case: p.case, topology: "triangles" });

/* eslint-disable @typescript-eslint/no-explicit-any */
const normalTexture = (j: GltfJson): any => j.materials.find((m: any) => m.normalTexture).normalTexture;

/** The normal texture's image data as the viewer sees it. */
const setTexel = (j: GltfJson, t: number[]): void => mapSlotImages(j, "normal", () => [t[0], t[1], t[2], 255]);
const dropExt = (j: GltfJson): void => {
  delete j.textures[normalTexture(j).index].extensions;
  j.extensionsUsed = (j.extensionsUsed ?? []).filter((e: string) => e !== EXT);
};
export const FLAT: [number, number, number] = [128, 128, 255];

const mutants: Mutant[] = [
  {
    id: "ignores-extension",
    description: "Viewer does not implement KHR_texture_basisu: the core texture.source (the flat-normal decoy PNG) is used",
    covers: ["KHR_texture_basisu/source", "KHR_texture_basisu/behaviour.extension-source-preferred"],
    mutate: (p) => ({ ...p, viewer: "ignores-extension" }),
    rewrite: (j) => dropExt(j)
  },
  {
    id: "srgb-transcode",
    description: "Viewer transcodes the KTX2 normal texture to an sRGB GPU format (as for a colour slot) and so decodes sRGB -> linear: the normal vector is bent (modelled by delivering the decoded texel values as the only image source)",
    covers: ["KHR_texture_basisu/behaviour.linear-slots-not-srgb"],
    mutate: (p) => ({ ...p, viewer: "srgb-transcode" }),
    rewrite: (j) => {
      setTexel(j, TEXEL.map(srgbToLinear8));
      dropExt(j);
    }
  }
];

function viewerColours(p: Params): Colour[] {
  const scene = new SceneBuilder({});
  const cell = new CellBuilder(scene, "sim", []);
  buildAsset(p, cell);
  const res = cell.finish();
  scene.finish("sim", [res.node]);
  const json = JSON.parse(new TextDecoder().decode(scene.doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
  const m = mutants.find((x) => x.id === p.viewer);
  if (m) m.rewrite!(json, p);
  else setTexel(json, TEXEL); // the correct viewer decodes the KTX2: its texel values are the normal texture's
  const d = designOf(gateParams(p));
  return shadeAsset(json, { lighting: d.lighting, box: d.box });
}

function buildAsset(p: Params, cell: CellBuilder): void {
  normalGateBuild(gateParams(p), cell);
  const doc = cell.scene.doc;
  const tex = doc.json.textures[normalTexture(doc.json).index];
  // the PNG of the optional form is a flat-normal decoy
  const png = doc.images.find((i) => i.name === "normal_tex");
  if (!png) throw new Error("normal_tex image not found");
  png.bytes = encodePng(constImage(FLAT));
  const name = `basisu_linear_normal_${p.encoding}`;
  const known = doc.images.findIndex((i) => i.name === name);
  const ktx = known >= 0 ? known : doc.addImage(name, fromB64(BASISU_LINEAR_BLOBS[`${p.encoding}.normal`]), "image/ktx2");
  tex.extensions = { ...(tex.extensions ?? {}), [EXT]: { source: ktx } };
}

export const basisuLinear: FeatureModule = registerFeature({
  id: "ext.basisuLinear",
  group: "KHR_texture_basisu_linear",
  summary: "KHR_texture_basisu in the LINEAR normal slot: a KTX2 normal texture (linear DFD) with a flat-normal decoy PNG fallback under the lit.normalGate metal-highlight gate; a viewer that transcodes to an sRGB format bends the normal and loses the highlight.",
  axes: [
    { name: "case", values: ["bitangent-w+1", "bitangent-w-1"] },
    { name: "encoding", values: ["uastc", "etc1s"] }
  ],
  oracle: "reveal",
  sheet: false,
  extensionsUsed: [EXT],
  lighting: "asset",
  covers: ["KHR_texture_basisu/source", "KHR_texture_basisu/behaviour.extension-source-preferred", "KHR_texture_basisu/behaviour.linear-slots-not-srgb", "KHR_texture_basisu/behaviour.ktx2-mimetype-allowed", "KHR_texture_basisu/behaviour.ktx-header-etc1s-uastc", "material.normalTexture"],
  coverWhere: {
    "KHR_texture_basisu/behaviour.ktx2-mimetype-allowed": "implicit",
    "KHR_texture_basisu/behaviour.ktx-header-etc1s-uastc": { encoding: ["uastc", "etc1s"] }
  },
  coverNotes: {
    "KHR_texture_basisu/behaviour.extension-source-preferred": "the PNG fallback is a flat-normal decoy: a viewer that ignores the extension shows the red X",
    "KHR_texture_basisu/behaviour.linear-slots-not-srgb": "normal slot only (metallic-roughness: see the module header)"
  },
  mutants,
  build: buildAsset,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const colours = viewerColours(viewer);
    return markers.map(() => colours);
  }
});
