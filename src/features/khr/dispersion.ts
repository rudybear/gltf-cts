/**
 * KHR_materials_dispersion (ratified). Spec: /KHR_materials_dispersion/README.md (line numbers are that file's).
 *
 * Group Material_Dispersion, "furnace" staging (a uniform white environment). Dispersion = 20 / Abbe number (l.73, l.98): the IOR spreads per colour channel,
 * half-spread = (ior - 1) x 0.025 x dispersion (l.130-131), red lowest. It only shows through a refracting VOLUME (l.35, l.120), so every swatch is
 * a transmissive sphere (ior 2.0, thickness 0.4, roughness 0) in front of a backdrop split into a green and a deep-blue half. A realistic value
 * (<= 1) moves the channels' samples by well under a pixel, so the test uses dispersion 40 (l.100: any value >= 0 is valid; the spread then
 * covers the whole IOR range 1 .. 3): the channels sample different halves of the backdrop and the mean colour of a small square on the left of the sphere shifts.
 *
 *   presence a  differ  dispersion 40 vs no dispersion (l.100: 0 = none).
 *   zero     a  same    the extension with dispersion 0 vs no extension (l.100).
 * Status: golden-quality only in spirit, but mustDiffer gives a pass / fail: a viewer without dispersion shows two equal swatches. Only "the
 * look changed" is verified, not the Cauchy model (l.49-70).
 */
import { registerFeature } from "../registry";
import { addBackdrop, cover, dropExtension, khrModule, setProperty, Y0, type Design, type Mat } from "./common";
import { BD } from "./transmission";

const EXT = "KHR_materials_dispersion";
const GREY: [number, number, number] = [0.04, 0.1, 0.75];
const backdrop = (cell: Parameters<NonNullable<Design["backdrop"]>>[0], x: number): void => {
  addBackdrop(cell, "backdrop_left", [x - 0.145, Y0], [0.17, 0.46], BD);
  addBackdrop(cell, "backdrop_right", [x + 0.085, Y0], [0.29, 0.46], GREY);
};
const mat = (d?: number): Mat => ({
  base: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 },
  ext: {
    KHR_materials_transmission: { transmissionFactor: 1 },
    KHR_materials_volume: { thicknessFactor: 0.4 },
    KHR_materials_ior: { ior: 2 },
    ...(d !== undefined ? { [EXT]: { dispersion: d } } : {})
  }
});
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "refractLeft", ref, test, backdrop });

export const dispersion = registerFeature(khrModule({
  id: "khr.dispersion",
  group: "Material_Dispersion",
  summary: "KHR_materials_dispersion on a refracting transmissive sphere: a large dispersion must change the picture (mustDiffer); dispersion 0 must not (comparePair).",
  lighting: "furnace",
  extensions: ["KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_ior", EXT],
  props: {
    presence: { variants: ["a"], design: () => pair("differ", mat(), mat(40)) },
    zero: { variants: ["a"], design: () => pair("same", mat(), mat(0)) }
  },
  covers: [...cover(EXT, "dispersion"), `${EXT}/behaviour.zero-means-no-dispersion`, `${EXT}/behaviour.red-lowest-blue-highest-ior`, `${EXT}/behaviour.builds-on-volume`],
  coverWhere: {
    [`${EXT}/dispersion`]: { property: ["presence", "zero"] },
    [`${EXT}/behaviour.zero-means-no-dispersion`]: { property: ["zero"] },
    [`${EXT}/behaviour.red-lowest-blue-highest-ior`]: { property: ["presence"] },
    [`${EXT}/behaviour.builds-on-volume`]: { property: ["presence"] }
  },
  coverNotes: { [`${EXT}/behaviour.red-lowest-blue-highest-ior`]: "mustDiffer only: the colour separation changes the picture, its direction is not measured" },
  mutants: [
    { id: "ignores-dispersion", description: "KHR_materials_dispersion ignored", covers: [`${EXT}/dispersion`, `${EXT}/behaviour.red-lowest-blue-highest-ior`, `${EXT}/behaviour.builds-on-volume`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" },
    { id: "zero-dispersion-treated-as-large", description: "dispersion 0 treated as a large value", covers: [`${EXT}/behaviour.zero-means-no-dispersion`], rewrite: setProperty(EXT, "dispersion", 40), appliesTo: (p) => p.property === "zero" }
  ]
}));
