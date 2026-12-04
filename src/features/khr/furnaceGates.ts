/**
 * Self-verifying ("gate") cells of KHR_materials_transmission / volume / diffuse_transmission, part 2 (ext.furnaceGates, group Material_FurnaceGates, `lighting: "furnace"`:
 * a uniform white environment, albedo-exact matte shading, light behind a plate equal to light in front of it).
 *
 * ext.materialGates already holds the gates for the transmission factor / texture / defaults. These add the behaviours that were still pairs. The trick that makes a
 * transmission effect show RED when wrong although light can only be multiplied by a tint on its way through:
 *
 *   a plate whose base colour is GREEN-DOMINANT but not pure (0.4, 1, 0.4) over a pure RED backdrop (1, 0, 0). An OPAQUE plate shows its base colour (green); a
 *   plate that wrongly transmits shows backdrop x base = (0.4, 0, 0) (red). Conversely a transmissive plate over a backdrop (0.8, 0.25, 0) with an attenuating
 *   volume (0.02, 1, 0.02) shows green exactly when the volume absorbs, and the orange backdrop (red) when it does not.
 *
 *   tx-tint          clear plate, baseColor (0, 1, 0), transmission 1 over (0.8, 0.2, 0): the backdrop is TINTED by baseColor (a viewer that does not tint shows the orange).
 *   tx-blur          roughness 1 transmission over a green backdrop with a thin RED stripe: the blur removes the stripe (sample points on it), a sharp viewer shows it.
 *   vol-*            Beer-Lambert: thickness 0.4, attenuationDistance 0.4, attenuationColor (0.02, 1, 0.02) => T = (0.02, 1, 0.02): the orange backdrop turns green.
 *                    Mutants drop the extension / thickness / distance / colour / read the thickness texture from the wrong channel or UV set.
 *   vol-no-trans     a volume WITHOUT a transmission extension does not transmit (l.41, l.90): the plate stays opaque and green.
 *   dt-*             diffuse transmission: a RED base with a GREEN transmitted colour reads green when the factor is 1 (reflection energy moved to transmission), the same plate
 *                    with factor 0 (explicit, or texture alpha 0) stays the base colour; colour factor x texture, factor x alpha, texCoord.
 *   dt-over-trans    both extensions: transmission overrides (README l.338), the backdrop shows clear.
 * Mutants are JSON rewrites of the swatch material (named "test").
 */
import type { CellBuilder } from "../../cell/cell";
import { addMaterialQuad } from "../../cell/materialQuad";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "../types";
import { addBackdrop, addSphere, dq, dropExtension, dropProperty, ignoreTexCoord, mapTexture, matSpec, mutants, PLATE, setProperty, slot, texUse, Y0, type Mat, type MutantDef } from "./common";

const TR = "KHR_materials_transmission";
const VOL = "KHR_materials_volume";
const DT = "KHR_materials_diffuse_transmission";
const IOR = "KHR_materials_ior";
const SP = "KHR_materials_specular";
type V3 = [number, number, number];
type RGBA = [number, number, number, number];

interface Backdrop { name: string; center: [number, number]; size: [number, number]; rgb: V3 }
interface Gate {
  mat: Mat;
  backdrops: Backdrop[];
  shape?: "plate" | "sphere";
  /** Uniform node scale of the plate (the quad is drawn PLATE / scale wide, so it looks the same). */
  scale?: number;
  /** Marker (centre offset from the swatch centre, size): default the whole plate. */
  marker?: { off?: [number, number]; size: [number, number]; points?: { s: number; t: number }[] };
  covers: string[];
  muts: string[];
}

const CLEAR: NonNullable<Mat["base"]> = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 };
const rough = (baseColorFactor: [number, number, number, number]): NonNullable<Mat["base"]> => ({ baseColorFactor, metallicFactor: 0, roughnessFactor: 1 });
const ORANGE: V3 = [0.8, 0.25, 0];
const full = (rgb: V3, size = 0.4): Backdrop[] => [{ name: "backdrop", center: [0, Y0], size: [size, size], rgb }];
const c = (ext: string, ...ids: string[]): string[] => ids.map((i) => `${ext}/${i}`);

