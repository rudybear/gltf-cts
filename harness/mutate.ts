/** Pure glTF JSON helpers: apply a mutant's rewrite, inject the harness camera. */
import type { GltfJson, Mutant, Params } from "../src/features/types";
import { mapGlbJson } from "../src/builder/glb";
import type { OrthoCamera } from "./camera";

export const CAMERA_NODE = "harness-camera";
export const cloneJson = <T>(j: T): T => JSON.parse(JSON.stringify(j)) as T;

/**
 * The asset JSON as a broken viewer reads it: a deep copy with the mutant's `rewrite` applied.
 * Returns undefined when the mutant declares no rewrite (it cannot be rendered).
 */
export function applyMutant(json: GltfJson, mutant: Mutant, params: Params): GltfJson | undefined {
  if (!mutant.rewrite) return undefined;
  const out = cloneJson(json);
  mutant.rewrite(out, params);
  return out;
}

/**
 * Add an orthographic glTF camera node (looking down -Z, the default) matching `cam` to the default scene and
 * return its node index. For renderers that take their camera from the asset (the Khronos Sample Renderer).
 */
export function injectCamera(json: GltfJson, cam: OrthoCamera, zTop: number): number {
  const camera = (json.cameras ??= []).push({ type: "orthographic", orthographic: { xmag: cam.halfW, ymag: cam.halfH, znear: 1, zfar: 100 } }) - 1;
  json.nodes ??= [];
  const node = json.nodes.push({ name: CAMERA_NODE, camera, translation: [cam.cx, cam.cy, zTop + 10] }) - 1;
  const scene = json.scenes[json.scene ?? 0];
  (scene.nodes ??= []).push(node);
  return node;
}

/** GLB container mutants: the bytes as a broken viewer reads them (`rewriteGlb`); undefined when the mutant declares none. */
export function applyMutantGlb(glb: Uint8Array, mutant: Mutant, params: Params): Uint8Array | undefined {
  return mutant.rewriteGlb ? mutant.rewriteGlb(glb.slice(), params) : undefined;
}

/** `injectCamera` for a GLB: the JSON chunk is rewritten, every other chunk is kept byte for byte. */
export function injectCameraGlb(glb: Uint8Array, cam: OrthoCamera, zTop: number): Uint8Array {
  return mapGlbJson(glb, (j) => injectCamera(j, cam, zTop));
}
