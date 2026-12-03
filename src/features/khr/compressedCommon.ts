/**
 * Shared pieces of the two compression modules (dracoCompression.ts, meshopt.ts): the tinted atlas, the ✓ plate mesh that the compressed data
 * describes, the lit-staging hint and the plain-glTF "reference viewer" bookkeeping helpers. Browser-safe.
 */
import { f32, u16, u32 } from "../../builder/bytes";
import type { Doc } from "../../builder/doc";
import type { CellBuilder } from "../../cell/cell";
import { RGBAImage } from "../../raster/image";
import { composeAtlas, crossMark } from "../../raster/markers";
import { addCheckMarker, addXPlate, atlasMaterial, ATLAS_BL, geomImage, NEAREST_CLAMP, TINTED, CHECK_Z } from "../geom/common";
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

export function plateMaterial(cell: CellBuilder, look: Look): number {
  return look === "tinted" ? cell.scene.material({ name: TINTED_ATLAS, image: { name: TINTED_ATLAS, image: tintedAtlas() }, sampler: NEAREST_CLAMP }) : atlasMaterial(cell, ATLAS_BL);
}

export const PLATE_MESH = "check.plate";
/** Add the ✓ plate's mesh (the given primitive) and node to the cell, the red X plate under it, and the occlusion marker. */
export function addPlate(cell: CellBuilder, primitive: Record<string, unknown>): void {
  addXPlate(cell);
  const doc = cell.scene.doc;
  const mesh = doc.push("meshes", { name: PLATE_MESH, primitives: [primitive] });
  cell.addChild(cell.scene.node({ name: PLATE_MESH, mesh }));
  addCheckMarker(cell);
}

/** The lit staging for permutations whose NORMAL data decides the shading (a plate lit from the front is green; one with normals facing away is dark). */
export const litIf = (has: (p: Record<string, string | number | boolean>) => boolean) => (p: Record<string, string | number | boolean>): "lit" | undefined => (has(p) ? "lit" : undefined);

export { f32, u16, u32, CHECK_Z, POS_MAX, POS_MIN };
export type { Doc };

/** The plate primitive of a parsed asset (what mutant rewrites and the readers look at). */
export const platePrimitive = (json: GltfJson): GltfJson => json.meshes.find((m: GltfJson) => m.name === PLATE_MESH).primitives[0];
