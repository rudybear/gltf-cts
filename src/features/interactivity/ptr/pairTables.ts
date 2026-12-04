/** The pair definitions (see pairs.ts): one per Object Model pointer template of the glTF material properties and KHR_materials_* extensions. */
import { DIELECTRIC, FLAT, TT_FIELDS, TT_URI, norm, slot, ttSig, type PairDef } from "./pairs";
import { NEAREST_CLAMP } from "../../materialCommon";
import { texels, type Mat } from "../../khr/common";
import type { RGBA } from "../../../raster/image";
import type { TexSlot } from "../../../cell/materialQuad";
import type { V } from "./kit";

const px = (r: number, g: number, b: number, a = 255): RGBA => [r, g, b, a];
const tex = (name: string, a: RGBA, b: RGBA): TexSlot => ({ img: { name, image: texels(a, b) }, sampler: NEAREST_CLAMP });
import catalogue from "../../../coverage/ext-catalogue.json";
export const schemaOf = (tmpl: string): string => ((catalogue.items as { id: string; schema?: string }[]).find((i) => i.id === `KHR_interactivity/pointer:${tmpl}`)?.schema ?? "").replace("spec: ", "");
const M = (p: string) => `/materials/{}/${p}`;

interface Basic { id: string; tmpl: string; line: number; label: string[]; shape?: PairDef["shape"]; region?: PairDef["region"]; tangent?: boolean; textured?: boolean; backdrop?: boolean; path: string[]; sig: PairDef["sig"]; V: V; W: V; build(v: V): Mat; uses?: string[]; note?: string }
const basic = (b: Basic): PairDef => ({
  id: b.id, tmpl: [b.tmpl], label: b.label, spec: `Specification.adoc l.4022 (pointer/get), l.4096 (pointer/set); ${schemaOf(b.tmpl)} (${b.tmpl}, mutable). ${b.note ?? ""}Judged by the pair comparison of the matching khr module staging.`,
  shape: b.shape ?? "sphere", region: b.region ?? "hot", tangent: b.tangent, textured: b.textured, backdrop: b.backdrop,
  path: b.path, sig: b.sig, V: b.V, W: b.W, build: b.build, uses: b.uses ?? []
});

/* ---------- texture transform (every textureInfo slot x offset / rotation / scale) ---------- */
interface Slot { tmpl: string; jsonPath: string[]; line: number; label: string; mat: () => Mat; shape: PairDef["shape"]; region: PairDef["region"]; tangent?: boolean; backdrop?: boolean; uses: string[] }
export function ttPairs(s: Slot, tag: string): PairDef[] {
  return TT_FIELDS.map((f, k) => ({
    id: `${s.tmpl}/extensions/${TT_URI}/${f.field}`, tmpl: [`${s.tmpl}/extensions/${TT_URI}/${f.field}`], label: [`${s.label}`, `TT ${f.field}`],
    spec: `Specification.adoc l.4022, l.4096; ${schemaOf(`${s.tmpl}/extensions/${TT_URI}/${f.field}`)} (${s.tmpl}/extensions/${TT_URI}/${f.field}, mutable). The slot reads a two-texel image (left decoy / right target): the transform moves the sample to the other texel, so the pair looks the same only when the engine applied the written transform.`,
    shape: s.shape, region: s.region, tangent: s.tangent, textured: true, backdrop: s.backdrop, build: () => s.mat(),
    post(m, v) { const info = s.jsonPath.reduce((o: any, key) => o[key], m); info.extensions = { [TT_URI]: { ...(f.field === "rotation" && s.shape === "sphere" ? { offset: [0.25, 0] } : {}), [f.field]: v } }; }, // eslint-disable-line @typescript-eslint/no-explicit-any
    path: [...s.jsonPath, "extensions", TT_URI, f.field], sig: ttSig(f.field), V: f.V, W: f.W, uses: [...s.uses, TT_URI]
  }));
  void tag;
}

const A = px(30, 30, 200), B = px(240, 240, 60);
const WHITE_BASE: Mat["base"] = { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.5 };

