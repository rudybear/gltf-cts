import { Doc } from "../builder/doc";
import { sha256hex } from "../builder/bytes";
import { encodePng } from "../raster/png";
import type { RGBAImage } from "../raster/image";

export interface SamplerSpec {
  magFilter?: number;
  minFilter?: number;
  wrapS?: number;
  wrapT?: number;
}
export interface MaterialDef {
  name: string;
  baseColorFactor?: [number, number, number, number];
  image?: { name: string; image: RGBAImage };
  /** Sampler for `image`; `null`/undefined = no sampler object on the texture. */
  sampler?: SamplerSpec | null;
}
export interface NodeDef {
  name: string;
  mesh?: number;
  translation?: [number, number, number];
  children?: number[];
}
export interface UvRect {
  u: [number, number];
  v: [number, number];
}

/** Doc + deduplicating caches for images, samplers, textures, materials and meshes. */
export class SceneBuilder {
  readonly doc: Doc;
  private cache = new Map<string, number>();
  private usedImageNames = new Set<string>();

  constructor(opts: { minVersion?: "2.0" | "2.1"; extensionsUsed?: string[]; extensionsRequired?: string[] } = {}) {
    this.doc = new Doc({ version: opts.minVersion === "2.1" ? "2.1" : "2.0" });
    const used = [...new Set([...(opts.extensionsUsed ?? []), ...(opts.extensionsRequired ?? [])])];
    if (used.length) this.doc.json.extensionsUsed = used;
    if (opts.extensionsRequired?.length) this.doc.json.extensionsRequired = [...opts.extensionsRequired];
  }

  private intern(key: string, make: () => number): number {
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const v = make();
    this.cache.set(key, v);
    return v;
  }

  image(name: string, img: RGBAImage): number {
    const png = encodePng(img);
    return this.intern(`image:${sha256hex(png)}`, () => {
      let n = name;
      for (let i = 2; this.usedImageNames.has(n); i++) n = `${name}_${i}`;
      this.usedImageNames.add(n);
      return this.doc.addImage(n, png);
    });
  }

  sampler(s: SamplerSpec): number {
    const def: Record<string, number> = {};
    for (const k of ["magFilter", "minFilter", "wrapS", "wrapT"] as const) if (s[k] !== undefined) def[k] = s[k]!;
    return this.intern(`sampler:${JSON.stringify(def)}`, () => this.doc.push("samplers", def));
  }

  texture(image: number, sampler: number | null): number {
    return this.intern(`texture:${image}:${sampler}`, () =>
      this.doc.push("textures", sampler === null ? { source: image } : { sampler, source: image })
    );
  }

  /** Plain PBR material: metallic 0, roughness 1. */
  material(def: MaterialDef): number {
    const pbr: Record<string, unknown> = {};
    if (def.baseColorFactor) pbr.baseColorFactor = def.baseColorFactor;
    if (def.image) {
      const img = this.image(def.image.name, def.image.image);
      const smp = def.sampler ? this.sampler(def.sampler) : null;
      pbr.baseColorTexture = { index: this.texture(img, smp) };
    }
    pbr.metallicFactor = 0;
    pbr.roughnessFactor = 1;
    const mat = { name: def.name, pbrMetallicRoughness: pbr };
    return this.intern(`material:${JSON.stringify(mat)}`, () => this.doc.push("materials", mat));
  }

  /** Quad of size w x h centred on the origin in the XY plane, facing +Z, optional UV rect. */
  quadMesh(name: string, w: number, h: number, material: number, uv?: UvRect): number {
    const key = `mesh:${name}:${w}:${h}:${material}:${JSON.stringify(uv ?? null)}`;
    return this.intern(key, () => {
      const hw = w / 2;
      const hh = h / 2;
      const pos = this.doc.addPositions([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0], [-hw, -hh, 0], [hw, hh, 0]);
      const nrm = this.doc.addFloats([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], "VEC3");
      const attributes: Record<string, number> = { POSITION: pos, NORMAL: nrm };
      if (uv) {
        const at = (s: number, t: number) => [uv.u[0] + (uv.u[1] - uv.u[0]) * s, uv.v[0] + (uv.v[1] - uv.v[0]) * t];
        // BL, BR, TR, TL; t runs from the top edge downwards
        attributes.TEXCOORD_0 = this.doc.addTexCoords([...at(0, 1), ...at(1, 1), ...at(1, 0), ...at(0, 0)]);
      }
      const indices = this.doc.addIndices16([0, 1, 2, 0, 2, 3]);
      return this.doc.push("meshes", { name, primitives: [{ attributes, indices, material, mode: 4 }] });
    });
  }

  node(def: NodeDef): number {
    const n: Record<string, unknown> = { name: def.name };
    if (def.mesh !== undefined) n.mesh = def.mesh;
    if (def.translation && def.translation.some((x) => x !== 0)) n.translation = def.translation;
    if (def.children?.length) n.children = def.children;
    return this.doc.push("nodes", n);
  }

  /** Finalise: a single scene containing `roots`. */
  finish(sceneName: string, roots: number[]): Doc {
    this.doc.json.scene = 0;
    this.doc.json.scenes = [{ name: sceneName, nodes: roots }];
    return this.doc;
  }
}
