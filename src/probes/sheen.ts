/** KHR_materials_sheen probes (see types.ts). */
import type { MatSpec } from "../cell/materialQuad";
import { extTex } from "../cell/materialQuad";
import { LIGHTS } from "../features/slotCommon";
import { E, M, note, px, sharedLight, staged, ttGates, type Def } from "./kit";
import { peak } from "./peak";
import type { Probe, ProbeStage, V } from "./types";

/* ---------- SHEEN (asset staging, one white directional light at 75 degrees) ----------
 * The sheen lobe (Charlie distribution) is zero where the half vector equals the normal, so the light comes from 75 degrees (rotation -75 degrees about X: the light
 * travels down and slightly into the plate). Black dielectric plate with the dark-red tint: the sheen colour decides what shows: green sheen -> GREEN, red sheen
 * (decoy) or no sheen (zero roughness lobe) -> RED.  sheenRoughnessFactor: roughness 1 (a wide lobe: visible at 75 degrees) against 0.1 (alpha 0.01: no sheen at that angle).
 */
const SHEEN = E("sheen");
const SHEEN_LUX = 80;
const sheenScenery = (st: ProbeStage): void => {
  const half = (-75 * Math.PI) / 360;
  sharedLight(st, "rig.sheen", { type: "directional", intensity: SHEEN_LUX }, { rotation: [Math.round(Math.sin(half) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(half) * 1e6) / 1e6] });
};
const sheen = (name: string, props: Record<string, unknown>): MatSpec => peak(name, 1, { [SHEEN]: props });
export const sheenGates = (): Probe[] => {
  const g = (label: string[], V: V, W: V, sig: Probe["sig"], prop: string, props: (v: V) => Record<string, unknown>, what: string): Def => ({
    id: M(`extensions/${SHEEN}/${prop}`), tmpl: M(`extensions/${SHEEN}/${prop}`), label,
    spec: note(M(`extensions/${SHEEN}/${prop}`), `Black dielectric plate with a dark-red tint under a white directional light at 75 degrees: ${what}`),
    material: (name, v) => sheen(name, props(v)), path: ["extensions", SHEEN, prop], sig, V, W, uses: [SHEEN, LIGHTS], scenery: sheenScenery
  });
    return staged("asset", [
    g(["sheenColorFactor", "red -> green"], [0, 1, 0], [1, 0, 0], "float3", "sheenColorFactor", (v) => ({ sheenColorFactor: v, sheenRoughnessFactor: 1 }), "a red sheen tints the plate red, a green sheen green."),
    g(["sheenRoughness", "0.1 -> 1"], 1, 0.1, "float", "sheenRoughnessFactor", (v) => ({ sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: v }), "roughness 0.1 has no sheen at this angle (red tint only), roughness 1 shows the green sheen."),
    ...ttGates({ tmpl: M(`extensions/${SHEEN}/sheenColorTexture`), jsonPath: ["extensions", SHEEN, "sheenColorTexture"], label: "sheenColorTexture", uses: [SHEEN, LIGHTS], scenery: sheenScenery,
      material: (name, t) => sheen(name, { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 1, sheenColorTexture: extTex(t) }), what: "right texel (0, 255, 0) is a green sheen, left texel (255, 0, 0) a red sheen." }, px(255, 0, 0), px(0, 255, 0)),
    ...ttGates({ tmpl: M(`extensions/${SHEEN}/sheenRoughnessTexture`), jsonPath: ["extensions", SHEEN, "sheenRoughnessTexture"], label: "sheenRoughnessTex", uses: [SHEEN, LIGHTS], scenery: sheenScenery,
      material: (name, t) => sheen(name, { sheenColorFactor: [0, 1, 0], sheenRoughnessFactor: 1, sheenRoughnessTexture: extTex(t) }), what: "right texel A 255 is sheen roughness 1 (green sheen), left texel A 26 (0.1) no sheen at this angle." }, px(0, 0, 0, 26), px(0, 0, 0, 255))
  ]);
};

