/**
 * Host objects of the "extras / unknown property / unknown extension on every kind of object" modules (json.extras, ext.unknownHosts): the objects that the
 * standard plate does not contain (camera, skin, animation with a channel) are added as inert extras (not in the scene, no visible effect), then every host
 * object is looked up by kind.
 */
import { f32 } from "../../builder/bytes";
import { CT, type Doc } from "../../builder/doc";
import type { GltfJson } from "../types";

export const ALL_HOSTS = [
  "root", "asset", "scene", "node", "mesh", "primitive", "material", "texture", "sampler", "image", "accessor", "bufferView", "buffer",
  "camera", "skin", "animation", "channel", "channelTarget"
] as const;
export type AnyHost = (typeof ALL_HOSTS)[number];

/** Inert camera, skin and animation (one channel on a node outside the scene, constant zero translation): hosts only. */
export function addInertObjects(doc: Doc): void {
  const j = doc.json;
  const dummy = doc.push("nodes", { name: "inert.joint" }); // in no scene
  doc.push("cameras", { name: "inert.camera", type: "orthographic", orthographic: { xmag: 1, ymag: 1, zfar: 10, znear: 0.1 } });
  doc.push("skins", { name: "inert.skin", joints: [dummy] });
  const input = doc.addAccessor({ bufferView: doc.addView(f32([0, 1])), componentType: CT.f32, count: 2, type: "SCALAR", min: [0], max: [1] });
  const output = doc.addAccessor({ bufferView: doc.addView(f32([0, 0, 0, 0, 0, 0])), componentType: CT.f32, count: 2, type: "VEC3" });
  doc.push("animations", { name: "inert.animation", samplers: [{ input, output, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: dummy, path: "translation" } }] });
  void j;
}

const byName = (arr: any[], name: string): any => arr.find((x) => x.name === name); // eslint-disable-line @typescript-eslint/no-explicit-any

/** The host object of `host` (images / buffer 0 are produced by Doc.finish: their extra JSON goes through `images[i].props` / `Doc.buffer0Props`, so they return a collector). */
export function hostObject(doc: Doc, host: AnyHost): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const j: GltfJson = doc.json;
  const check = byName(j.meshes, "check.plate")!;
  const checkMat = byName(j.materials, "geom_atlas_bl")!;
  const tex = j.textures[checkMat.pbrMetallicRoughness.baseColorTexture.index];
  switch (host) {
    case "root": return j;
    case "asset": return j.asset;
    case "scene": return j.scenes[0];
    case "node": return byName(j.nodes, "check.plate")!;
    case "mesh": return check;
    case "primitive": return check.primitives[0];
    case "material": return checkMat;
    case "texture": return tex;
    case "sampler": return j.samplers[tex.sampler];
    case "accessor": return j.accessors[check.primitives[0].attributes.POSITION];
    case "bufferView": return j.bufferViews[j.accessors[check.primitives[0].attributes.POSITION].bufferView];
    case "camera": return j.cameras[0];
    case "skin": return j.skins[0];
    case "animation": return j.animations[0];
    case "channel": return j.animations[0].channels[0];
    case "channelTarget": return j.animations[0].channels[0].target;
    case "image": return imageHost(doc);
    case "buffer": return bufferHost(doc);
  }
}
/** A proxy-like collector: assigning properties stores them in the DocImage's `props` / `extensions` (the entry is generated at finish()). */
function collector(props: Record<string, unknown>, ext: () => Record<string, unknown>): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return new Proxy(props, {
    set(t, k, v) {
      if (k === "extensions") Object.assign(ext(), v as object);
      else t[k as string] = v;
      return true;
    },
    get: (t, k) => (k === "extensions" ? ext() : t[k as string])
  });
}
function imageHost(doc: Doc): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const img = doc.images.find((i) => i.name === "geom_atlas_bl")!;
  return collector((img.props ??= {}), () => (img.extensions ??= {}));
}
function bufferHost(doc: Doc): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const props = (doc.buffer0Props ??= {});
  return collector(props, () => ((props.extensions as Record<string, unknown>) ??= {}));
}
