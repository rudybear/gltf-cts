/**
 * Material_Shared (material.shared): ONE material on primitives with DIFFERENT attribute sets (spec audit G63). Engines compile shader variants from the primitive's attributes and cache
 * them somewhere near the material; a cache keyed by the material alone reuses the first primitive's variant for the others.
 *
 * The material is lit.normalGate's metal gate (asset-lights staging: a green GGX highlight only at the expected shading normal, a dim red ghost X otherwise). The expected normal N30 =
 * (-sin 30, 0, cos 30) is reached by two different routes, so that a variant that reads the wrong source shows the plate BLACK with the X in BOTH directions of the reuse:
 *   rich   planar plate (geometric normal +Z) with an explicit NORMAL = N30, plus TEXCOORD_1 and COLOR_0 (1, 1, 1)
 *   poor   plate TILTED 30 degrees about Y, no NORMAL: the implicit flat normal is N30 (l.1818)
 *   mid    planar plate with an explicit NORMAL = N30 and nothing else
 *   morph  (separate nodes only) planar plate with NORMAL = N30 and one morph target of zero displacement, weights [0]
 * Layout `separate` puts each plate on its own mesh and node; `one-mesh` makes them primitives of ONE mesh (same material index in the same mesh; no morph plate: all primitives of a
 * mesh share the target count). Order `rich-first` / `poor-first` reverses the plates: the first primitive drawn decides a cached variant.
 * Mutants (JSON rewrites of what a broken viewer shows): `normal-variant-reused` (the NORMAL variant is used for the plate that has none: its normals read as the default +Z) and
 * `flat-variant-reused` (the implicit-normal variant is used for the plates that have NORMAL: their normals are ignored, +Z). Not covered: TANGENT / normal-texture variants and skinned
 * primitives (a skin needs joint nodes that the single-plate gate does not carry).
 */
import type { CellBuilder } from "../cell/cell";
import { materialIndex } from "../cell/materialQuad";
import type { Doc } from "../builder/doc";
import { dataUri, fromDataUri } from "../builder/bytes";
import type { Colour, MarkerMeta } from "../oracle/types";
import type { V3 } from "../oracle/lit";
import { GATE_MAT, LUX_SPEC, POINTS, SW_Y, STD_UV, mirrorLight, rad, r6, rotationTo } from "./lit/normalGate";
import { registerFeature } from "./registry";
import type { FeatureModule, GltfJson, Mutant, Params } from "./types";

const EXT = "KHR_lights_punctual";
const HW = 0.095;
const HH = 0.16;
const TILT = rad(30);
const K = Math.tan(TILT);
const N30: V3 = [r6(-Math.sin(TILT)), 0, r6(Math.cos(TILT))];

type Kind = "rich" | "poor" | "mid" | "morph";
const ORDERS: Record<string, Kind[]> = { "rich-first": ["rich", "poor", "mid", "morph"], "poor-first": ["morph", "mid", "poor", "rich"] };
const kindsOf = (p: Params): Kind[] => ORDERS[String(p.order)].filter((k) => p.layout === "separate" || k !== "morph");
const xOf = (i: number, n: number): number => r6((i - (n - 1) / 2) * 0.22);

/** Primitive of a plate at x offset `x0` baked into the positions (0 for node-translated plates). */
function plateArrays(kind: Kind, x0: number): { positions: number[]; uv0: number[]; normals?: number[]; uv1?: number[]; colour?: number[] } {
  const z = (x: number): number => (kind === "poor" ? r6(K * (x + HW)) : 0); // the tilted plate stays in front of the backplate
  const corners: [number, number][] = [[-HW, -HH], [HW, -HH], [HW, HH], [-HW, HH]];
  const positions = corners.flatMap(([x, y]) => [r6(x + x0), y, z(x)]);
  const uv0 = STD_UV.flat();
  const out: ReturnType<typeof plateArrays> = { positions, uv0 };
  if (kind !== "poor") out.normals = Array.from({ length: 4 }, () => N30).flat();
  if (kind === "rich") { out.uv1 = uv0; out.colour = Array.from({ length: 4 }, () => [1, 1, 1]).flat(); }
  return out;
}
function addPrimitive(doc: Doc, kind: Kind, x0: number, material: number): Record<string, unknown> {
  const a = plateArrays(kind, x0);
  const xs = [0, 1, 2, 3].map((i) => a.positions[i * 3]);
  const zs = [0, 1, 2, 3].map((i) => a.positions[i * 3 + 2]);
  const attributes: Record<string, number> = { POSITION: doc.addPositions(a.positions, [Math.min(...xs), -HH, Math.min(...zs)], [Math.max(...xs), HH, Math.max(...zs)]) };
  if (a.normals) attributes.NORMAL = doc.addFloats(a.normals, "VEC3");
  attributes.TEXCOORD_0 = doc.addTexCoords(a.uv0);
  if (a.uv1) attributes.TEXCOORD_1 = doc.addTexCoords(a.uv1);
  if (a.colour) attributes.COLOR_0 = doc.addFloats(a.colour, "VEC3");
  const prim: Record<string, unknown> = { attributes, indices: doc.addIndices16([0, 1, 2, 0, 2, 3]), material, mode: 4 };
  if (kind === "morph") prim.targets = [{ POSITION: doc.addPositions(Array(12).fill(0), [0, 0, 0], [0, 0, 0]) }];
  return prim;
}

