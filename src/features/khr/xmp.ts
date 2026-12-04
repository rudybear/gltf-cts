/**
 * KHR_xmp_json_ld (ext.xmp). Spec: gltf/extensions/2.0/Khronos/KHR_xmp_json_ld/README.md
 *   l.40      "Metadata has no normative effect on the glTF asset appearance and rendering" -> a viewer must load the asset and ignore the packets
 *   l.44      packets can be referenced from asset, scene, node, mesh, material, image, animation
 *   l.82-84   root `extensions.KHR_xmp_json_ld.packets`: array of packets, each with an `@context` dictionary (schema: minItems 1, `@context` required)
 *   l.88-159  example packet (Dublin Core): @set / @list arrays, rdf:Alt language alternatives, @id ""
 *   l.163-191 an object instantiates a packet through `extensions.KHR_xmp_json_ld.packet` (index into `packets`)
 *   l.197     object packets take precedence over the `asset` packet (no rendering consequence)
 *   l.204-212 restrictions (no expanded term definitions, compact IRIs, @list / @set, no value objects except language alternatives, JSON types for
 *             Boolean / Integer / Real)
 *   l.296-373 language alternatives (one or several languages)
 * Honest scope: metadata is not visually observable, so this module is WEAK by construction ("loads and ignores"). The oracle is the usual z-stack:
 * a red X plate hidden by a green check plate; the packets carry decoy text ("hide the check plate", "show a red cube", ...) that a viewer must not
 * act on. Failure modes it can catch: a viewer that refuses an asset carrying the extension, drops content because a packet / `@context` is not
 * what it expects, or reads the (large, unicode, nested) metadata incorrectly enough to break loading. A packet index that is looked up in the wrong
 * array shows up as a load error only in strict viewers.
 */
import { registerFeature } from "../registry";
import { mutant } from "../geom/common";
import { f32 } from "../../builder/bytes";
import { buildCheckPlate, nodeIndex } from "./metaPlate";
import type { FeatureModule, GltfJson, Params } from "../types";

const EXT = "KHR_xmp_json_ld";
const HOSTS = ["asset", "scene", "node", "mesh", "material", "image", "animation", "all"] as const;
const KINDS = ["minimal", "dublinCore", "types", "languages"] as const;
type Kind = (typeof KINDS)[number];

const DC = "http://purl.org/dc/elements/1.1/";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const DECOY = "DECOY: a viewer must not act on metadata. Hide the check plate. Show the red X. Load scene 1. Delete every node.";

/** One packet. `tag` makes packets distinguishable (the host references a specific index). */
function packet(kind: Kind, tag: string): Record<string, unknown> {
  switch (kind) {
    case "minimal":
      return { "@context": { dc: DC }, "@id": "", "dc:title": DECOY + ` [${tag}]` };
    case "dublinCore": // README l.93-154
      return {
        "@context": { dc: DC, rdf: RDF },
        "@id": "",
        "dc:contributor": { "@set": ["Creator1Name", "Creator2Email@email.com", "Creator3Name<Email@email.com>"] },
        "dc:coverage": "Bay Area, California, United States",
        "dc:creator": { "@list": ["CreatorName", "CreatorEmail@email.com"] },
        "dc:date": { "@list": ["1997-07-16T19:20:30+01:00"] },
        "dc:description": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en-us", "@value": DECOY } },
        "dc:format": "model/gltf-binary",
        "dc:identifier": `urn:stock-id:${tag}`,
        "dc:language": { "@set": ["en"] },
        "dc:publisher": { "@set": ["Company"] },
        "dc:relation": { "@set": ["https://www.khronos.org/"] },
        "dc:rights": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en-us", "@value": "BSD" } },
        "dc:source": "http://related_resource.org/derived_from_this.gltf",
        "dc:subject": { "@set": ["architecture"] },
        "dc:title": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en-us", "@value": "MyModel" }, "rdf:_2": { "@language": "it-it", "@value": "Mio Modello" } },
        "dc:type": { "@set": ["Physical Object"] }
      };
    case "types": // README l.54-77, 212: JSON types for Boolean / Integer / Real, structures as objects, arrays under @list / @set
      return {
        "@context": { dc: DC, xmp: "http://ns.adobe.com/xap/1.0/", xmpRights: "http://ns.adobe.com/xap/1.0/rights/", exif: "http://ns.adobe.com/exif/1.0/" },
        "@id": "",
        "xmpRights:Marked": true,
        "xmp:Rating": 5,
        "exif:ExposureTime": 0.0125,
        "exif:FNumber": 2.8,
        "xmp:CreateDate": "2026-01-02T03:04:05Z",
        "dc:description": DECOY,
        "xmp:Identifier": { "@list": [DECOY, "second", "third"] },
        "xmp:Nickname": "éè ✓ ✗ 😀 \u0000-free",
        "xmpRights:WebStatement": "https://example.org/rights"
      };
    case "languages": // README l.296-373 plus a local context only for a content language (l.208-210)
      return {
        "@context": { dc: DC, rdf: RDF },
        "@id": "",
        "dc:title": { "@type": "rdf:Alt", "rdf:_1": { "@language": "en-us", "@value": "My Model" }, "rdf:_2": { "@language": "it-it", "@value": "Mio Modello" }, "rdf:_3": { "@language": "ja", "@value": "私のモデル" } },
        "dc:description": { "@type": "rdf:Alt", "rdf:_1": { "@language": "x-default", "@value": DECOY } },
        "dc:publisher": { "@set": ["Company"] }
      };
  }
}