const gates: Record<string, Gate> = {};
const add = (id: string, g: Omit<Gate, "covers" | "muts">, covers: string[], muts: string[]): void => { gates[id] = { ...g, covers, muts }; };

/* ---- transmission */
add("tx-tint", { mat: { base: { ...CLEAR, baseColorFactor: [0, 1, 0, 1] }, ext: { [TR]: { transmissionFactor: 1 } } }, backdrops: full([0.8, 0.2, 0]) }, c(TR, "behaviour.base-color-tints-transmitted-light"), ["tx-base-ignored"]);
/** The red stripe (0.012 wide, ~5 px) sits on the plate's axis behind the plate only (so a correct, blurred view shows no red anywhere); the roughness blurs it into the green around. */
add("tx-blur", {
  mat: { base: { ...CLEAR, roughnessFactor: 1 }, ext: { [TR]: { transmissionFactor: 1 } } },
  backdrops: [{ name: "backdrop", center: [0, Y0], size: [1, 1], rgb: [0, 0.35, 0.06] }, { name: "stripe", center: [0, Y0], size: [0.02, 0.38], rgb: [0.9, 0.02, 0.02] }],
  marker: { size: [PLATE, PLATE], points: [{ s: 0.5, t: 0.2 }, { s: 0.5, t: 0.4 }, { s: 0.5, t: 0.6 }, { s: 0.5, t: 0.8 }] }
}, c(TR, "behaviour.roughness-blurs-transmission"), ["tx-sharp"]);

/* ---- volume: orange backdrop, absorber (0.02, 1, 0.02) over thickness == distance */
const noFloor = (m: Mat): Mat => ({ ...m, ext: { ...m.ext, [SP]: { specularFactor: 0 } } });
const ABS = { thicknessFactor: 0.4, attenuationDistance: 0.4, attenuationColor: [0.02, 1, 0.02] };
const volMat = (v: Record<string, unknown>): Mat => ({ base: CLEAR, ext: { [TR]: { transmissionFactor: 1 }, [VOL]: v } });
add("vol-beer", { mat: volMat(ABS), backdrops: full(ORANGE) }, c(VOL, "behaviour.attenuation-beer-lambert", "attenuationColor", "attenuationDistance", "thicknessFactor"), ["vol-ext-dropped", "vol-thickness-dropped", "vol-distance-dropped", "vol-color-dropped"]);
add("vol-thick-tex", { mat: volMat({ ...ABS, thicknessFactor: 0.4, thicknessTexture: slot("vol_g_full", [0, 255, 0, 255], [0, 255, 0, 255]) }), backdrops: full(ORANGE) }, c(VOL, "thicknessTexture", "behaviour.thickness-factor-times-texture-g"), ["vol-tex-reads-r"]);
add("vol-thick-uv1", { mat: volMat({ ...ABS, thicknessFactor: 0.4, thicknessTexture: slot("vol_g_uv1", [255, 0, 255, 255], [0, 255, 0, 255], 1) }), backdrops: full(ORANGE) }, c(VOL, "thicknessTexture"), ["vol-texcoord-ignored"]);
/**
 * Window gate: the absorber kills G only (attenuationColor (1, 0.0005, 1), distance 1) over a backdrop (0.2, 1, 0), thickness = factor 1 x texture G (18/255 = 0.07).
 * Exponent 0.07: G keeps 0.59. A viewer that ignores the texture (thickness 1) or reads another channel (G 0 of a decoy, R 255) divides by the whole 0.001: G vanishes, the red survives.
 */