/* ---------- core PBR ---------- */
export const pbrPairs = (): PairDef[] => [
  basic({ id: "/materials/{}/pbrMetallicRoughness/metallicFactor", tmpl: M("pbrMetallicRoughness/metallicFactor"), line: 189, label: ["metallicFactor", "1 vs 0 (env)"], region: "whole", path: ["pbrMetallicRoughness", "metallicFactor"], sig: "float", V: 1, W: 0,
    build: (v) => ({ base: { baseColorFactor: [0.5, 0.5, 0.5, 1], metallicFactor: v as number, roughnessFactor: 0.3 } }) }),
  basic({ id: "/materials/{}/pbrMetallicRoughness/roughnessFactor", tmpl: M("pbrMetallicRoughness/roughnessFactor"), line: 190, label: ["roughnessFactor", "0.125 vs 1 (env)"], path: ["pbrMetallicRoughness", "roughnessFactor"], sig: "float", V: 0.125, W: 1,
    build: (v) => ({ base: { baseColorFactor: [0.1, 0.1, 0.1, 1], metallicFactor: 1, roughnessFactor: v as number } }) }),
  basic({ id: "/materials/{}/normalTexture/scale", tmpl: M("normalTexture/scale"), line: 186, label: ["normalTexture/scale", "1 vs 0 (env)"], shape: "plate", region: "whole", tangent: true, textured: true, path: ["normalTexture", "scale"], sig: "float", V: 1, W: 0,
    build: (v) => ({ base: { ...DIELECTRIC, roughnessFactor: 0.1, normalTex: { ...tex("om_normal", norm(-40), norm(-40)), scale: v as number } } }) }),
  basic({ id: "/materials/{}/occlusionTexture/strength", tmpl: M("occlusionTexture/strength"), line: 187, label: ["occlusion strength", "1 vs 0 (env)"], shape: "plate", region: "whole", textured: true, path: ["occlusionTexture", "strength"], sig: "float", V: 1, W: 0,
    build: (v) => ({ base: { ...WHITE_BASE, roughnessFactor: 1, occlusionTex: { ...tex("om_occ", px(0, 0, 0), px(0, 0, 0)), strength: v as number } } }) }),
  basic({ id: "/materials/{}/extensions/KHR_materials_emissive_strength/emissiveStrength", tmpl: M("extensions/KHR_materials_emissive_strength/emissiveStrength"), line: 375, label: ["emissiveStrength", "4 vs 1"], region: "whole", path: ["extensions", "KHR_materials_emissive_strength", "emissiveStrength"], sig: "float", V: 4, W: 1, uses: ["KHR_materials_emissive_strength"],
    build: (v) => ({ base: { ...DIELECTRIC, emissiveFactor: [0.25, 0.25, 0.25] }, ext: { KHR_materials_emissive_strength: { emissiveStrength: v } } }) })
];

/* ---------- KHR_texture_transform of the core slots ---------- */
const plateEnv = { shape: "plate" as const, region: "whole" as const };
export const coreTtPairs = (): PairDef[] => [
  ...ttPairs({ tmpl: M("pbrMetallicRoughness/baseColorTexture"), jsonPath: ["pbrMetallicRoughness", "baseColorTexture"], line: 285, label: "baseColorTexture", ...plateEnv, uses: [],
    mat: () => ({ base: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, baseTex: tex("tt_base", A, B) } }) }, "base"),
  ...ttPairs({ tmpl: M("emissiveTexture"), jsonPath: ["emissiveTexture"], line: 276, label: "emissiveTexture", ...plateEnv, uses: [],
    mat: () => ({ base: { baseColorFactor: [0, 0, 0, 1], emissiveFactor: [1, 1, 1], emissiveTex: tex("tt_emis", px(0, 0, 0), px(255, 255, 255)) } }) }, "emissive"),
  ...ttPairs({ tmpl: M("normalTexture"), jsonPath: ["normalTexture"], line: 279, label: "normalTexture", ...plateEnv, tangent: true, uses: [],
    mat: () => ({ base: { ...DIELECTRIC, roughnessFactor: 0.1, normalTex: tex("tt_normal", FLAT, norm(-40)) } }) }, "normal"),
  ...ttPairs({ tmpl: M("occlusionTexture"), jsonPath: ["occlusionTexture"], line: 282, label: "occlusionTexture", ...plateEnv, uses: [],
    mat: () => ({ base: { ...WHITE_BASE, roughnessFactor: 1, occlusionTex: tex("tt_occ", px(255, 255, 255), px(0, 0, 0)) } }) }, "occlusion"),
  ...ttPairs({ tmpl: M("pbrMetallicRoughness/metallicRoughnessTexture"), jsonPath: ["pbrMetallicRoughness", "metallicRoughnessTexture"], line: 288, label: "metallicRoughnessTexture", ...plateEnv, uses: [],
    mat: () => ({ base: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 1, roughnessFactor: 1, mrTex: tex("tt_mr", px(0, 255, 0), px(0, 26, 255)) } }) }, "mr")
];

