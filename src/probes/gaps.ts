/**
 * Mutable Object Model templates (objectModel.ts) that have no probe, each with the reason. tests/probes.test.ts fails when a mutable template is neither probed nor listed
 * here, and when a listed template gains a probe (delete the entry then).
 */
const VENDOR = "vendor extension (ObjectModel.adoc lists it): no engine of the CTS implements it, so a probe could not be rendered green anywhere and would stay unproven";
const vendor = (...tmpls: string[]): [string, string][] => tmpls.map((t) => [t, VENDOR]);
const ADOBE_CS = "/materials/{}/extensions/ADOBE_materials_clearcoat_specular", ADOBE_CT = "/materials/{}/extensions/ADOBE_materials_clearcoat_tint";
const TT = "extensions/KHR_texture_transform";

export const PROBE_GAPS: Record<string, string> = {
  "/materials/{}/extensions/KHR_materials_dispersion/dispersion": "dispersion only adds colour fringes at the silhouette of a refracting volume: no binary green / not-green design known",
  "/nodes/{}/extensions/KHR_node_hoverability/hoverable": "needs pointer hover input, not a still render (P4: the scripted-input harness)",
  "/nodes/{}/extensions/KHR_node_selectability/selectable": "needs pointer selection input (interactivity events cells use the scripted-input harness; P4)",
  ...Object.fromEntries(vendor(
    "/nodes/{}/extensions/EXT_lights_ies/color", "/nodes/{}/extensions/EXT_lights_ies/multiplier",
    "/extensions/EXT_lights_image_based/lights/{}/intensity", "/extensions/EXT_lights_image_based/lights/{}/rotation",
    `${ADOBE_CS}/clearcoatIor`, `${ADOBE_CS}/clearcoatSpecularFactor`, `${ADOBE_CT}/clearcoatTintFactor`,
    ...["offset", "rotation", "scale"].flatMap((f) => [`${ADOBE_CS}/clearcoatSpecularTexture/${TT}/${f}`, `${ADOBE_CT}/clearcoatTintTexture/${TT}/${f}`])
  ))
};
