/**
 * Self-verifying ("gate") cells of the KHR material extensions (ext.materialGates, group Material_Gates).
 *
 * The Material_* pair groups compare a test swatch with an equivalent reference swatch (comparePair / mustDiffer), which the coverage matrix
 * rates "weak". A gate has ONE swatch and ONE marker: under the uniform white "furnace" staging (radiance 1 in every direction, albedo-exact
 * matte shading; see src/oracle/env.ts) the swatch is GREEN exactly when the extension behaves as specified, and clearly not green when a viewer
 * reads it wrongly (the oracle is "reveal": the marker region must be mostly green). A wrong viewer shows white, a dark tint or the decoy
 * colour; the harness checks every mutant (a JSON rewrite of the broken reading) against it.
 *
 *   transmission    plate (white, roughness 0, transmission 1) over an opaque GREEN backdrop: the backdrop is revealed (white = opaque plate).
 *   transDefault    plate with a green base and an EMPTY KHR_materials_transmission over a RED backdrop: default factor 0, the plate stays opaque
 *                   and hides the red (a viewer reading the default as 1 shows the red through the green tint: black).
 *   transAlpha      transmissive plate tinted (1, 0.2, 1) with alphaMode MASK and alpha 0 over the green backdrop: the plate is discarded (coverage is
 *                   independent of transmission), the backdrop shows untinted (a viewer that ignores alpha shows the tinted, dark plate).
 *   transMetal      metallic green plate with transmission 1 over a RED backdrop: metals do not transmit (l.137-139), the plate reflects its green F0
 *                   (a viewer that lets metals transmit shows the red backdrop through the green tint: black).
 *   transTexture    transmissionTexture through TEXCOORD_1 (right texel R 255, G 0; left texel R 0, G 255): R of the right texel is 1 and the plate
 *                   reveals the backdrop (texCoord ignored reads the left texel R 0, a viewer reading G reads 0: both stay opaque white).
 *   transTexZero    green base, transmissionFactor 1 x transmissionTexture R 0 (G 255 decoy) over a RED backdrop: the product is 0, the plate stays opaque and
 *                   hides the red (a viewer that ignores the texture, or reads G, transmits and shows the red through the green tint: black).
 *   volumeThin      transmissive sphere with a volume of thickness 0 (thin-walled) and a strong magenta attenuationColor / short distance over the
 *                   green backdrop: no attenuation (a viewer reading the zero thickness as thick tints it magenta-dark).
 *   volumeDistance  the same with thickness 0.4 and NO attenuationDistance (default +infinity): no attenuation (a finite default tints it).
 *   dtColor         diffuse transmission 1 with a green diffuseTransmissionColorFactor over a grey base: in the uniform staging the plate is the
 *                   green colour (a viewer without the extension shows the grey base; one ignoring the colour factor shows white).
 * Mutants are JSON rewrites applied to the swatch material (named "test").
 */
import type { CellBuilder } from "../../cell/cell";
import { addMaterialQuad } from "../../cell/materialQuad";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { addBackdrop, addSphere, cover, dropExtension, dropProperty, ignoreTexCoord, mapTexture, matSpec, mutants, PLATE, setProperty, slot, Y0, type Mat, type MutantDef } from "./common";
import { BD } from "./transmission";

const TR = "KHR_materials_transmission";
const VOL = "KHR_materials_volume";
const DT = "KHR_materials_diffuse_transmission";
const GATES = ["transmission", "transDefault", "transAlpha", "transMetal", "transTexture", "transTexZero", "volumeThin", "volumeDistance", "dtColor"] as const;
type Gate = (typeof GATES)[number];

const GREEN: [number, number, number] = [0, 0.35, 0.06]; // an opaque matte plate of this albedo reads green (sRGB 0, 160, 70)
const RED: [number, number, number] = [0.75, 0.05, 0.05];
const CLEAR: Mat["base"] = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 };