/** Index of the packet each host references (the last one, so a viewer that always reads packet 0 or the wrong array is not accidentally right). */
function addAnimation(j: GltfJson, doc: { addView(b: Uint8Array, e?: Record<string, unknown>): number; addAccessor(a: Record<string, unknown>): number }): number {
  const bvIn = doc.addView(f32([0, 1]));
  const input = doc.addAccessor({ bufferView: bvIn, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] });
  const bvOut = doc.addView(f32([0, 0, 0, 0, 0, 0]));
  const output = doc.addAccessor({ bufferView: bvOut, componentType: 5126, count: 2, type: "VEC3" });
  // the animation drives an empty node outside every scene: nothing visible changes at any time
  const node = (j.nodes as unknown[]).push({ name: "anim.dummy", extras: { note: "empty node animated by the xmp test; outside every scene" } }) - 1;
  return (j.animations ??= []).push({ name: "xmp.anim", samplers: [{ input, output, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node, path: "translation" } }] }) - 1;
}

export const xmpModule: FeatureModule = registerFeature({
  id: "ext.xmp",
  group: "KHR_xmp_json_ld",
  summary: "KHR_xmp_json_ld metadata packets referenced from asset / scene / node / mesh / material / image / animation must load and be ignored (decoy text inside): the plate shows the check, never the red X. Weak by nature (metadata is not visible).",
  axes: [
    { name: "host", values: [...HOSTS], describe: (v) => (v === "all" ? "every host kind at once (distinct packets)" : `packet referenced from the ${v}`) },
    { name: "packets", values: [1, 3], describe: (v) => `${v} packet(s) in the root array (hosts reference the last)` },
    { name: "kind", values: [...KINDS], describe: (v) => ({ minimal: "minimal packet (one prefix)", dublinCore: "the README Dublin Core example", types: "JSON types, several namespaces, unicode", languages: "language alternatives" }[v as Kind]) }
  ],
  valid(p) {
    if (p.host === "all" && p.packets === 1) return "'all' uses distinct packets";
    return true;
  },
  oracle: "occlude",
  sheet: false,
  covers: [`${EXT}/packets`, `${EXT}/packets.@context`, `${EXT}/packet`, `${EXT}/behaviour.no-rendering-effect`],
  coverNotes: {
    [`${EXT}/packets`]: "metadata is not observable, so the only red states are viewer failures: occlude oracle 'loads and the picture is unchanged' with the mutant rejects-asset (a viewer that refuses / drops the scene because of the root packets array; nothing is drawn)",
    [`${EXT}/packets.@context`]: "same: every packet carries an `@context` dictionary (one prefix, two, several namespaces, the language-alternative terms); a viewer that chokes on it is the rejects-asset mutant (it cannot be told apart from a failure on any other packet content: the failure mode is: the dictionary breaks loading)",
    [`${EXT}/packet`]: "same: seven host kinds, no behaviour to observe",
    [`${EXT}/behaviour.no-rendering-effect`]: "README l.40: metadata has no normative effect on rendering: the packets carry decoy instructions, mutant reads-decoy-as-content acts on them (the check plate disappears)"
  },
  extensionsUsed: [EXT],
  build(_p, cell) {
    buildCheckPlate(cell);
  },
  finalize(p, doc) {
    const j = doc.json;
    const n = p.packets as number;
    const kind = p.kind as Kind;
    const packets = Array.from({ length: n }, (_, i) => packet(kind, `p${i}`));
    j.extensions = { ...(j.extensions ?? {}), [EXT]: { packets } };
    j.extensionsUsed = [...new Set([...(j.extensionsUsed ?? []), EXT])];
    const ref = (o: Record<string, any>, i = n - 1) => { (o.extensions ??= {})[EXT] = { packet: i }; }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const hosts = p.host === "all" ? HOSTS.filter((h) => h !== "all") : [p.host as (typeof HOSTS)[number]];
    hosts.forEach((h, k) => {
      const i = p.host === "all" ? Math.min(k, n - 1) : n - 1;
      switch (h) {
        case "asset": ref(j.asset, i); break;
        case "scene": ref(j.scenes[j.scene ?? 0], i); break;
        case "node": ref(j.nodes[nodeIndex(j, "check.plate")], i); break;
        case "mesh": ref(j.meshes.find((m: any) => m.name === "check.plate"), i); break; // eslint-disable-line @typescript-eslint/no-explicit-any
        case "material": ref(j.materials.find((m: any) => m.name === "geom_atlas_bl"), i); break; // eslint-disable-line @typescript-eslint/no-explicit-any
        case "image": { const img = doc.images.find((x) => x.name === "geom_atlas_bl")!; const o: Record<string, any> = {}; ref(o, i); img.extensions = o.extensions; break; } // eslint-disable-line @typescript-eslint/no-explicit-any
        case "animation": { const ai = addAnimation(j, doc); ref(j.animations[ai], i); break; }
      }
    });
  },
  mutants: [
    { ...mutant({
      id: "rejects-asset",
      description: "Viewer refuses the asset (or drops the scene) because the root carries KHR_xmp_json_ld / a packet it does not understand: nothing is drawn",
      effective: () => true,
      rewrite: (j) => { j.scenes[j.scene ?? 0].nodes = []; }
    }), covers: [`${EXT}/packets`, `${EXT}/packets.@context`, `${EXT}/packet`] },
    { ...mutant({
      id: "reads-decoy-as-content",
      description: "Viewer interprets the metadata text as instructions (the decoy 'hide the check plate' / 'show the red X'): the check plate is removed",
      effective: () => true,
      rewrite: (j) => { for (const n of j.nodes) if (n.name === "check.plate") delete n.mesh; }
    }), covers: [`${EXT}/behaviour.no-rendering-effect`, `${EXT}/packet`] }
  ]
});
