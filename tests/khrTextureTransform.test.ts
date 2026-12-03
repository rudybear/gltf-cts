import { describe, expect, it } from "vitest";
import { buildCellAsset, getFeature, planTests, validPermutations, type Params } from "../src";
import { checkAtlas, materialNamed, meshNamed, readFloats, TILE_SAMPLES, atQuad, type GltfJson, type V2 } from "../src/features/khr/uvCommon";
import { colours, designOf, TRANSFORMS, viewerMap, type TT, type ViewerId } from "../src/features/khr/textureTransform";
import { classifyColour } from "../src/raster/markers";
import { sampleNearest, type WrapName } from "../src/oracle/uvselect";

const f = getFeature("ext.textureTransform")!;
const { valid } = validPermutations(f);
const dec = new TextDecoder();
const asset = (p: Params) => {
  const plan = planTests({ features: [f.id], where: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [String(v)]])) })[0];
  const { doc } = buildCellAsset(plan);
  return JSON.parse(dec.decode(doc.finish("glTF-Embedded", "t").get("t.gltf")!)) as GltfJson;
};

/** An independent reader: a viewer that implements KHR_texture_transform per the spec reads the JSON and colours the sample points. */
function readAsset(json: GltfJson) {
  const mesh = meshNamed(json, "marker.tt")!;
  const mat = materialNamed(json, "tt")!;
  const info = mat.pbrMetallicRoughness?.baseColorTexture ?? mat.emissiveTexture;
  const ext = json.extensionsUsed?.includes("KHR_texture_transform") ? info.extensions?.KHR_texture_transform : undefined;
  const set = ext?.texCoord ?? info.texCoord ?? 0;
  const f2 = readFloats(json, mesh.primitives[0].attributes[`TEXCOORD_${set}`]);
  const corners: V2[] = [0, 1, 2, 3].map((i) => [f2[2 * i], f2[2 * i + 1]]);
  const tt: TT = { offset: ext?.offset ?? [0, 0], rotation: ext?.rotation ?? 0, scale: ext?.scale ?? [1, 1] };
  const tile = Number(/tt_atlas_(\d)/.exec(json.images[json.textures[info.index].source].name)![1]);
  const img = checkAtlas(tile);
  const sm = json.samplers?.[json.textures[info.index].sampler];
  const wrap: WrapName = sm?.wrapS === 33648 ? "MIRRORED_REPEAT" : sm?.wrapS === 33071 ? "CLAMP_TO_EDGE" : "REPEAT";
  return TILE_SAMPLES.map((p) => {
    const [u, v] = atQuad(corners, p.s, p.t);
    // spec l.27-45 with the rotation convention of the spec example (see the module header)
    const c = Math.cos(tt.rotation), s = Math.sin(tt.rotation);
    const x = tt.scale[0] * u, y = tt.scale[1] * v;
    const uv = ext ? [c * x + s * y + tt.offset[0], -s * x + c * y + tt.offset[1]] : [u, v];
    return classifyColour(sampleNearest(img, uv[0], uv[1], wrap, wrap));
  });
}

describe("KHR_texture_transform (ext.textureTransform)", () => {
  it("has the full cartesian set and lists the extension", () => {
    expect(valid).toHaveLength(Object.keys(TRANSFORMS).length * 6 + 4 + 1); // + the MIRRORED_REPEAT and CLAMP_TO_EDGE cells
    for (const p of valid.slice(0, 3)) expect(asset(p).extensionsUsed).toContain("KHR_texture_transform");
  });
  it("the spec example (README l.72-89) maps the unit square onto the lower-left quadrant", () => {
    const f1 = viewerMap(TRANSFORMS.specExample, "correct");
    for (const c of [[0, 0], [1, 0], [1, 1], [0, 1]] as V2[]) {
      const [u, v] = f1(c);
      expect(u).toBeGreaterThanOrEqual(-1e-9);
      expect(u).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(v).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
  it("the real asset read per spec is green everywhere; the core fallback shows red", () => {
    for (const p of valid) {
      expect(readAsset(asset(p)), JSON.stringify(p)).toEqual(["green", "green", "green", "green", "green"]);
      expect(colours(designOf(p), "correct")).toEqual(["green", "green", "green", "green", "green"]);
      const fb = colours(designOf(p), "ignores-extension");
      expect(fb.filter((c) => c === "red").length, `fallback ${JSON.stringify(p)} ${fb}`).toBeGreaterThanOrEqual(2);
      
    }
  });
  it("every mutant: simulator == rewritten asset read per spec; effective ones are not green and (somewhere) red", () => {
    for (const m of f.mutants!) {
      let bites = 0, red = 0;
      for (const p of valid) {
        const viewer = m.mutate(p);
        const effective = viewer !== p;
        const clone = asset(p);
        m.rewrite!(clone, p);
        const read = readAsset(clone);
        if (!effective) {
          expect(read, `${m.id} declared a no-op on ${JSON.stringify(p)}`).toEqual(["green", "green", "green", "green", "green"]);
          continue;
        }
        expect(read, `${m.id} ${JSON.stringify(p)}`).toEqual(colours(designOf(p), m.id as ViewerId));
        expect(read.some((c) => c !== "green")).toBe(true);
        bites++;
        if (read.includes("red")) red++;
      }
      expect(bites, m.id).toBeGreaterThan(0);
      expect(red, `${m.id} never red`).toBeGreaterThan(0);
    }
  });
});