interface Design {
  /** Opaque backdrop colour behind the swatch (smaller than the swatch so a red backdrop never shows at the border). */
  backdrop?: [number, number, number];
  shape: "plate" | "sphere";
  mat: Mat;
  /** Two-UV-set plate (transTexture). */
  uv1?: boolean;
}
const design = (g: Gate): Design => {
  switch (g) {
    case "transmission": return { backdrop: BD, shape: "plate", mat: { base: CLEAR, ext: { [TR]: { transmissionFactor: 1 } } } };
    case "transDefault": return { backdrop: RED, shape: "plate", mat: { base: { baseColorFactor: [...GREEN, 1], metallicFactor: 0, roughnessFactor: 0 }, ext: { [TR]: {} } } };
    case "transAlpha":
      return { backdrop: BD, shape: "plate", mat: { base: { ...CLEAR, baseColorFactor: [1, 0.2, 1, 0], alphaMode: "MASK", alphaCutoff: 0.5 }, ext: { [TR]: { transmissionFactor: 1 } } } };
    case "transMetal": return { backdrop: RED, shape: "plate", mat: { base: { baseColorFactor: [...GREEN, 1], metallicFactor: 1, roughnessFactor: 0 }, ext: { [TR]: { transmissionFactor: 1 } } } };
    case "transTexture":
      return { backdrop: BD, shape: "plate", uv1: true, mat: { base: CLEAR, ext: { [TR]: { transmissionFactor: 1, transmissionTexture: slot("gate_trans", [0, 255, 0, 255], [255, 0, 0, 255], 1) } } } };
    case "transTexZero":
      return { backdrop: RED, shape: "plate", uv1: false, mat: { base: { baseColorFactor: [...GREEN, 1], metallicFactor: 0, roughnessFactor: 0 }, ext: { [TR]: { transmissionFactor: 1, transmissionTexture: slot("gate_trans_zero", [0, 255, 0, 255], [0, 255, 0, 255]) } } } };
    case "volumeThin":
      return { backdrop: BD, shape: "sphere", mat: { base: CLEAR, ext: { [TR]: { transmissionFactor: 1 }, [VOL]: { thicknessFactor: 0, attenuationDistance: 0.05, attenuationColor: [1, 0.2, 1] } } } };
    case "volumeDistance":
      return { backdrop: BD, shape: "sphere", mat: { base: CLEAR, ext: { [TR]: { transmissionFactor: 1 }, [VOL]: { thicknessFactor: 0.4, attenuationColor: [1, 0.2, 1] } } } };
    case "dtColor":
      return { shape: "plate", mat: { base: { baseColorFactor: [0.7, 0.7, 0.7, 1], metallicFactor: 0, roughnessFactor: 1 }, ext: { [DT]: { diffuseTransmissionFactor: 1, diffuseTransmissionColorFactor: GREEN } } } };
  }
};

function build(p: Params, cell: CellBuilder): void {
  const d = design(p.gate as Gate);
  if (d.backdrop) addBackdrop(cell, "backdrop", [0, Y0], [0.4, 0.4], d.backdrop);
  const spec = matSpec("test", d.mat);
  if (d.shape === "sphere") addSphere(cell, "test", 0, spec);
  else
    addMaterialQuad(cell, {
      name: "test", center: [0, Y0], size: [PLATE, PLATE], layer: 2, material: spec,
      ...(d.uv1 === false ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 1] as [number, number] } } : {}),
      ...(d.uv1 ? { uv0: { u: [0.05, 0.45] as [number, number], v: [0, 1] as [number, number] }, uv1: { u: [0.55, 0.95] as [number, number], v: [0, 1] as [number, number] } } : {})
    });
  const size: [number, number] = d.shape === "sphere" ? [0.12, 0.12] : [PLATE, PLATE];
  cell.addMarker({ id: "gate", oracle: "reveal", box: cell.boxOf([0, Y0], size, 2), expected: "green" });
}

const only = (...g: Gate[]) => (p: Params): boolean => g.includes(p.gate as Gate);
const setTest = (fn: (m: GltfJson) => void) => (j: GltfJson): void => { for (const m of j.materials ?? []) if (m.name === "test") fn(m); };