const WIN = { thicknessFactor: 1, attenuationDistance: 1, attenuationColor: [1, 0.0005, 1] };
add("vol-thick-window", { mat: noFloor(volMat({ ...WIN, thicknessTexture: slot("vol_g_low", [255, 18, 255, 255], [255, 18, 255, 255]) })), backdrops: full([0.2, 1, 0]) }, c(VOL, "thicknessTexture", "behaviour.thickness-factor-times-texture-g"), ["vol-tex-ignored", "vol-tex-reads-r"]);
add("vol-thick-window-factor", { mat: noFloor(volMat({ ...WIN, thicknessFactor: dq(18), thicknessTexture: slot("vol_g_full2", [255, 255, 255, 255], [255, 255, 255, 255]) })), backdrops: full([0.2, 1, 0]) }, c(VOL, "thicknessFactor", "behaviour.thickness-factor-times-texture-g"), ["vol-factor-ignored"]);
/** Base colour tints once at the boundary, absorption accrues along the path: R is killed by the base colour (0.03, 1, 1), B by the absorber (1, 1, 0.03) over a backdrop (1, 0.3, 0.8). Without the base tint R survives (red). */
add("vol-base-absorb", { mat: noFloor({ base: { ...CLEAR, baseColorFactor: [0.03, 1, 1, 1] }, ext: { [TR]: { transmissionFactor: 1 }, [VOL]: { thicknessFactor: 0.4, attenuationDistance: 0.4, attenuationColor: [1, 1, 0.03] } } }), backdrops: full([1, 0.3, 0.8]) }, c(VOL, "behaviour.base-color-vs-absorption"), ["vol-base-ignored"]);
/**
 * Thickness is in MESH space and scaled by the node (l.112): the plate is 0.43 / 16 wide on a node of scale 16, mesh thickness 0.025 = 0.4 in the world, so the exponent t / d is 1 and
 * the red (attenuationColor 0.03) is gone; a viewer that ignores the node scale reads exponent 1/16: red keeps 0.03^(1/16) = 0.8.
 */
add("vol-thick-scale", { mat: noFloor({ base: CLEAR, ext: { [TR]: { transmissionFactor: 1 }, [VOL]: { thicknessFactor: 0.025, attenuationDistance: 0.4, attenuationColor: [0.03, 1, 1] } } }), scale: 16, backdrops: full([1, 0.2, 0]) }, c(VOL, "behaviour.thickness-in-mesh-space"), ["vol-scale-ignored"]);
/** A volume without transmission: nothing enters the surface, the opaque pale-green plate hides the pure red backdrop (a transmitting plate shows backdrop x base = dark red). */
add("vol-no-trans", { mat: { base: { ...CLEAR, baseColorFactor: [0.4, 1, 0.4, 1] }, ext: { [VOL]: { thicknessFactor: 0.4 } } }, backdrops: full([1, 0, 0]) }, c(VOL, "behaviour.needs-transmission-to-take-effect"), ["vol-implies-transmission"]);
/* ---- diffuse transmission: red base, green transmitted colour (present); green base, red transmitted colour (absent) */
const dtMat = (base: V3, dt: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}): Mat => ({ base: rough([base[0], base[1], base[2], 1]), ext: { [DT]: dt, ...extra } });
const RED_BASE: V3 = [1, 0, 0], GREEN_BASE: V3 = [0, 1, 0];
add("dt-on", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0, 1, 0] }), backdrops: [] }, c(DT, "diffuseTransmissionFactor", "behaviour.energy-moved-from-diffuse-reflection"), ["dt-ext-dropped", "dt-factor-zero"]);
add("dt-off", { mat: dtMat(GREEN_BASE, { diffuseTransmissionFactor: 0, diffuseTransmissionColorFactor: [1, 0, 0] }), backdrops: [] }, c(DT, "diffuseTransmissionFactor", "behaviour.energy-moved-from-diffuse-reflection"), ["dt-factor-one"]);
add("dt-tex-a", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0, 1, 0], diffuseTransmissionTexture: slot("dt_a_full", [0, 0, 0, 255], [0, 0, 0, 255]) }), backdrops: [] }, c(DT, "diffuseTransmissionTexture", "behaviour.factor-times-texture-alpha"), ["dt-tex-reads-r"]);
add("dt-tex-a0", { mat: dtMat(GREEN_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 0, 0], diffuseTransmissionTexture: slot("dt_a_zero", [255, 255, 255, 0], [255, 255, 255, 0]) }), backdrops: [] }, c(DT, "diffuseTransmissionTexture", "behaviour.factor-times-texture-alpha"), ["dt-tex-ignored", "dt-tex-reads-r"]);
add("dt-tex-uv1", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0, 1, 0], diffuseTransmissionTexture: slot("dt_a_uv1", [255, 255, 255, 0], [0, 0, 0, 255], 1) }), backdrops: [] }, c(DT, "diffuseTransmissionTexture"), ["dt-texcoord-ignored"]);
add("dt-factor-tex", { mat: dtMat(GREEN_BASE, { diffuseTransmissionFactor: 0, diffuseTransmissionColorFactor: [1, 0, 0], diffuseTransmissionTexture: slot("dt_a_one", [0, 0, 0, 255], [0, 0, 0, 255]) }), backdrops: [] }, c(DT, "diffuseTransmissionFactor", "behaviour.factor-times-texture-alpha"), ["dt-factor-one"]);
add("dt-color-a", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 0.2, 0], diffuseTransmissionColorTexture: slot("dt_col_a", [0, 255, 255, 255], [0, 255, 255, 255]) }), backdrops: [] }, c(DT, "diffuseTransmissionColorTexture"), ["dt-colortex-ignored"]);
add("dt-color-b", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [0, 1, 0], diffuseTransmissionColorTexture: slot("dt_col_b", [255, 149, 0, 255], [255, 149, 0, 255]) }), backdrops: [] }, c(DT, "diffuseTransmissionColorTexture"), ["dt-colortex-factor-ignored"]);
add("dt-color-uv1", { mat: dtMat(RED_BASE, { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 1, 1], diffuseTransmissionColorTexture: slot("dt_col_uv1", [255, 149, 0, 255], [0, 255, 0, 255], 1) }), backdrops: [] }, c(DT, "diffuseTransmissionColorTexture"), ["dt-colortex-texcoord-ignored"]);
/**
 * Fractions (README l.84: the factor is the SHARE of the non-specularly reflected light that is transmitted instead): a dark red base (0.25) with a green transmitted colour at factor 0.5 reads
 * green (0.5 x green 1 over 0.5 x 0.25 red); a viewer that never transmits a fractional share shows the red base. The converse: a dark green base (0.5) with a red transmitted colour at factor
 * 0.05 stays green (0.05 red against 0.475 green); a viewer that rounds any factor up to a full transmission shows the red.
 */
