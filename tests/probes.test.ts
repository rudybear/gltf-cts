import { describe, expect, it } from "vitest";
import catalogue from "../src/coverage/ext-catalogue.json";
import { PROBE_GAPS, probeById, probes, type Probe } from "../src/probes";

const mutable = (catalogue.items as { kind: string; meta?: { template: string; access: string } }[])
  .filter((i) => i.kind === "pointer" && i.meta?.access === "rw")
  .map((i) => i.meta!.template);

/** Number of components of a probe value of the signature. */
const WIDTH: Record<string, number> = { float: 1, float2: 2, float3: 3, float4: 4, bool: 1 };
const shapeOk = (sig: string, v: Probe["V"]): boolean => (sig === "bool" ? typeof v === "boolean" : sig in WIDTH && (WIDTH[sig] === 1 ? typeof v === "number" : Array.isArray(v) && v.length === WIDTH[sig] && v.every((x) => typeof x === "number")));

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

  it("probes only mutable catalogue templates", () => {
    for (const p of probes()) expect(mutable, p.tmpl).toContain(p.tmpl);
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
});