function build(p: Params, cell: CellBuilder): void {
  const scene = cell.scene;
  const doc = scene.doc;
  const kinds = kindsOf(p);
  const material = materialIndex(scene, GATE_MAT("shared"));
  (doc.json.extensions ??= {})[EXT] = { lights: [{ type: "directional", color: [1, 1, 1], intensity: LUX_SPEC }] };
  cell.addRoot(doc.push("nodes", { name: "light", rotation: rotationTo(mirrorLight(N30)), extensions: { [EXT]: { light: 0 } } }));
  const used = (doc.json.extensionsUsed ??= []) as string[];
  if (!used.includes(EXT)) used.push(EXT);
  if (p.layout === "one-mesh") {
    const mesh = doc.push("meshes", { name: "plates", primitives: kinds.map((k, i) => addPrimitive(doc, k, xOf(i, kinds.length), material)) });
    cell.addChild(scene.node({ name: "plates", mesh, translation: [0, SW_Y, 0.01] }));
  } else {
    kinds.forEach((k, i) => {
      const prim = addPrimitive(doc, k, 0, material);
      const mesh = doc.push("meshes", { name: `plate.${k}`, primitives: [prim], ...(k === "morph" ? { weights: [0] } : {}) });
      cell.addChild(scene.node({ name: `plate.${k}`, mesh, translation: [xOf(i, kinds.length), SW_Y, 0.01] }));
    });
  }
  kinds.forEach((k, i) => cell.addMarker({
    id: k, oracle: "reveal", box: cell.boxOf([xOf(i, kinds.length), SW_Y], [2 * HW, 2 * HH], 1), expected: "green", samplePoints: POINTS, sim: { kind: k }
  }));
}

type ViewerId = "correct" | "normal-variant-reused" | "flat-variant-reused";
/** The normal a viewer shades plate `kind` with; green iff it is N30. */
function colourOf(kind: Kind, v: ViewerId): Colour {
  const hasNormal = kind !== "poor";
  let n: "N30" | "Z" = "N30";
  if (v === "normal-variant-reused" && !hasNormal) n = "Z"; // NORMAL read from a primitive that has none: the default +Z
  if (v === "flat-variant-reused" && hasNormal) n = "Z"; // NORMAL ignored: the geometric +Z of a planar plate
  return n === "N30" ? "green" : "red";
}

const prims = (j: GltfJson): GltfJson[] => (j.meshes ?? []).flatMap((m: GltfJson) => m.primitives);
const mutants: Mutant[] = [
  {
    id: "normal-variant-reused", covers: ["behaviour.shared-material-attribute-sets", "mesh.primitive.attributes=NORMAL"],
    description: "the shader variant of a primitive WITH normals is reused for the one without (its NORMAL reads as the default +Z)",
    mutate: (p) => ({ ...p, viewer: "normal-variant-reused" }),
    rewrite: (j) => {
      for (const pr of prims(j)) if (pr.attributes.NORMAL === undefined) {
        const count = j.accessors[pr.attributes.POSITION].count;
        const bytes = new Float32Array(count * 3).map((_, i) => (i % 3 === 2 ? 1 : 0));
        const raw = new Uint8Array(bytes.buffer);
        const buf = j.buffers[0];
        const old = fromDataUri(buf.uri);
        const at = Math.ceil(old.length / 4) * 4;
        const all = new Uint8Array(at + raw.length);
        all.set(old); all.set(raw, at);
        buf.uri = dataUri(all);
        j.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: raw.length, target: 34962 });
        buf.byteLength = all.length;
        j.accessors.push({ bufferView: j.bufferViews.length - 1, componentType: 5126, count, type: "VEC3" });
        pr.attributes.NORMAL = j.accessors.length - 1;
      }
    }
  },
  {
    id: "flat-variant-reused", covers: ["behaviour.shared-material-attribute-sets", "mesh.primitive.attributes=NORMAL"],
    description: "the implicit-normal variant of a primitive WITHOUT normals is reused for the others (their NORMAL is ignored: flat +Z)",
    mutate: (p) => ({ ...p, viewer: "flat-variant-reused" }),
    rewrite: (j) => { for (const pr of prims(j)) delete pr.attributes.NORMAL; }
  }
];

export const materialShared: FeatureModule = registerFeature({
  id: "material.shared",
  group: "Material_Shared",
  summary: "One material on primitives with different attribute sets (explicit NORMAL + TEXCOORD_1 + COLOR_0, tilted plate without NORMAL, NORMAL only, a morph target): all must shade the same; a shader variant cached on the material shows black plates with a red X.",
  axes: [
    { name: "layout", values: ["separate", "one-mesh"] },
    { name: "order", values: ["rich-first", "poor-first"] }
  ],
  oracle: "reveal",
  sheet: false,
  lighting: "asset",
  extensionsUsed: [EXT],
  covers: ["behaviour.shared-material-attribute-sets", "mesh.primitive.attributes=NORMAL", "mesh.primitive.attributes=TEXCOORD_1", "mesh.primitive.attributes=COLOR_0", "mesh.primitive.targets", "behaviour.flat-normals-when-absent"],
  coverWhere: { "mesh.primitive.targets": { layout: ["separate"] } },
  coverNotes: { "behaviour.shared-material-attribute-sets": "NORMAL present / absent (two routes to the same shading normal), TEXCOORD_1, COLOR_0 and a morph target; TANGENT and skinned primitives are not part of the set" },
  mutants,
  build,
  simulate(markers: MarkerMeta[], viewer: Params): Colour[][] {
    const v = (viewer.viewer as ViewerId | undefined) ?? "correct";
    return markers.map((m) => POINTS.map(() => colourOf((m.sim as { kind: Kind }).kind, v)));
  }
});