add("dt-half", { mat: dtMat([0.25, 0, 0], { diffuseTransmissionFactor: 0.5, diffuseTransmissionColorFactor: [0, 1, 0] }), backdrops: [] }, c(DT, "diffuseTransmissionFactor", "behaviour.factor-fraction-of-nonspecular"), ["dt-ext-dropped", "dt-factor-zero"]);
add("dt-low", { mat: dtMat([0, 0.5, 0], { diffuseTransmissionFactor: 0.05, diffuseTransmissionColorFactor: [1, 0, 0] }), backdrops: [] }, c(DT, "diffuseTransmissionFactor", "behaviour.factor-fraction-of-nonspecular"), ["dt-factor-one"]);
/**
 * With KHR_materials_volume the diffuse BTDF describes the crossing of the boundary and the volume transports the light inside (README l.386): the diffusely transmitted light is absorbed by
 * the medium. Black base, transmitted colour (1, 0.3, 0), absorber (0.05, 1, 1) with thickness == distance: (0.05, 0.3, 0) is green; a volume that is ignored leaves (1, 0.3, 0): red. No KHR_materials_transmission.
 */
add("dt-volume", { mat: noFloor(dtMat([0, 0, 0], { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 0.3, 0] }, { [VOL]: { thicknessFactor: 0.4, attenuationDistance: 0.4, attenuationColor: [0.05, 1, 1] } })), backdrops: [] }, c(DT, "behaviour.volume-boundary-translucency"), ["vol-ext-dropped", "vol-thickness-dropped", "vol-distance-dropped", "vol-color-dropped"]);
/** Both extensions: transmission overrides (README l.338): the green backdrop shows clear; a viewer that also runs the diffuse lobe adds the red transmitted colour. */
add("dt-over-trans", { mat: { base: CLEAR, ext: { [TR]: { transmissionFactor: 1 }, [DT]: { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: [1, 0, 0] } } }, backdrops: full([0, 0.35, 0.06]) }, c(DT, "behaviour.transmission-overrides"), ["dt-trans-dropped"]);

/**
 * Fraction (README of KHR_materials_transmission: transmissionFactor is the share of the non-specularly reflected light that is transmitted): green base (0.3, 1, 0.3), red backdrop, factor 0.1:
 * 90 % of the light is reflected diffusely by the green base, 10 % shows the backdrop through it (red x green base = dark red): the plate stays green. A viewer that transmits any non-zero factor
 * completely shows base x backdrop = dark red.
 */
