/**
 * KHR_materials_retroreflection probes (asset staging). Design of the static gates (src/features/khr/retroGates.ts, `tex-uv1` / `tex-r`): a black glossy dielectric
 * plate (roughness 0.25) over a dim RED emissive bed whose SHADING normal is bent 50 degrees away from the camera, under ONE green headlight (a directional light
 * along -Z, at the camera). The regular lobe does not see the light (N.H = cos 50 = 0.64); the retro lobe turns the view vector about the normal so that H = N for every
 * normal: the specular peak, a saturated green highlight. Retroreflection weight w = retroreflectionFactor x retroreflectionTexture.r: w 0 keeps the red bed, w 1 is green.
 */
import { extTex } from "../cell/materialQuad";
import { GREEN_LIGHT } from "../features/khr/gateKit";
import { LIGHTS } from "../features/slotCommon";
import { E, M, px, sharedLight, staged, ttGates } from "./kit";
import type { Probe, ProbeStage } from "./types";

const RR = E("retroreflection");
const TILT = (50 * Math.PI) / 180;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const NORMAL: [number, number, number] = [r6(Math.sin(TILT) * 0.6), r6(Math.sin(TILT) * 0.8), r6(Math.cos(TILT))];
const headlight = (st: ProbeStage): void => sharedLight(st, "rig.retro.green", { type: "directional", color: GREEN_LIGHT, intensity: 0.5 });

export const retroreflectionGates = (): Probe[] => staged("asset", [
  ...ttGates({
    tmpl: M(`extensions/${RR}/retroreflectionTexture`), jsonPath: ["extensions", RR, "retroreflectionTexture"], label: "retroreflectionTex", uses: [RR, LIGHTS], scenery: headlight,
    material: (name, t) => ({
      name, baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 0.25, emissiveFactor: [0.25, 0, 0],
      extensions: { [RR]: { retroreflectionFactor: 1, retroreflectionTexture: extTex(t) } }
    }),
    what: "Black glossy plate with a bent shading normal over a dim red bed under a green headlight: the right texel R 255 is full retroreflection (the green peak), the left texel R 0 none (the red bed)."
  }, px(0, 255, 255), px(255, 0, 0)).map((d) => ({ ...d, normal: NORMAL }))
]);
