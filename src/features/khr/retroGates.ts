/**
 * Self-verifying ("gate") cells of KHR_materials_retroreflection (ext.retroGates, group Material_RetroGates, staging `asset`). The pair module ext.retroreflection
 * compares swatches with core renders (comparePair, weak); a gate has ONE plate and ONE reveal marker that is GREEN when the extension is read as specified and RED
 * when a mutant shows a wrong reading. Spec: gltf/extensions/2.0/Khronos/KHR_materials_retroreflection/README.md
 *   l.25-33   V_retro = 2 N (V.N) - V replaces V in the metal and dielectric BRDFs; weight w blends linearly (0 = regular, 1 = retro)
 *   l.73-88   w = retroreflectionFactor (default 0) x retroreflectionTexture.r
 *   l.96-108  metal_brdf_blended / dielectric_brdf_blended = mix(brdf, brdf_retro, w), material = mix(dielectric_blended, metal_blended, metallic)
 *   l.114-118 H and the Fresnel terms use V_retro
 *   l.126     applied AFTER KHR_materials_anisotropy / iridescence / specular replaced the BRDFs
 *
 * Physics of the gate: the plate faces the camera but its SHADING normal is bent TILT degrees away. One directional light sits at the camera (a headlight, L = V,
 * gateKit addLights default +Z). The regular GGX lobe sees N.H = cos(TILT) = 0.64 and is ~4e-3 of its peak: nothing. The retro lobe sees H = normalize(L + V_retro) =
 * normalize(2 N (N.V)) = N for EVERY normal, i.e. the specular PEAK (D = 81 at roughness 0.25), so a viewer that reads the extension gets a bright highlight while core
 * PBR gets none. The highlight is made a colour verdict with the gateKit patterns (src/features/khr/gateKit.ts):
 *   PRESENT gate  dim RED emissive bed + GREEN headlight: the retro lobe adds green on top (green plate), a viewer that misses it leaves the red bed (red plate)
 *   ABSENT gate   dim GREEN emissive bed + RED headlight: the right reading adds nothing (green plate), a viewer that retro-reflects anyway adds a red highlight (red plate)
 * Gates: full weight (dielectric and metal), default (absent factor = 0), factor 0, fractional weights (0.5 must still show the lobe, 0.05 must not: a viewer that
 * treats any w > 0 as 1, or only w = 1 as retro, is caught), texture R (R = 255 / G = 0 and R = 0 / G = 255 so reading G is red either way), texCoord (UV0 texel decoy,
 * UV1 texel the value), factor 0 x texture R 1 (the product), and the lobe acting on a BRDF KHR_materials_specular replaced (specularFactor 0; specularColorFactor (0,1,0) x specularFactor 0.3: no red Fresnel).
 * Mutants are JSON rewrites of the broken reading (extension dropped, factor read as 0 / 1, default read as 1, texture channel / texCoord / texture ignored, retro
 * applied to one BRDF only = the extension dropped on the other base, specular layer ignored). Engines without the extension (three.js, Babylon.js) show the regular
 * lobe: present gates stay red, absent gates are green, and every mutant that removes the extension is indistinguishable (expected-failures.json).
 */
import type { CellBuilder } from "../../cell/cell";
import { addMaterialQuad } from "../../cell/materialQuad";
import type { RGBA } from "../../raster/image";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { dropExtension, dropProperty, ignoreTexCoord, mapTexture, matSpec, mutants, PLATE, setProperty, slot, texUse, Y0, type Mat, type MutantDef } from "./common";
import { addGateMarker, addLights, GREEN_BED, GREEN_LIGHT, RED_BED, RED_LIGHT, unlitDecor, type LightSpec } from "./gateKit";

const RR = "KHR_materials_retroreflection";
const SP = "KHR_materials_specular";

type V3 = [number, number, number];
const TILT = 50;
/** Shading normal bent TILT degrees away from the camera toward (0.6, 0.8): both components non-zero. */
const NORMAL: V3 = ((): V3 => {
  const s = Math.sin((TILT * Math.PI) / 180), c = Math.cos((TILT * Math.PI) / 180);
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return [r(s * 0.6), r(s * 0.8), r(c)];
})();

interface Gate {
  mat: Mat;
  lights: LightSpec[];
  covers: string[];
  muts: string[];
}
const ROUGH = 0.25;
/** Black dielectric: its F0 0.04 lobe is the thing the retro lobe acts on. */
const dielectric = (bed: V3): NonNullable<Mat["base"]> => ({ baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: ROUGH, emissiveFactor: bed });
/** White metal: F0 = 1 (needs far less light). */
const metal = (bed: V3): NonNullable<Mat["base"]> => ({ baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: ROUGH, emissiveFactor: bed });