add("tx-low", { mat: { base: { ...CLEAR, baseColorFactor: [0.3, 1, 0.3, 1] }, ext: { [TR]: { transmissionFactor: 0.1 } } }, backdrops: full([1, 0, 0]) }, c(TR, "behaviour.fraction-of-non-specular-light"), ["tx-factor-one"]);

/* ------------------------------------------------------------------ mutants */
const testMat = (fn: (m: any, j: GltfJson) => void) => (j: GltfJson): void => { for (const m of j.materials ?? []) if (m.name === "test") fn(m, j); }; // eslint-disable-line @typescript-eslint/no-explicit-any
const addExt = (name: string, value: Record<string, unknown>) => testMat((m, j) => {
  (m.extensions ??= {})[name] = value;
  const used = (j.extensionsUsed ??= []) as string[];
  if (!used.includes(name)) used.push(name);
});
const readR = (t: RGBA): RGBA => [t[0], t[0], t[0], t[3]];
const alphaFromR = (t: RGBA): RGBA => [t[0], t[1], t[2], t[0]];
const M: Record<string, { description: string; rewrite: (j: GltfJson, p: Params) => void }> = {
  "tx-base-ignored": { description: "baseColor does not tint the transmitted light (white)", rewrite: testMat((m) => { m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1]; }) },
  "tx-factor-one": { description: "a fractional transmissionFactor is rounded up to a full transmission", rewrite: setProperty(TR, "transmissionFactor", 1) },
  "tx-sharp": { description: "transmission roughness ignored (a sharp view of the backdrop)", rewrite: testMat((m) => { m.pbrMetallicRoughness.roughnessFactor = 0; }) },
  "vol-ext-dropped": { description: "KHR_materials_volume ignored (no absorption)", rewrite: dropExtension(VOL) },
  "vol-thickness-dropped": { description: "thicknessFactor ignored (default 0: thin-walled, no absorption)", rewrite: dropProperty(VOL, "thicknessFactor") },
  "vol-distance-dropped": { description: "attenuationDistance ignored (default +infinity: no absorption)", rewrite: dropProperty(VOL, "attenuationDistance") },
  "vol-color-dropped": { description: "attenuationColor ignored (default white: no absorption)", rewrite: dropProperty(VOL, "attenuationColor") },
  "vol-tex-reads-r": { description: "thicknessTexture read from the R channel instead of G", rewrite: mapTexture(VOL, "thicknessTexture", readR) },
  "vol-tex-ignored": { description: "thicknessTexture ignored (thickness = factor)", rewrite: dropProperty(VOL, "thicknessTexture") },
  "vol-texcoord-ignored": { description: "thicknessTexture.texCoord ignored (TEXCOORD_0: the decoy texel)", rewrite: ignoreTexCoord(VOL, "thicknessTexture") },
  "vol-factor-ignored": { description: "thicknessFactor ignored (thickness = texture alone)", rewrite: setProperty(VOL, "thicknessFactor", 1) },
  "vol-base-ignored": { description: "baseColor does not tint the transmitted light next to a volume (absorption only)", rewrite: testMat((m) => { m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1]; }) },
  "vol-scale-ignored": { description: "the node scale does not reach the thickness (exponent 1/16: attenuationDistance x 16)", rewrite: testMat((m) => { m.extensions[VOL].attenuationDistance *= 16; }) },
  "vol-implies-transmission": { description: "a volume alone lets light through (as if transmission 1)", rewrite: addExt(TR, { transmissionFactor: 1 }) },
  "dt-ext-dropped": { description: "KHR_materials_diffuse_transmission ignored", rewrite: dropExtension(DT) },
  "dt-factor-zero": { description: "diffuseTransmissionFactor read as 0", rewrite: setProperty(DT, "diffuseTransmissionFactor", 0) },
  "dt-factor-one": { description: "diffuseTransmissionFactor 0 ignored (treated as 1)", rewrite: setProperty(DT, "diffuseTransmissionFactor", 1) },
  "dt-tex-reads-r": { description: "diffuseTransmissionTexture read from R instead of alpha", rewrite: mapTexture(DT, "diffuseTransmissionTexture", alphaFromR) },
  "dt-tex-ignored": { description: "diffuseTransmissionTexture ignored", rewrite: dropProperty(DT, "diffuseTransmissionTexture") },
  "dt-texcoord-ignored": { description: "diffuseTransmissionTexture.texCoord ignored", rewrite: ignoreTexCoord(DT, "diffuseTransmissionTexture") },
  "dt-colortex-ignored": { description: "diffuseTransmissionColorTexture ignored (the factor alone)", rewrite: dropProperty(DT, "diffuseTransmissionColorTexture") },
  "dt-colortex-factor-ignored": { description: "diffuseTransmissionColorFactor ignored (the texture alone)", rewrite: dropProperty(DT, "diffuseTransmissionColorFactor") },
  "dt-colortex-texcoord-ignored": { description: "diffuseTransmissionColorTexture.texCoord ignored", rewrite: ignoreTexCoord(DT, "diffuseTransmissionColorTexture") },
  "dt-trans-dropped": { description: "KHR_materials_transmission ignored next to diffuse transmission (only the diffuse lobe runs)", rewrite: dropExtension(TR) }
};

