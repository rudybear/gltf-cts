/** KHR_lights_punctual probes: every probe plate is lit by its own light, which the pointer addresses (see types.ts). */
import type { MatSpec } from "../cell/materialQuad";
import { note, staged, type Def } from "./kit";
import type { Probe, V } from "./types";

/* ---------- LIGHTS (asset staging, a light per probe, matte plate with a dark-red tint) ----------
 * A probe plate (0.3 x 0.3, base white 1, emissive tint 0.2 red) lit by its OWN light 0.22 in front of it; the pointer addresses that light. Lit by a GREEN
 * light the plate is green; unlit (intensity 0, beyond the range, outside the cone) only the tint shows (RED); lit by a RED light it is red.
 *   color       point light (1,0,0) -> (0,1,0);  intensity  point light 0 -> 0.4;  range  point light 0.125 (< 0.22, nothing reaches the plate) -> 64.
 *   spot cone   the spot sits 0.8 in front of a 0.16 plate and its axis is tilted by 0.7 rad away from the plate centre (the plate spans 0.6 to 0.8 rad off the axis):
 *               inner 0 -> 0.85 (penumbra only -> inside the inner cone); outer 0.55 (plate outside the cone) -> 1.3 (inside); smooth angular attenuation: KHR_lights_punctual README.
 */
const LIGHT_PLATE = 0.3;
const SPOT_PLATE = 0.16;
const SPOT_Z = 0.8;
const litProbe = (name: string): MatSpec => ({ name, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, emissiveFactor: [0.2, 0, 0] });
const SPOT_TILT = 0.7;
const spotRot: [number, number, number, number] = [Math.round(Math.sin(SPOT_TILT / 2) * 1e6) / 1e6, 0, 0, Math.round(Math.cos(SPOT_TILT / 2) * 1e6) / 1e6];
export const lightGates = (): Probe[] => {
  const L = (prop: string, label: string[], V: V, W: V, sig: Probe["sig"], type: "point" | "spot", props: (v: V) => Record<string, unknown>, what: string): Def => ({
    id: `/extensions/KHR_lights_punctual/lights/{}/${prop}`, tmpl: `/extensions/KHR_lights_punctual/lights/{}/${prop}`, label,
    spec: note(`/extensions/KHR_lights_punctual/lights/{}/${prop}`, `Each probe is lit by its own light; ${what}`),
    material: (name) => litProbe(name), path: prop.split("/"), sig, V, W, uses: ["KHR_lights_punctual"], size: type === "spot" ? SPOT_PLATE : LIGHT_PLATE,
    light: { type, props, ...(type === "spot" ? { rotation: spotRot, pos: [0, 0, SPOT_Z] as [number, number, number] } : {}) }
  });
  return staged("asset", [
    L("color", ["light color", "red -> green"], [0, 1, 0], [1, 0, 0], "float3", "point", (v) => ({ color: v, intensity: 0.4 }), "a red light makes the white plate red, a green light green."),
    L("intensity", ["light intensity", "0 -> 0.4"], 0.4, 0, "float", "point", (v) => ({ color: [0, 1, 0], intensity: v }), "intensity 0 leaves only the red tint, 0.4 lights the plate green."),
    L("range", ["light range", "0.125 -> 64"], 64, 0.125, "float", "point", (v) => ({ color: [0, 1, 0], intensity: 0.4, range: v }), "a range of 0.125 does not reach the plate (0.22 away), 64 does."),
    L("spot/innerConeAngle", ["spot innerCone", "0 -> 0.85"], 0.85, 0, "float", "spot", (v) => ({ color: [0, 1, 0], intensity: 2.6, spot: { innerConeAngle: v, outerConeAngle: 0.9 } }), "the plate (0.6 to 0.8 rad off the cone axis) is in the penumbra for inner 0 (attenuation 0.04 to 0.29) and inside the inner cone for inner 0.85 (full intensity)."),
    L("spot/outerConeAngle", ["spot outerCone", "0.55 -> 1.3"], 1.3, 0.55, "float", "spot", (v) => ({ color: [0, 1, 0], intensity: 2.6, spot: { innerConeAngle: 0.5, outerConeAngle: v } }), "the plate (0.6 to 0.8 rad off the axis) is outside the cone for outer 0.55 (unlit) and inside it for 1.3 (attenuation 0.5 to 0.84).")
  ]);
};

