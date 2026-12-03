/**
 * Shared pieces of the two compression modules (dracoCompression.ts, meshopt.ts): the tinted atlas, the ✓ plate mesh that the compressed data
 * describes, the lit-staging hint and the plain-glTF "reference viewer" bookkeeping helpers. Browser-safe.
 */
import { f32, u16, u32 } from "../../builder/bytes";
import type { Doc } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { RGBAImage } from "../../raster/image";
import { composeAtlas, crossMark } from "../../raster/markers";
import { addCheckMarker, addXPlate, ATLAS_BL, SAMPLES_128, geomImage, NEAREST_CLAMP, TINTED, CHECK_Z } from "../geom/common";
import type { GltfJson } from "../types";
import type { Look } from "./compressedSources";
import { POS_MAX, POS_MIN } from "./compressedSources";

export type { GltfJson };
export const TINTED_ATLAS = "ckc_tinted_atlas";
let tinted: RGBAImage | undefined;
/** 2x2 atlas: [X, X; X, tinted check (orange x COLOR_0 (0,1,1) = green)]. Without the vertex colour the check is orange-red. */
export function tintedAtlas(): RGBAImage {
  return (tinted ??= composeAtlas([[crossMark(128, { frame: 20 }), crossMark(128, { frame: 20 })], [crossMark(128, { frame: 20 }), geomImage(TINTED)!]]));
}
/** Image by the name it carries in the generated glTF (the CPU evaluator's texture lookup). */
export const compressedImage = (name: string): RGBAImage | undefined => (name === TINTED_ATLAS ? tintedAtlas() : geomImage(name));

/**
 * The plate's material. `dim` (lit staging, where NORMAL decides the shading): baseColorFactor 0.4, so the check's green (0,150,60) shows as roughly (0,95,36) when lit from the
 * front (still green) but as (0,52,18) under the ambient-only light of a normal that faces away (no longer green: the sRGB curve would otherwise keep a darkened green green).
 */
export const DIM = 0.4;
export function plateMaterial(cell: CellBuilder, look: Look, dim = false): number {
  const factor = dim ? { baseColorFactor: [DIM, DIM, DIM, 1] as [number, number, number, number] } : {};
  return look === "tinted"
    ? cell.scene.material({ name: TINTED_ATLAS, ...factor, image: { name: TINTED_ATLAS, image: tintedAtlas() }, sampler: NEAREST_CLAMP })
    : cell.scene.material({ name: ATLAS_BL, ...factor, image: { name: ATLAS_BL, image: geomImage(ATLAS_BL)! }, sampler: NEAREST_CLAMP });
}

export const PLATE_MESH = "check.plate";
/**
 * Four frame-band points plus FOUR points on the check stroke (the shared SAMPLES_128 has one): vertices in the wrong order (a plain attribute beside a Draco stream that
 * does not follow the decoded vertex order) or a rotated / mirrored texture keep the symmetric frame bands green but move the stroke, which must not pass at 80%.
 */
export const COMPRESSED_SAMPLES = [...SAMPLES_128, { s: 44.5 / 128, t: 77 / 128 }, { s: 65.25 / 128, t: 75.5 / 128 }, { s: 85.75 / 128, t: 50.5 / 128 }];
/** Add the ✓ plate's mesh (the given primitive) and node to the cell, the red X plate under it, and the occlusion marker. */
export function addPlate(cell: CellBuilder, primitive: Record<string, unknown>): number {
  addXPlate(cell);
  const doc = cell.scene.doc;
  const mesh = doc.push("meshes", { name: PLATE_MESH, primitives: [primitive] });
  const node = cell.scene.node({ name: PLATE_MESH, mesh });
  cell.addChild(node);
  addCheckMarker(cell, { samples: COMPRESSED_SAMPLES });
  return node;
}

/** The lit staging for permutations whose NORMAL data decides the shading (a plate lit from the front is green; one with normals facing away is dark). */
export const litIf = (has: (p: Record<string, string | number | boolean>) => boolean) => (p: Record<string, string | number | boolean>): "lit" | undefined => (has(p) ? "lit" : undefined);

export { f32, u16, u32, CHECK_Z, POS_MAX, POS_MIN };
export type { Doc };

/** The plate primitive of a parsed asset (what mutant rewrites and the readers look at). */
export const platePrimitive = (json: GltfJson): GltfJson => json.meshes.find((m: GltfJson) => m.name === PLATE_MESH).primitives[0];