const ids = Object.keys(gates);
const gatesUsing = (m: string): string[] => ids.filter((g) => gates[g].muts.includes(m));
for (const m of Object.keys(M)) if (!gatesUsing(m).length) throw new Error(`furnaceGates: unused mutant ${m}`);
for (const g of ids) for (const m of gates[g].muts) if (!M[m]) throw new Error(`furnaceGates: gate ${g} uses unknown mutant ${m}`);
const defs: MutantDef[] = Object.keys(M).map((m) => ({
  id: m, description: M[m].description, rewrite: M[m].rewrite,
  covers: [...new Set(gatesUsing(m).flatMap((g) => gates[g].covers))],
  appliesTo: (p: Params) => gates[String(p.gate)].muts.includes(m)
}));
const coverIds = [...new Set(ids.flatMap((g) => gates[g].covers))];
const coverWhere: NonNullable<FeatureModule["coverWhere"]> = {};
for (const id of coverIds) coverWhere[id] = { gate: ids.filter((g) => gates[g].covers.includes(id)) };

function build(p: Params, cell: CellBuilder): void {
  const g = gates[String(p.gate)];
  for (const b of g.backdrops) addBackdrop(cell, b.name, b.center, b.size, b.rgb, b.name === "stripe" ? 2 : 1);
  const spec = matSpec("test", g.mat);
  if (g.shape === "sphere") addSphere(cell, "test", 0, spec);
  else {
    const use = texUse(spec.extensions);
    const k = g.scale ?? 1;
    const node = addMaterialQuad(cell, {
      name: "test", center: [0, Y0], size: [PLATE / k, PLATE / k], layer: 3, material: spec,
      ...(use.any ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 0.4] as [number, number] } } : {}),
      ...(use.uv1 ? { uv1: { u: [0.55, 0.95] as [number, number], v: [0, 0.4] as [number, number] } } : {})
    });
    if (k !== 1) cell.scene.doc.json.nodes[node].scale = [k, k, k];
  }
  const mk = g.marker ?? { size: [PLATE, PLATE] as [number, number] };
  const centre: [number, number] = [(mk.off?.[0] ?? 0), Y0 + (mk.off?.[1] ?? 0)];
  cell.addMarker({ id: "gate", oracle: "reveal", box: cell.boxOf(centre, mk.size, g.shape === "sphere" ? 3 : 3), expected: "green", ...(mk.points ? { samplePoints: mk.points } : {}) });
}

export const furnaceGates: FeatureModule = registerFeature({
  id: "ext.furnaceGates",
  group: "Material_FurnaceGates",
  summary: "Self-verifying cells of KHR_materials_transmission / volume / diffuse_transmission under the uniform white environment: base-colour tint, roughness blur, Beer-Lambert absorption, thickness texture, a volume without transmission, diffuse transmission factor / textures / colour, transmission overriding it.",
  axes: [{ name: "gate", values: ids }],
  oracle: "reveal",
  sheet: false,
  lighting: "furnace",
  minVersion: "2.0",
  extensionsUsed: [TR, VOL, DT, SP],
  covers: coverIds,
  coverWhere,
  mutants: mutants(defs) as Mutant[],
  build
});