/* ---------- KHR_materials_* ---------- */
const E = (n: string) => `KHR_materials_${n}`;
const extPath = (n: string, ...rest: string[]) => ["extensions", E(n), ...rest];
const extTmpl = (n: string, p: string) => M(`extensions/${E(n)}/${p}`);
const ROUGH: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.9 };
const extProp = (n: string, prop: string, line: number, label: string[], V: V, W: V, sig: PairDef["sig"], mat: (v: V) => Mat, extra: Partial<Basic> = {}): PairDef =>
  basic({ id: extTmpl(n, prop), tmpl: extTmpl(n, prop), line, label, path: extPath(n, prop), sig, V, W, build: mat, uses: [E(n)], ...extra });
const withExt = (n: string, base: Mat["base"], props: Record<string, unknown>): Mat => ({ base, ext: { [E(n)]: props } });
const A_TEX = (name: string, a: RGBA, b: RGBA) => slot(name, a, b);

export const clearcoatPairs = (): PairDef[] => {
  const n = "clearcoat";
  const cc = (props: Record<string, unknown>): Mat => withExt(n, ROUGH, props);
  const tt = (slotName: string, line: number, label: string, texel: [RGBA, RGBA], props: Record<string, unknown>, tangent = false): PairDef[] =>
    ttPairs({ tmpl: extTmpl(n, slotName), jsonPath: extPath(n, slotName), line, label, shape: "sphere", region: "hot", tangent, uses: [E(n)], mat: () => cc({ ...props, [slotName]: A_TEX(`cc_${slotName}`, texel[0], texel[1]) }) }, n);
  return [
    extProp(n, "clearcoatFactor", 0, ["clearcoatFactor", "1 vs 0"], 1, 0, "float", (v) => cc({ clearcoatFactor: v, clearcoatRoughnessFactor: 0 }), { note: "" }),
    extProp(n, "clearcoatRoughnessFactor", 0, ["clearcoat roughness", "0 vs 1"], 0, 1, "float", (v) => cc({ clearcoatFactor: 1, clearcoatRoughnessFactor: v })),
    basic({ id: extTmpl(n, "clearcoatNormalTexture/scale"), tmpl: extTmpl(n, "clearcoatNormalTexture/scale"), line: 0, label: ["coat normal scale", "1 vs 0"], path: extPath(n, "clearcoatNormalTexture", "scale"), sig: "float", V: 1, W: 0, uses: [E(n)],
      build: (v) => cc({ clearcoatFactor: 1, clearcoatRoughnessFactor: 0, clearcoatNormalTexture: slot("cc_nrm", norm(-40), norm(-40), 0, { scale: v as number }) }) }),
    ...tt("clearcoatTexture", 0, "clearcoatTexture", [px(0, 255, 255), px(255, 255, 255)], { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }),
    ...tt("clearcoatRoughnessTexture", 0, "coat roughnessTex", [px(255, 255, 0), px(255, 0, 0)], { clearcoatFactor: 1, clearcoatRoughnessFactor: 1 }),
    ...tt("clearcoatNormalTexture", 0, "coat normalTex", [FLAT, norm(-40)], { clearcoatFactor: 1, clearcoatRoughnessFactor: 0 }, true)
  ];
};

