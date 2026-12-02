/**
 * Material_DoubleSided (material.doubleSided): doubleSided true/false x plate facing toward / away from the camera.
 *
 * Camera looks down -Z at the cell. "away" plates have reversed winding (CW seen from the camera) and
 * -Z vertex normals, so the camera sees their BACK face. Each cell stacks a test plate (layer 2) over a
 * reference plate (layer 1, facing the camera, single-sided):
 *   single-sided + toward   green check over a red X: visible (a viewer reading the winding backwards culls it -> X)
 *   single-sided + away     RED X plate that must be culled, revealing the green check behind
 *                           (a viewer that ignores doubleSided=false draws the back face -> X)
 *   double-sided + toward   green check over a red X: visible
 *   double-sided + away     GREEN check seen from behind must be drawn (a viewer that culls it -> X behind)
 * Plates are metallic 0 / roughness 1 with a solid green/red texture, so they stay clearly green/red
 * under ordinary lighting. A back face must shade with the normal flipped; the CPU oracle is unlit and
 * golden screenshots cover a missing flip (documented gap, see README).
 */
import { addMaterialQuad } from "../cell/materialQuad";
import { simulateStack, type Interp } from "../oracle/material";
import type { Colour, MarkerMeta } from "../oracle/types";
import { FULL_UV, LINEAR_CLAMP, addStackMarker, plateArt } from "./materialCommon";
import { resolveAlphaImage } from "./materialAlpha";
import { registerFeature } from "./registry";
import type { FeatureModule, Mutant, Params } from "./types";

const interpOf = (viewer: Params): Interp => ({ doubleSided: viewer.doubleSided === true, flipFacing: viewer.facing === "flipped" });

const mutants: Mutant[] = [
  { id: "always-double-sided", covers: ["material.doubleSided"], description: "doubleSided=false is ignored: back faces are drawn", mutate: (p) => ({ ...p, doubleSided: true }) },
  { id: "never-double-sided", covers: ["material.doubleSided"], description: "doubleSided=true is ignored: back faces are culled", mutate: (p) => ({ ...p, doubleSided: false }) },
  { id: "winding-reversed", covers: ["material.doubleSided", "behaviour.front-face-ccw"], description: "front/back face determination uses the wrong winding order", mutate: (p) => ({ ...p, facing: "flipped" }) }
];

export const materialDoubleSided: FeatureModule = registerFeature({
  id: "material.doubleSided",
  group: "Material_DoubleSided",
  summary: "doubleSided true/false x plate facing toward/away: back faces of single-sided plates are culled, double-sided ones are drawn.",
  axes: [
    { name: "doubleSided", values: [false, true] },
    { name: "facing", values: ["toward", "away"] }
  ],
  oracle: "reveal",
  covers: [
    "material.doubleSided",
    "behaviour.front-face-ccw"
  ],
  mutants,
  build(p, cell) {
    const away = p.facing === "away";
    const ds = p.doubleSided === true;
    // the plate under test shows the X exactly when it must be culled (single-sided, away)
    const testKind = !ds && away ? "cross" : "check";
    const behindKind = testKind === "cross" ? "check" : "cross";
    const center: [number, number] = [0, 0.04];
    const size: [number, number] = [0.8, 0.8];
    addMaterialQuad(cell, {
      name: "behind", center, size, layer: 1, uv0: FULL_UV,
      material: { name: `plate.${behindKind}`, baseTex: { img: { name: `plate_${behindKind}`, image: plateArt(behindKind) }, sampler: LINEAR_CLAMP } }
    });
    addMaterialQuad(cell, {
      name: "test", center, size, layer: 2, uv0: FULL_UV, away,
      material: { name: `test.${testKind}`, doubleSided: ds || undefined, baseTex: { img: { name: `plate_${testKind}`, image: plateArt(testKind) }, sampler: LINEAR_CLAMP } }
    });
    addStackMarker(cell, "plate", center, size, 2, {
      layers: [
        { id: "behind", uv0: FULL_UV, mat: { tex: { image: `plate:${behindKind}`, texCoord: 0 } } },
        { id: "test", uv0: FULL_UV, away, mat: { tex: { image: `plate:${testKind}`, texCoord: 0 }, doubleSided: ds } }
      ]
    });
  },
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const interp = interpOf(viewer);
    return markers.map((m) => simulateStack(m, resolveAlphaImage, interp));
  }
});