/** Headlight illuminances (lux): the retro peak of the dielectric at TILT is ~1.4 per lux (F 0.046 x D 81 x Vis 0.6 x N.L 0.64), of the white metal ~30 per lux. */
const LUX = { dielectric: 0.5, partial: 1, metal: 0.02 };
const head = (color: V3, lux: number): LightSpec[] => [{ color, lux }];
const present = (base: NonNullable<Mat["base"]>, ext: Mat["ext"], lux: number): Pick<Gate, "mat" | "lights"> => ({ mat: { base, ...(ext ? { ext } : {}) }, lights: head(GREEN_LIGHT, lux) });
const absent = (base: NonNullable<Mat["base"]>, ext: Mat["ext"], lux: number): Pick<Gate, "mat" | "lights"> => ({ mat: { base, ...(ext ? { ext } : {}) }, lights: head(RED_LIGHT, lux) });

const gates: Record<string, Gate> = {};
const add = (id: string, g: Pick<Gate, "mat" | "lights">, covers: string[], muts: string[]): void => { gates[id] = { ...g, covers, muts }; };
const c = (...ids: string[]): string[] => ids.map((i) => `${RR}/${i}`);

/* ---- weight: factor / default / zero / fractional */
add("full", present(dielectric(RED_BED), { [RR]: { retroreflectionFactor: 1 } }, LUX.dielectric), c("retroreflectionFactor", "behaviour.view-reflected-about-normal"), ["drop-ext", "factor-zero"]);
add("full-metal", present(metal(RED_BED), { [RR]: { retroreflectionFactor: 1 } }, LUX.metal), c("retroreflectionFactor", "behaviour.view-reflected-about-normal", "behaviour.weight-blends-brdfs"), ["drop-ext"]);
add("zero", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 0 } }, LUX.dielectric), c("retroreflectionFactor", "behaviour.weight-blends-brdfs"), ["factor-one"]);
add("zero-metal", absent(metal(GREEN_BED), { [RR]: { retroreflectionFactor: 0 } }, LUX.metal), c("retroreflectionFactor", "behaviour.weight-blends-brdfs"), ["factor-one"]);
add("default", absent(dielectric(GREEN_BED), { [RR]: {} }, LUX.dielectric), c("retroreflectionFactor"), ["default-one"]);
add("half", present(dielectric(RED_BED), { [RR]: { retroreflectionFactor: 0.5 } }, LUX.partial), c("retroreflectionFactor", "behaviour.weight-blends-brdfs"), ["factor-zero", "drop-ext"]);
add("low", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 0.05 } }, LUX.dielectric), c("retroreflectionFactor", "behaviour.weight-blends-brdfs"), ["factor-one"]);

/* ---- retroreflectionTexture: R channel x factor, texCoord */
add("tex-r", present(dielectric(RED_BED), { [RR]: { retroreflectionFactor: 1, retroreflectionTexture: slot("rr_r_full", [255, 0, 0, 255], [255, 0, 0, 255]) } }, LUX.dielectric), c("retroreflectionTexture", "behaviour.factor-times-texture-r"), ["tex-reads-g", "drop-ext"]);
add("tex-r0", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 1, retroreflectionTexture: slot("rr_r_zero", [0, 255, 255, 255], [0, 255, 255, 255]) } }, LUX.dielectric), c("retroreflectionTexture", "behaviour.factor-times-texture-r"), ["tex-ignored", "tex-reads-g"]);
add("tex-uv1", present(dielectric(RED_BED), { [RR]: { retroreflectionFactor: 1, retroreflectionTexture: slot("rr_uv1", [0, 255, 255, 255], [255, 0, 0, 255], 1) } }, LUX.dielectric), c("retroreflectionTexture"), ["tex-texcoord-ignored"]);
add("factor0-tex", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 0, retroreflectionTexture: slot("rr_r_one", [255, 255, 255, 255], [255, 255, 255, 255]) } }, LUX.dielectric), c("retroreflectionTexture", "behaviour.factor-times-texture-r"), ["factor-one"]);
add("half-tex", present(dielectric(RED_BED), { [RR]: { retroreflectionFactor: 1, retroreflectionTexture: slot("rr_r_half", [128, 0, 0, 255], [128, 0, 0, 255]) } }, LUX.partial), c("retroreflectionTexture", "behaviour.factor-times-texture-r", "behaviour.weight-blends-brdfs"), ["tex-ignored-zero", "tex-reads-g"]);

/* ---- applied after the BRDF-replacing extensions: KHR_materials_specular */
add("after-specular-zero", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 1 }, [SP]: { specularFactor: 0 } }, LUX.dielectric), c("behaviour.applied-after-other-brdf-extensions"), ["specular-dropped"]);
/** Coloured F0 / F90: specularColorFactor (0,1,0) and specularFactor 0.3 leave the RED Fresnel of the retro lobe at 0.0017 (0.046 for the unmodified BRDF): a viewer that retro-reflects the unmodified BRDF shows a red highlight. */
add("after-specular-colour", absent(dielectric(GREEN_BED), { [RR]: { retroreflectionFactor: 1 }, [SP]: { specularFactor: 0.3, specularColorFactor: [0, 1, 0] } }, LUX.dielectric), c("behaviour.applied-after-other-brdf-extensions"), ["specular-dropped"]);