export const iridescencePairs = (): PairDef[] => {
  const n = "iridescence";
  const BASE: Mat["base"] = { baseColorFactor: [0.1, 0.1, 0.1, 1], metallicFactor: 1, roughnessFactor: 0.15 };
  const ir = (props: Record<string, unknown>): Mat => withExt(n, BASE, props);
  const tt = (slotName: string, label: string, texel: [RGBA, RGBA], props: Record<string, unknown>): PairDef[] =>
    ttPairs({ tmpl: extTmpl(n, slotName), jsonPath: extPath(n, slotName), line: 0, label, shape: "sphere", region: "hot", uses: [E(n)], mat: () => ir({ ...props, [slotName]: A_TEX(`ir_${slotName}`, texel[0], texel[1]) }) }, n);
  return [
    extProp(n, "iridescenceFactor", 0, ["iridescenceFactor", "1 vs 0"], 1, 0, "float", (v) => ir({ iridescenceFactor: v, iridescenceThicknessMaximum: 400 })),
    extProp(n, "iridescenceIor", 0, ["iridescenceIor", "2 vs 1.25"], 2, 1.25, "float", (v) => ir({ iridescenceFactor: 1, iridescenceIor: v, iridescenceThicknessMaximum: 400 })),
    extProp(n, "iridescenceThicknessMaximum", 0, ["thickness max", "175 vs 400"], 175, 400, "float", (v) => ir({ iridescenceFactor: 1, iridescenceThicknessMaximum: v })),
    extProp(n, "iridescenceThicknessMinimum", 0, ["thickness min", "100 vs 400"], 100, 400, "float", (v) => ir({ iridescenceFactor: 1, iridescenceThicknessMinimum: v, iridescenceThicknessMaximum: 800, iridescenceThicknessTexture: A_TEX("ir_min_tex", px(255, 0, 255), px(255, 0, 255)) })),
    ...tt("iridescenceTexture", "iridescenceTexture", [px(0, 255, 255), px(255, 255, 255)], { iridescenceFactor: 1, iridescenceThicknessMaximum: 400 }),
    ...tt("iridescenceThicknessTexture", "thicknessTexture", [px(255, 0, 255), px(255, 255, 255)], { iridescenceFactor: 1, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400 })
  ];
};

export const sheenPairs = (): PairDef[] => {
  const n = "sheen";
  const BASE: Mat["base"] = { ...DIELECTRIC, baseColorFactor: [0.03, 0.03, 0.05, 1], roughnessFactor: 1 };
  const C = [0.5, 0.75, 1];
  const sh = (props: Record<string, unknown>): Mat => withExt(n, BASE, props);
  const tt = (slotName: string, label: string, texel: [RGBA, RGBA], props: Record<string, unknown>): PairDef[] =>
    ttPairs({ tmpl: extTmpl(n, slotName), jsonPath: extPath(n, slotName), line: 0, label, shape: "sphere", region: "rim", uses: [E(n)], mat: () => sh({ ...props, [slotName]: A_TEX(`sh_${slotName}`, texel[0], texel[1]) }) }, n);
  return [
    extProp(n, "sheenColorFactor", 0, ["sheenColorFactor", "color vs black"], C, [0, 0, 0], "float3", (v) => sh({ sheenColorFactor: v, sheenRoughnessFactor: 0.5 }), { region: "rim" }),
    extProp(n, "sheenRoughnessFactor", 0, ["sheenRoughness", "0.125 vs 1"], 0.125, 1, "float", (v) => sh({ sheenColorFactor: C, sheenRoughnessFactor: v }), { region: "rim" }),
    ...tt("sheenColorTexture", "sheenColorTexture", [px(0, 0, 0), px(255, 255, 255)], { sheenColorFactor: [1, 1, 1], sheenRoughnessFactor: 0.5 }),
    ...tt("sheenRoughnessTexture", "sheenRoughnessTex", [px(0, 0, 0, 255), px(0, 0, 0, 32)], { sheenColorFactor: C, sheenRoughnessFactor: 1 })
  ];
};

