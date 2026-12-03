/**
 * Uri_DataUrl (uri.dataUrl, audit G05, glTF-Sample-Assets issue #306 "Tricky Data URL tests"): the `data:` URL scheme (RFC 2397) of buffers and images.
 * Specification.adoc l.530-545 (Data URLs), l.1031 (buffer media type MUST be application/gltf-buffer or application/octet-stream).
 *
 * target     buffer: POSITION + TEXCOORD_0 of the check plate live in buffer 1, a data URL (indices, NORMAL, backplate and X plate stay in buffer 0);
 *            image: the check plate's atlas image is a data URL.
 * scheme     `data:`, `DATA:`, `dAtA:` - the scheme is case-insensitive (RFC 3986 3.1), so all must be treated equally (issue #306).
 * payload    base64 (`;base64,`), percent (no `;base64`: EVERY byte percent-encoded, `%00%01...`, the issue's example) and percent-literal (printable unreserved
 *            ASCII left as is, everything else lower-case hex percent-encoded: a decoder that only handles "%XX for every byte" breaks).
 * mediaType  primary (application/octet-stream | image/png) or alternate (application/gltf-buffer | Image/PNG: media types are case-insensitive).
 * A viewer that cannot decode the URL gets zeros (buffer: collapsed plate) or the red X atlas (image), so the check does not show. The embedded glTF is the
 * rendition the harness loads; GLB cannot carry a data-URL buffer or image without a validator warning, so only glTF / glTF-Embedded are emitted.
 */
import { b64 } from "../../builder/bytes";
import { ATLAS_BL } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { mutant, plateGeometryBytes, plateInBuffer1, standardPlate } from "./common";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SCHEMES = { lower: "data:", upper: "DATA:", mixed: "dAtA:" } as const;
type Scheme = keyof typeof SCHEMES;
const MEDIA = {
  buffer: { primary: "application/octet-stream", alternate: "application/gltf-buffer" },
  image: { primary: "image/png", alternate: "Image/PNG" }
} as const;

const hex = (b: number, upper: boolean): string => `%${b.toString(16).padStart(2, "0")}`[upper ? "toUpperCase" : "toLowerCase"]();
function payload(bytes: Uint8Array, kind: string): string {
  if (kind === "base64") return `;base64,${b64(bytes)}`;
  if (kind === "percent") return `,${Array.from(bytes, (b) => hex(b, true)).join("")}`;
  const unreserved = (b: number) => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || b === 0x2d || b === 0x2e || b === 0x5f || b === 0x7e;
  return `,${Array.from(bytes, (b) => (unreserved(b) ? String.fromCharCode(b) : hex(b, false))).join("")}`;
}
export function dataUrl(bytes: Uint8Array, p: { scheme: Scheme; payload: string; media: string }): string {
  return `${SCHEMES[p.scheme]}${p.media}${payload(bytes, p.payload)}`;
}
const spelling = (p: Params) => ({ scheme: p.scheme as Scheme, payload: p.payload as string, media: (MEDIA[p.target as "buffer" | "image"] as Record<string, string>)[p.mediaType as string] });
const stdUrl = (bytes: Uint8Array, media: string): string => `data:${media};base64,${b64(bytes)}`;

/** The canonical data URL of a mutant's "undecodable" replacement: zeros for a buffer, the X plate's own atlas for the image. */
function undecodable(j: GltfJson, target: string): void {
  if (target === "buffer") {
    const len = j.buffers[1].byteLength;
    j.buffers[1].uri = stdUrl(new Uint8Array(len), "application/octet-stream");
  } else {
    const x = j.materials.find((m: any) => m.name === "x").pbrMetallicRoughness.baseColorTexture;
    const check = j.materials.find((m: any) => m.name === "geom_atlas_bl").pbrMetallicRoughness.baseColorTexture;
    j.images[j.textures[check.index].source].uri = j.images[j.textures[x.index].source].uri;
  }
}

export const uriDataUrl: FeatureModule = registerFeature({
  id: "uri.dataUrl",
  group: "Uri_DataUrl",
  summary: "data: URLs of a buffer and an image: scheme in any letter case, base64 or percent-encoded payload, either media type. The plate shows the check only if the URL was decoded.",
  axes: [
    { name: "target", values: ["buffer", "image"] },
    { name: "scheme", values: ["lower", "upper", "mixed"], describe: (v) => SCHEMES[v as Scheme] },
    { name: "payload", values: ["base64", "percent", "percent-literal"] },
    { name: "mediaType", values: ["primary", "alternate"] }
  ],
  valid: (p) => (p.mediaType === "alternate" && p.scheme !== "lower" ? "the alternate media type is only combined with the lower-case scheme" : true),
  unsupportedFormats: () => ["glTF-Binary"], // a data URL buffer / image inside a GLB draws a validator warning (DATA_URI_GLB)
  oracle: "occlude",
  sheet: false,
  covers: ["behaviour.data-uri", "behaviour.data-url-scheme-case", "behaviour.data-url-percent-encoded", "behaviour.data-url-media-type", "buffer.uri", "image.uri"],
  coverWhere: {
    "behaviour.data-uri": "implicit",
    "behaviour.data-url-scheme-case": { scheme: ["upper", "mixed"] },
    "behaviour.data-url-percent-encoded": { payload: ["percent", "percent-literal"] },
    "behaviour.data-url-media-type": { mediaType: ["alternate"] },
    "buffer.uri": { target: ["buffer"] },
    "image.uri": { target: ["image"] }
  },
  build(p, cell) {
    if (p.target === "buffer") plateInBuffer1(cell, { json: { uri: dataUrl(plateGeometryBytes(), spelling(p)) } });
    else standardPlate(cell);
  },
  finalize(p: Params, doc) {
    if (p.target !== "image") return;
    const img = doc.images.find((i) => i.name === ATLAS_BL)!;
    img.uriOverride = dataUrl(img.bytes, spelling(p));
  },
  mutants: [
    mutant({ id: "scheme-case-sensitive", description: "Viewer matches the scheme case-sensitively: DATA: / dAtA: URLs are not data URLs (buffer reads zeros, image fails to load)", effective: (p) => p.scheme !== "lower", rewrite: (j, p) => undecodable(j, p.target as string) }),
    mutant({ id: "no-percent-decoding", description: "Viewer only decodes base64 data URLs (a payload without ;base64 is not decoded)", effective: (p) => p.payload !== "base64", rewrite: (j, p) => undecodable(j, p.target as string) }),
    mutant({ id: "media-type-case-or-alias-rejected", description: "Viewer accepts only the canonical media type (application/octet-stream, image/png exactly)", effective: (p) => p.mediaType === "alternate", rewrite: (j, p) => undecodable(j, p.target as string) })
  ]
});
