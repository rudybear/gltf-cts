/**
 * KHR_materials_ior (ratified). Spec: /KHR_materials_ior/README.md (line numbers are that file's).
 *
 * Group Material_IOR, "env" staging; a glossy near-black dielectric sphere, HOT band compared. The IOR sets the dielectric F0 = ((ior-1)/(ior+1))^2
 * (l.119-123), default 1.5 -> 0.04 (l.72).
 *
 *   presence a  differ  ior 1.0 (F0 = 0) vs the default: the softbox reflection vanishes.
 *   cross    a  same    ior 7/3 (F0 = 0.16) vs KHR_materials_specular specularColorFactor 4 (F0 = min(0.04 x 4, 1) = 0.16, specular l.145 and the
 *                       interaction note l.127 / specular l.161): two extensions, one look.
 *   zero     a  same    ior 0 (l.101-107: effective IOR infinity, Fresnel = 1) vs ior 10000 (F0 = 0.9996).
 *   default  a/b same    no extension vs ior 1.5 (a), vs an extension object without `ior` (b): the default is 1.5 (l.50, l.72).
 * Mutants: extension ignored (-> default), ior ignored, ior 0 read as the default 1.5 or as 1.
 * Refraction (IOR in volumes, l.131) is tested in Material_Volume.
 */
import { registerFeature } from "../registry";
import { cover, DIELECTRIC, dropExtension, khrModule, setProperty, type Design, type Mat } from "./common";

const EXT = "KHR_materials_ior";
const SPEC = "KHR_materials_specular";
const BASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.3 };
const pair = (kind: Design["kind"], ref: Mat, test: Mat): Design => ({ kind, shape: "sphere", region: "hot", ref, test });
const ior = (v: number): Mat => ({ base: BASE, ext: { [EXT]: { ior: v } } });

export const iorModule = registerFeature(khrModule({
  id: "khr.ior",
  group: "Material_IOR",
  summary: "KHR_materials_ior under the softbox environment: ior 1 vs the default, ior 7/3 vs specularColor 4 (same F0), ior 0 (Fresnel 1) vs ior 10000.",
  extensions: [EXT, SPEC],
  lighting: "env",
  props: {
    presence: { variants: ["a"], design: () => pair("differ", { base: BASE }, ior(1)) },
    cross: { variants: ["a"], design: () => pair("same", { base: BASE, ext: { [SPEC]: { specularColorFactor: [4, 4, 4] } } }, ior(7 / 3)) },
    zero: { variants: ["a"], design: () => pair("same", ior(10000), ior(0)) },
    // l.50, l.72: no extension, or an extension without `ior`, means 1.5 (F0 0.04)
    default: { variants: ["a", "b"], design: (v) => pair("same", { base: BASE }, v === "a" ? ior(1.5) : { base: BASE, ext: { [EXT]: {} } }) }
  },
  covers: [...cover(EXT, "ior"), `${EXT}/behaviour.ior-drives-dielectric-fresnel`, `${EXT}/behaviour.zero-is-specgloss-compat-mode`, `${EXT}/behaviour.scales-specular-fresnel`, `${EXT}/behaviour.default-1-5`],
  coverWhere: {
    [`${EXT}/ior`]: { property: ["presence", "cross", "zero"] },
    [`${EXT}/behaviour.ior-drives-dielectric-fresnel`]: { property: ["presence", "cross"] },
    [`${EXT}/behaviour.zero-is-specgloss-compat-mode`]: { property: ["zero"] },
    [`${EXT}/behaviour.scales-specular-fresnel`]: { property: ["cross"] },
    [`${EXT}/behaviour.default-1-5`]: { property: ["default"] }
  },
  mutants: [
    { id: "ignores-extension", description: "KHR_materials_ior ignored", covers: [`${EXT}/ior`, `${EXT}/behaviour.ior-drives-dielectric-fresnel`], rewrite: dropExtension(EXT), appliesTo: (p) => p.property === "presence" || p.property === "cross" },
    {
      id: "missing-extension-ior-one", description: "a material without KHR_materials_ior is read as ior 1 (no dielectric reflection) instead of 1.5", covers: [`${EXT}/behaviour.default-1-5`],
      rewrite: (j) => { for (const m of j.materials ?? []) if (m.name === "reference") { m.extensions ??= {}; m.extensions[EXT] = { ior: 1 }; } }, appliesTo: (p) => p.property === "default" && p.variant === "a"
    },
    { id: "missing-ior-one", description: "an extension object without `ior` is read as ior 1 instead of the default 1.5", covers: [`${EXT}/behaviour.default-1-5`], rewrite: setProperty(EXT, "ior", 1, "test"), appliesTo: (p) => p.property === "default" && p.variant === "b" },
    { id: "ior-zero-as-default", description: "ior 0 treated as the default 1.5", covers: [`${EXT}/behaviour.zero-is-specgloss-compat-mode`], rewrite: setProperty(EXT, "ior", 1.5, "test"), appliesTo: (p) => p.property === "zero" },
    { id: "ior-zero-as-one", description: "ior 0 clamped to 1 (F0 = 0)", covers: [`${EXT}/behaviour.zero-is-specgloss-compat-mode`], rewrite: setProperty(EXT, "ior", 1, "test"), appliesTo: (p) => p.property === "zero" }
  ]
}));