export const specularPairs = (): PairDef[] => {
  const n = "specular";
  const BASE: Mat["base"] = { ...DIELECTRIC, roughnessFactor: 0.3 };
  const sp = (props: Record<string, unknown>): Mat => withExt(n, BASE, props);
  const tt = (slotName: string, label: string, texel: [RGBA, RGBA], props: Record<string, unknown>): PairDef[] =>
    ttPairs({ tmpl: extTmpl(n, slotName), jsonPath: extPath(n, slotName), line: 0, label, shape: "sphere", region: "hot", uses: [E(n)], mat: () => sp({ ...props, [slotName]: A_TEX(`sp_${slotName}`, texel[0], texel[1]) }) }, n);
  return [
    extProp(n, "specularFactor", 0, ["specularFactor", "0 vs 1"], 0, 1, "float", (v) => sp({ specularFactor: v })),
    extProp(n, "specularColorFactor", 0, ["specularColorFactor", "black vs white"], [0, 0, 0], [1, 1, 1], "float3", (v) => sp({ specularColorFactor: v })),
    ...tt("specularTexture", "specularTexture", [px(0, 0, 0, 0), px(0, 0, 0, 255)], { specularFactor: 1 }),
    ...tt("specularColorTexture", "specularColorTexture", [px(0, 0, 0), px(255, 255, 255)], { specularColorFactor: [1, 1, 1] })
  ];
};

export const miscPairs = (): PairDef[] => {
  const an = "anisotropy";
  const ABASE: Mat["base"] = { baseColorFactor: [0.08, 0.08, 0.08, 1], metallicFactor: 1, roughnessFactor: 0.15 };
  const aniso = (props: Record<string, unknown>): Mat => withExt(an, ABASE, props);
  return [
    extProp("ior", "ior", 0, ["ior", "1 vs 1.5"], 1, 1.5, "float", (v) => withExt("ior", { ...DIELECTRIC, roughnessFactor: 0.3 }, { ior: v })),
    extProp(an, "anisotropyStrength", 0, ["anisotropyStrength", "1 vs 0"], 1, 0, "float", (v) => aniso({ anisotropyStrength: v, anisotropyRotation: 1.5 })),
    extProp(an, "anisotropyRotation", 0, ["anisotropyRotation", "1.5 vs 0"], 1.5, 0, "float", (v) => aniso({ anisotropyStrength: 1, anisotropyRotation: v })),
    ...ttPairs({ tmpl: extTmpl(an, "anisotropyTexture"), jsonPath: extPath(an, "anisotropyTexture"), line: 0, label: "anisotropyTexture", shape: "sphere", region: "hot", uses: [E(an)],
      mat: () => aniso({ anisotropyStrength: 1, anisotropyTexture: A_TEX("an_tex", px(255, 128, 0), px(255, 128, 255)) }) }, an)
  ];
};