const defs: MutantDef[] = [
  { id: "ignores-transmission", description: "KHR_materials_transmission ignored (opaque plate)", covers: cover(TR, "transmissionFactor"), rewrite: dropExtension(TR), appliesTo: only("transmission") },
  { id: "default-transmits", description: "an empty KHR_materials_transmission is read with factor 1 instead of the default 0", covers: [`${TR}/behaviour.default-zero-opaque`], rewrite: setProperty(TR, "transmissionFactor", 1), appliesTo: only("transDefault") },
  { id: "alpha-ignored-with-transmission", description: "alphaMode / alpha ignored on a transmissive material", covers: [`${TR}/behaviour.alpha-mode-independent`], rewrite: setTest((m) => { delete m.alphaMode; delete m.alphaCutoff; }), appliesTo: only("transAlpha") },
  { id: "metal-transmits", description: "a fully metallic surface still transmits", covers: [`${TR}/behaviour.metallic-blocks-transmission`], rewrite: setTest((m) => { m.pbrMetallicRoughness.metallicFactor = 0; }), appliesTo: only("transMetal") },
  { id: "ignores-transmissionTexture", description: "transmissionTexture ignored (the factor 1 alone transmits)", covers: [`${TR}/transmissionTexture`, `${TR}/behaviour.factor-times-texture-r`], rewrite: dropProperty(TR, "transmissionTexture"), appliesTo: only("transTexZero") },
  { id: "ignores-texCoord-transmission", description: "transmissionTexture.texCoord ignored (TEXCOORD_0: the left texel, R 0)", covers: [`${TR}/transmissionTexture`], rewrite: ignoreTexCoord(TR, "transmissionTexture"), appliesTo: only("transTexture") },
  { id: "transmission-reads-G", description: "transmissionTexture read from the G channel instead of R", covers: [`${TR}/transmissionTexture`, `${TR}/behaviour.factor-times-texture-r`], rewrite: mapTexture(TR, "transmissionTexture", (t) => [t[1], t[1], t[1], t[3]]), appliesTo: only("transTexture", "transTexZero") },
  { id: "zero-thickness-as-thick", description: "thicknessFactor 0 is treated as a thick volume", covers: [`${VOL}/behaviour.zero-thickness-thin-walled`], rewrite: setProperty(VOL, "thicknessFactor", 0.4), appliesTo: only("volumeThin") },
  { id: "default-distance-finite", description: "a missing attenuationDistance is treated as finite (0.05)", covers: [`${VOL}/behaviour.attenuation-defaults`], rewrite: setProperty(VOL, "attenuationDistance", 0.05), appliesTo: only("volumeDistance") },
  { id: "ignores-diffuse-transmission", description: "KHR_materials_diffuse_transmission ignored (grey base)", covers: [`${DT}/diffuseTransmissionFactor`], rewrite: dropExtension(DT), appliesTo: only("dtColor") },
  { id: "ignores-dt-colorFactor", description: "diffuseTransmissionColorFactor ignored (white)", covers: [`${DT}/diffuseTransmissionColorFactor`, `${DT}/behaviour.color-modulates-transmitted-light`], rewrite: dropProperty(DT, "diffuseTransmissionColorFactor"), appliesTo: only("dtColor") }
];

export const materialGates: FeatureModule = registerFeature({
  id: "ext.materialGates",
  group: "Material_Gates",
  summary: "Self-verifying cells of KHR_materials_transmission / volume / diffuse_transmission: one swatch under the uniform white environment that is green exactly when the extension is read as specified, not green (white, tinted dark) otherwise.",
  axes: [{ name: "gate", values: [...GATES] }],
  oracle: "reveal",
  lighting: "furnace",
  minVersion: "2.0",
  extensionsUsed: [TR, VOL, DT],
  covers: [
    ...cover(TR, "transmissionFactor", "transmissionTexture"),
    `${TR}/behaviour.default-zero-opaque`, `${TR}/behaviour.alpha-mode-independent`, `${TR}/behaviour.metallic-blocks-transmission`, `${TR}/behaviour.factor-times-texture-r`,
    `${VOL}/behaviour.zero-thickness-thin-walled`, `${VOL}/behaviour.attenuation-defaults`,
    ...cover(DT, "diffuseTransmissionFactor", "diffuseTransmissionColorFactor"), `${DT}/behaviour.color-modulates-transmitted-light`
  ],
  coverWhere: {
    [`${TR}/transmissionFactor`]: { gate: ["transmission"] },
    [`${TR}/transmissionTexture`]: { gate: ["transTexture", "transTexZero"] },
    [`${TR}/behaviour.default-zero-opaque`]: { gate: ["transDefault"] },
    [`${TR}/behaviour.alpha-mode-independent`]: { gate: ["transAlpha"] },
    [`${TR}/behaviour.metallic-blocks-transmission`]: { gate: ["transMetal"] },
    [`${TR}/behaviour.factor-times-texture-r`]: { gate: ["transTexture", "transTexZero"] },
    [`${VOL}/behaviour.zero-thickness-thin-walled`]: { gate: ["volumeThin"] },
    [`${VOL}/behaviour.attenuation-defaults`]: { gate: ["volumeDistance"] },
    [`${DT}/diffuseTransmissionFactor`]: { gate: ["dtColor"] },
    [`${DT}/diffuseTransmissionColorFactor`]: { gate: ["dtColor"] },
    [`${DT}/behaviour.color-modulates-transmitted-light`]: { gate: ["dtColor"] }
  },
  mutants: mutants(defs),
  build
});