/* ------------------------------------------------------------------ mutants (JSON rewrites of the broken reading) */
const testMat = (fn: (m: any, j: GltfJson) => void) => (j: GltfJson): void => { for (const m of j.materials ?? []) if (m.name === "test") fn(m, j); }; // eslint-disable-line @typescript-eslint/no-explicit-any
const readG = (t: RGBA): RGBA => [t[1], t[1], t[1], t[3]];
const M: Record<string, { description: string; rewrite: (j: GltfJson, p: Params) => void }> = {
  "drop-ext": { description: "KHR_materials_retroreflection ignored (regular BRDF; for the metal and the dielectric gate it is the retro lobe missing on that base)", rewrite: dropExtension(RR) },
  "factor-zero": { description: "retroreflectionFactor read as 0 (weight never reaches the retro lobe)", rewrite: setProperty(RR, "retroreflectionFactor", 0) },
  "factor-one": { description: "retroreflectionFactor ignored / rounded up (every present extension is weight 1)", rewrite: setProperty(RR, "retroreflectionFactor", 1) },
  "default-one": { description: "a missing retroreflectionFactor is read as 1 instead of the default 0", rewrite: setProperty(RR, "retroreflectionFactor", 1) },
  "tex-reads-g": { description: "retroreflectionTexture read from the G channel instead of R", rewrite: mapTexture(RR, "retroreflectionTexture", readG) },
  "tex-ignored": { description: "retroreflectionTexture ignored (w = retroreflectionFactor)", rewrite: dropProperty(RR, "retroreflectionTexture") },
  "tex-ignored-zero": { description: "retroreflectionTexture ignored and the weight read as 0 (a fractional texture value never reaches the retro lobe)", rewrite: testMat((m) => { m.extensions[RR].retroreflectionFactor = 0; }) },
  "tex-texcoord-ignored": { description: "retroreflectionTexture.texCoord ignored (TEXCOORD_0: the decoy texel)", rewrite: ignoreTexCoord(RR, "retroreflectionTexture") },
  "specular-dropped": { description: "the retro lobe is applied to the unmodified dielectric BRDF: KHR_materials_specular is ignored", rewrite: dropExtension(SP) }
};

const ids = Object.keys(gates);
const gatesUsing = (mut: string): string[] => ids.filter((g) => gates[g].muts.includes(mut));
const defs: MutantDef[] = Object.keys(M)
  .filter((m) => gatesUsing(m).length > 0)
  .map((m) => ({
    id: m, description: M[m].description, rewrite: M[m].rewrite,
    covers: [...new Set(gatesUsing(m).flatMap((g) => gates[g].covers))],
    appliesTo: (p: Params) => gates[String(p.gate)].muts.includes(m)
  }));
const unused = Object.keys(M).filter((m) => gatesUsing(m).length === 0);
if (unused.length) throw new Error(`retroGates: unused mutants ${unused.join(", ")}`);
for (const g of ids) for (const m of gates[g].muts) if (!M[m]) throw new Error(`retroGates: gate ${g} uses unknown mutant ${m}`);

const coverIds = [...new Set(ids.flatMap((g) => gates[g].covers))];
const coverWhere: NonNullable<FeatureModule["coverWhere"]> = {};
for (const id of coverIds) coverWhere[id] = { gate: ids.filter((g) => gates[g].covers.includes(id)) };

function build(p: Params, cell: CellBuilder): void {
  const g = gates[String(p.gate)];
  const spec = matSpec("test", g.mat);
  const use = texUse(spec.extensions);
  addMaterialQuad(cell, {
    name: "test", center: [0, Y0], size: [PLATE, PLATE], layer: 2, material: spec, normal: NORMAL,
    ...(use.any ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 0.4] as [number, number] } } : {}),
    ...(use.uv1 ? { uv1: { u: [0.55, 0.95] as [number, number], v: [0, 0.4] as [number, number] } } : {})
  });
  addLights(cell, g.lights);
  addGateMarker(cell);
}

export const retroGates: FeatureModule = registerFeature({
  id: "ext.retroGates",
  group: "Material_RetroGates",
  summary: "Self-verifying cells of KHR_materials_retroreflection: a plate whose shading normal is bent away from the camera under a headlight shows the specular peak only through the retro lobe (green when the weight / texture / BRDF stack is read as specified, red when read wrongly).",
  axes: [{ name: "gate", values: ids }],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  minVersion: "2.0",
  extensionsUsed: [RR, SP],
  covers: coverIds,
  coverWhere,
  coverNotes: {
    [`${RR}/behaviour.weight-blends-brdfs`]: "the endpoints and two fractions (0.5 must show the lobe, 0.05 must not) of both the dielectric and the metal BRDF: monotonic, not the exact linear blend (a boolean colour verdict cannot measure the slope)"
  },
  mutants: mutants(defs) as Mutant[],
  finalize: (_p, doc) => unlitDecor(doc),
  build
});
