/**
 * Shared kit of the self-verifying KHR_materials_* gate modules (ext.lightGates, ext.furnaceGates).
 *
 * The pair modules (clearcoat.ts, specular.ts, ...) compare two swatches (comparePair / mustDiffer, "weak"). A GATE has ONE plate and ONE
 * marker that is GREEN when the extension is read as specified and RED when a mutant (a JSON rewrite of a wrong reading) shows. Red is made
 * possible by never relying on "less light": an effect that only adds light (a specular lobe) is cast against a dim bed of the opposite
 * colour, so that its absence is red and its presence is green:
 *
 *   PRESENT gate  bed = emissive RED (dim), detector = a GREEN light: the lobe under test adds green on top (green wins), a viewer that misses
 *                 the lobe leaves the red bed.
 *   ABSENT gate   bed = emissive GREEN (dim), detector = a RED light: the correct reading adds nothing (green bed), a viewer that shows the
 *                 lobe adds a bright red highlight (red wins).
 *   CROSS-FADE    a RED and a GREEN light, no bed: the property decides WHICH light's lobe survives (specular colour, anisotropy direction,
 *                 film thickness), so that a wrong reading hands the plate to the other light.
 *
 * The plate faces the camera (normal +Z, view +Z); a light is given as the unit vector FROM the surface TO the light (default +Z, the mirror
 * direction of the plate: the GGX peak sits on the plate, so the highlight is uniform over it).
 */
import type { CellBuilder } from "../../cell/cell";
import type { Doc } from "../../builder/doc";
import { addMaterialQuad } from "../../cell/materialQuad";
import type { Mat } from "./common";
import { matSpec, PLATE, texUse, Y0 } from "./common";
import { rotationTo } from "../lit/normalGate";
import type { V3 } from "../../oracle/lit";

export const LIGHTS = "KHR_lights_punctual";

export interface LightSpec {
  color: [number, number, number];
  /** Illuminance (lux). */
  lux: number;
  /** Unit vector from the surface to the light (default +Z). */
  dir?: V3;
}
export interface PlateOpts {
  /** Emit TANGENT (needed by anisotropy and normal textures). */
  tangent?: boolean;
}

/** Light of polar angle 2 delta and azimuth phi: its GGX peak sits where the half vector with V = +Z is tilted delta (degrees) from +Z toward phi. */
export function lightForHalf(deltaDeg: number, phiDeg: number): V3 {
  const d = (deltaDeg * Math.PI) / 180, p = (phiDeg * Math.PI) / 180;
  const r = (x: number) => Math.round(x * 1e9) / 1e9;
  return [r(Math.sin(2 * d) * Math.cos(p)), r(Math.sin(2 * d) * Math.sin(p)), r(Math.cos(2 * d))];
}

/** The directional lights of the asset (the only light of the "asset" staging). */
export function addLights(cell: CellBuilder, lights: LightSpec[]): void {
  const doc = cell.scene.doc;
  const root = (doc.json.extensions ??= {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  root[LIGHTS] = { lights: lights.map((l, i) => ({ type: "directional", name: `light${i}`, color: l.color, intensity: l.lux })) };
  lights.forEach((l, i) => {
    const rot = l.dir ? rotationTo(l.dir) : undefined;
    cell.addRoot(doc.push("nodes", { name: `light${i}`, ...(rot && (rot[0] || rot[1]) ? { rotation: rot } : {}), extensions: { [LIGHTS]: { light: i } } }));
  });
  const used = (doc.json.extensionsUsed ??= []) as string[];
  if (!used.includes(LIGHTS)) used.push(LIGHTS);
}

/** The test plate (material named "test") over the cell's backplate, with the UV sets its textures read. */
export function addPlate(cell: CellBuilder, mat: Mat, o: PlateOpts = {}): void {
  const spec = matSpec("test", mat);
  const use = texUse(spec.extensions);
  const base = !!spec.normalTex;
  addMaterialQuad(cell, {
    name: "test", center: [0, Y0], size: [PLATE, PLATE], layer: 2, material: spec, tangent: !!o.tangent || base,
    ...(use.any || base ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 0.4] as [number, number] } } : {}),
    ...(use.uv1 ? { uv1: { u: [0.55, 0.95] as [number, number], v: [0, 0.4] as [number, number] } } : {})
  });
}

export const addGateMarker = (cell: CellBuilder): void =>
  cell.addMarker({ id: "gate", oracle: "reveal", box: cell.boxOf([0, Y0], [PLATE, PLATE], 2), expected: "green" });

export const RED_BED: [number, number, number] = [0.25, 0, 0];
export const GREEN_BED: [number, number, number] = [0, 0.2, 0];
export const GREEN_LIGHT: [number, number, number] = [0, 1, 0];
export const RED_LIGHT: [number, number, number] = [1, 0, 0];

/**
 * The cell's grey backplate and label are lit PBR surfaces: a coloured detector light would turn them red (a red-washed frame is itself a failure of the
 * harness). Make them KHR_materials_unlit so that only the plate under test reacts to the asset's lights.
 */
export function unlitDecor(doc: Doc): void {
  for (const m of doc.json.materials ?? []) if (m.name === "backplate" || m.name === "label") (m.extensions ??= {}).KHR_materials_unlit = {};
  const used = (doc.json.extensionsUsed ??= []) as string[];
  if (!used.includes("KHR_materials_unlit")) used.push("KHR_materials_unlit");
}