/* transmission / volume / dispersion: uniform "furnace" environment, a backdrop behind plate / sphere */
export const volumePairs = (): PairDef[] => {
  const TR = "KHR_materials_transmission", VO = "KHR_materials_volume", DI = "KHR_materials_dispersion";
  const WHITE: Mat["base"] = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0 };
  const trans = (props: Record<string, unknown>): Mat => ({ base: WHITE, ext: { [TR]: props } });
  const vol = (props: Record<string, unknown>): Mat => ({ base: WHITE, ext: { [TR]: { transmissionFactor: 1 }, [VO]: props } });
  const C = [0.5, 1, 0.75];
  const sphere = { shape: "sphere" as const, region: "whole" as const, backdrop: true };
  return [
    basic({ id: extTmpl("transmission", "transmissionFactor"), tmpl: extTmpl("transmission", "transmissionFactor"), line: 0, label: ["transmissionFactor", "1 vs 0 (furnace)"], shape: "plate", region: "whole", backdrop: true, path: extPath("transmission", "transmissionFactor"), sig: "float", V: 1, W: 0, uses: [TR], build: (v) => trans({ transmissionFactor: v }) }),
    ...ttPairs({ tmpl: extTmpl("transmission", "transmissionTexture"), jsonPath: extPath("transmission", "transmissionTexture"), line: 0, label: "transmissionTexture", shape: "plate", region: "whole", backdrop: true, uses: [TR],
      mat: () => trans({ transmissionFactor: 1, transmissionTexture: A_TEX("tr_tex", px(0, 0, 0), px(255, 0, 0)) }) }, "tr"),
    basic({ id: extTmpl("volume", "thicknessFactor"), tmpl: extTmpl("volume", "thicknessFactor"), line: 0, label: ["thicknessFactor", "0.5 vs 0"], ...sphere, path: extPath("volume", "thicknessFactor"), sig: "float", V: 0.5, W: 0, uses: [TR, VO], build: (v) => vol({ thicknessFactor: v, attenuationDistance: 0.25, attenuationColor: C }) }),
    basic({ id: extTmpl("volume", "attenuationDistance"), tmpl: extTmpl("volume", "attenuationDistance"), line: 0, label: ["attenuationDistance", "0.25 vs 64"], ...sphere, path: extPath("volume", "attenuationDistance"), sig: "float", V: 0.25, W: 64, uses: [TR, VO], build: (v) => vol({ thicknessFactor: 0.5, attenuationDistance: v, attenuationColor: C }) }),
    basic({ id: extTmpl("volume", "attenuationColor"), tmpl: extTmpl("volume", "attenuationColor"), line: 0, label: ["attenuationColor", "tint vs white"], ...sphere, path: extPath("volume", "attenuationColor"), sig: "float3", V: C, W: [1, 1, 1], uses: [TR, VO], build: (v) => vol({ thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: v }) }),
    ...ttPairs({ tmpl: extTmpl("volume", "thicknessTexture"), jsonPath: extPath("volume", "thicknessTexture"), line: 0, label: "thicknessTexture", ...sphere, uses: [TR, VO],
      mat: () => vol({ thicknessFactor: 0.5, attenuationDistance: 0.25, attenuationColor: C, thicknessTexture: A_TEX("vo_tex", px(0, 0, 0), px(0, 255, 0)) }) }, "vo"),
    basic({ id: extTmpl("dispersion", "dispersion"), tmpl: extTmpl("dispersion", "dispersion"), line: 0, label: ["dispersion", "40 vs 0"], ...sphere, path: extPath("dispersion", "dispersion"), sig: "float", V: 40, W: 0, uses: [TR, VO, "KHR_materials_ior", DI],
      build: (v) => ({ base: WHITE, ext: { [TR]: { transmissionFactor: 1 }, [VO]: { thicknessFactor: 0.4 }, KHR_materials_ior: { ior: 2 }, [DI]: { dispersion: v } } }) })
  ];
};

/* ---------- KHR_lights_punctual: a plate lit by its own light, the pair compares the lit plates ---------- */
export const lightPairs = (): PairDef[] => {
  const LIT: Mat["base"] = { baseColorFactor: [0.3, 0.3, 0.3, 1], metallicFactor: 0, roughnessFactor: 1 };
  const L = (id: string, prop: string, label: string[], V: V, W: V, sig: PairDef["sig"], type: "point" | "spot", props: (v: V) => Record<string, unknown>): PairDef => ({
    id: `/extensions/KHR_lights_punctual/lights/{}/${id}`, tmpl: [`/extensions/KHR_lights_punctual/lights/{}/${id}`], label,
    spec: `Specification.adoc l.4022, l.4096; ${schemaOf(`/extensions/KHR_lights_punctual/lights/{}/${id}`)} (mutable). Each plate is lit by its own light; the pair looks the same only when the written light property is applied.`,
    shape: "plate", region: "whole", build: () => ({ base: LIT }), path: prop.split("/"), sig, V, W, uses: ["KHR_lights_punctual"], light: { type, props }
  });
  const spot = (extra: Record<string, unknown>) => ({ ...extra });
  return [
    L("color", "color", ["light color", "white vs black"], [1, 1, 1], [0, 0, 0], "float3", "point", (v) => ({ color: v, intensity: 0.5 })),
    L("intensity", "intensity", ["light intensity", "0 vs 0.5"], 0, 0.5, "float", "point", (v) => ({ intensity: v })),
    L("range", "range", ["light range", "0.125 vs 64"], 0.125, 64, "float", "point", (v) => ({ intensity: 0.5, range: v })),
    L("spot/innerConeAngle", "spot/innerConeAngle", ["spot innerCone", "0.5 vs 0"], 0.5, 0, "float", "spot", (v) => ({ intensity: 1, spot: spot({ innerConeAngle: v, outerConeAngle: 0.75 }) })),
    L("spot/outerConeAngle", "spot/outerConeAngle", ["spot outerCone", "0.0625 vs 0.75"], 0.0625, 0.75, "float", "spot", (v) => ({ intensity: 1, spot: spot({ innerConeAngle: 0, outerConeAngle: v }) }))
  ];
};
