import { describe, expect, it } from "vitest";
import catalogue from "../src/coverage/ext-catalogue.json";
import { OBJECT_MODEL, PROBE_GAPS, mutableTemplates, omEntry, probeById, probes, type Probe } from "../src/probes";

/** The mutable templates of the extension catalogue (src/coverage/ext-catalogue.json): a subset of the Object Model table (no vendor extensions, no README-derived texture transforms). */
const catalogueMutable = (catalogue.items as { kind: string; meta?: { template: string; access: string } }[])
  .filter((i) => i.kind === "pointer" && i.meta?.access === "rw")
  .map((i) => i.meta!.template);
const mutable = mutableTemplates();

/** Number of components of a probe value of the signature. */
const WIDTH: Record<string, number> = { float: 1, float2: 2, float3: 3, float4: 4, bool: 1 };
const shapeOk = (sig: string, v: Probe["V"]): boolean =>
  sig === "bool" ? typeof v === "boolean"
  : sig === "float[]" ? Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number")
  : sig in WIDTH && (WIDTH[sig] === 1 ? typeof v === "number" : Array.isArray(v) && v.length === WIDTH[sig] && v.every((x) => typeof x === "number"));

describe("Object Model table", () => {
  it("has unique templates with a source line each", () => {
    const t = OBJECT_MODEL.map((e) => e.tmpl);
    expect(new Set(t).size).toBe(t.length);
    for (const e of OBJECT_MODEL) {
      expect(e.line, e.tmpl).toBeGreaterThan(0);
      expect(e.doc.length, e.tmpl).toBeGreaterThan(0);
      expect(e.animatable, e.tmpl).toBe(!e.readOnly);
    }
  });

  it("lists the KHR_texture_transform offset / rotation / scale of every textureInfo property of the core and of the extensions", () => {
    const tt = OBJECT_MODEL.filter((e) => e.tt);
    expect(tt.length % 3).toBe(0);
    const slots = new Set(tt.map((e) => e.tmpl.replace(/\/extensions\/KHR_texture_transform\/.*/, "")));
    expect(slots.size * 3).toBe(tt.length);
    for (const s of slots) for (const [f, type] of [["offset", "float2"], ["rotation", "float"], ["scale", "float2"]]) expect(omEntry(`${s}/extensions/KHR_texture_transform/${f}`)?.type, s + f).toBe(type);
    for (const core of ["pbrMetallicRoughness/baseColorTexture", "pbrMetallicRoughness/metallicRoughnessTexture", "normalTexture", "occlusionTexture", "emissiveTexture"]) expect(slots, core).toContain(`/materials/{}/${core}`);
  });

  it("contains every mutable template of the extension catalogue", () => {
    for (const t of catalogueMutable) expect(mutable, t).toContain(t);
  });
});

describe("probe registry", () => {
  it("has unique ids and one probe per template", () => {
    const ids = probes().map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const tmpls = probes().map((p) => p.tmpl);
    expect(new Set(tmpls).size).toBe(tmpls.length);
  });

  it("V and W have the shape of the probe's signature and differ", () => {
    for (const p of probes()) {
      expect(shapeOk(p.sig, p.V), `${p.id} V`).toBe(true);
      expect(shapeOk(p.sig, p.W), `${p.id} W`).toBe(true);
      expect(p.V, `${p.id} V == W`).not.toEqual(p.W);
    }
  });

  it("every probe targets a mutable Object Model table entry of its own type", () => {
    for (const p of probes()) {
      const e = omEntry(p.tmpl);
      expect(e, `${p.tmpl} is not in the Object Model table`).toBeDefined();
      expect(e!.readOnly, `${p.tmpl} is read-only`).toBe(false);
      expect(p.sig, `${p.tmpl} type`).toBe(e!.type);
    }
  });

  it("every mutable Object Model template has a probe or a PROBE_GAPS reason", () => {
    const missing = mutable.filter((t) => !probeById(t) && !PROBE_GAPS[t]);
    expect(missing).toEqual([]);
  });

  it("PROBE_GAPS lists only mutable templates without a probe", () => {
    for (const [t, why] of Object.entries(PROBE_GAPS)) {
      expect(mutable, t).toContain(t);
      expect(probeById(t), `${t} has a probe now: drop it from PROBE_GAPS`).toBeUndefined();
      expect(why.length, t).toBeGreaterThan(0);
    }
  });

  it("probes of objects other than a material plate or a light say how they are placed; camera probes are solo with a viewport", () => {
    for (const p of probes()) {
      expect(!!p.place || !!p.material, `${p.id} has neither material nor place`).toBe(true);
      if (p.tmpl.startsWith("/cameras/")) {
        expect(p.solo, p.id).toBe(true);
        expect(p.view, p.id).toBeDefined();
      } else expect(p.solo, p.id).toBeUndefined();
    }
  });
});
