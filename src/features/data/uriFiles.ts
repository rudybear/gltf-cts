/**
 * Uri_Relative (uri.relative, audit G06; glTF-Sample-Assets issue #283 / glTF#2245): relative-path references to external files (Specification.adoc l.561-615).
 * An image or the buffer is an external file whose `uri` is spelled in a way that must be resolved by RFC 3986 / 3987 reference resolution and percent-decoding:
 *   plain          control: `tex.png`
 *   space          `tex%20ture.png` -> file `tex ture.png`
 *   pct-lower      `tex-%c3%a9.png` (lower-case hex digits) -> `tex-é.png`
 *   unicode-pct    `tex-%C3%A9t%C3%A9-%E6%97%A5%E6%9C%AC.png` -> `tex-été-日本.png`
 *   unicode-raw    `tex-été.png`: a raw (non-percent-encoded) non-ASCII IRI reference (l.575-581) -> the same name
 *   reserved       `a%23b+c%25d.png` -> `a#b+c%d.png` ('#' and '%' must be percent-encoded; '+' is a plain character in a path)
 *   subdir         `sub/dir/tex.png`
 *   dot-slash      `./sub/tex.png`
 *   dot-dot        `sub/../tex.png` (not normalized: l.600 says paths SHOULD be normalized, but a non-normalized path is still valid)
 * Each cell has DECOY files next to the real one. A viewer that does not decode (or mis-resolves) the uri opens the decoy instead, which is the red X image
 * (target image) or a buffer whose check plate is off to the side (target buffer):
 *   percent forms  decoy = a file literally named like the uri string (`tex%20ture.png`); the mutant requests the uri with every `%` re-encoded as `%25`
 *                  (what a loader that treats the uri as a file path and then percent-encodes it for the request does), which an http server decodes once to
 *                  exactly that literal name;
 *   unicode-raw    decoy = the UTF-8 bytes read as Latin-1 (`tex-Ã©tÃ©.png`, mojibake);
 *   subdir / dot   decoy = the base name at the directory root, or `sub/tex.png`: a loader that flattens the path or drops a `..` segment.
 * Only the multi-file glTF layout exists for these assets (`external: "glTF"`): the render harness serves the directory over http and every engine's own loader
 * resolves the uris. NOTE on hosting: the decoys are files whose names contain a literal `%`; GitHub Pages (and any server) serves them at the double-encoded path
 * (`/tex%2520ture.png`), which is what the mutants request; a static host that decodes the request path TWICE would hand out the decoy for the correct request too.
 */
import { b64 } from "../../builder/bytes";
import { ATLAS_TL } from "../geom/common";
import { registerFeature } from "../registry";
import type { FeatureModule, GltfJson, Params } from "../types";
import { checkPositionOffset, mutant, shiftedPositions, standardPlate } from "./common";

void b64;
interface Form {
  /** File path in the format directory (without the extension) pieces: name incl. directories, relative to the .gltf. */
  file: string;
  uri: string;
  /** Decoy file path and the uri a non-decoding / mis-resolving loader requests. */
  decoy: string;
  broken: string;
  why: string;
}
const dbl = (s: string) => s.replace(/%/g, "%25");
const FORMS: Record<string, (ext: string) => Form> = {
  plain: (e) => ({ file: `tex.${e}`, uri: `tex.${e}`, decoy: `tex.decoy.${e}`, broken: `tex.decoy.${e}`, why: "control (the viewer resolved a different file)" }),
  space: (e) => ({ file: `tex ture.${e}`, uri: `tex%20ture.${e}`, decoy: `tex%20ture.${e}`, broken: dbl(`tex%20ture.${e}`), why: "percent-decoding is skipped" }),
  "pct-lower": (e) => ({ file: `tex-é.${e}`, uri: `tex-%c3%a9.${e}`, decoy: `tex-%c3%a9.${e}`, broken: dbl(`tex-%c3%a9.${e}`), why: "lower-case percent escapes are not decoded" }),
  "unicode-pct": (e) => ({ file: `tex-été-日本.${e}`, uri: `tex-%C3%A9t%C3%A9-%E6%97%A5%E6%9C%AC.${e}`, decoy: `tex-%C3%A9t%C3%A9-%E6%97%A5%E6%9C%AC.${e}`, broken: dbl(`tex-%C3%A9t%C3%A9-%E6%97%A5%E6%9C%AC.${e}`), why: "percent-encoded UTF-8 is not decoded" }),
  "unicode-raw": (e) => ({ file: `tex-été.${e}`, uri: `tex-été.${e}`, decoy: `tex-Ã©tÃ©.${e}`, broken: `tex-Ã©tÃ©.${e}`, why: "the raw UTF-8 name is mangled (read as Latin-1)" }),
  reserved: (e) => ({ file: `a#b+c%d.${e}`, uri: `a%23b+c%25d.${e}`, decoy: `a%23b+c%25d.${e}`, broken: dbl(`a%23b+c%25d.${e}`), why: "%23 and %25 are not decoded" }),
  subdir: (e) => ({ file: `sub/dir/tex.${e}`, uri: `sub/dir/tex.${e}`, decoy: `tex.${e}`, broken: `tex.${e}`, why: "the directory part is dropped" }),
  "dot-slash": (e) => ({ file: `sub/tex.${e}`, uri: `./sub/tex.${e}`, decoy: `tex.${e}`, broken: `tex.${e}`, why: "the ./ prefix confuses the directory handling" }),
  "dot-dot": (e) => ({ file: `tex.${e}`, uri: `sub/../tex.${e}`, decoy: `sub/tex.${e}`, broken: `sub/tex.${e}`, why: "the .. segment is dropped instead of resolved" })
};

const bytesOf = (doc: { images: { name: string; bytes: Uint8Array }[] }, name: string): Uint8Array => doc.images.find((i) => i.name === name)!.bytes;
const targetUri = (j: GltfJson, target: string): { uri: string; set(u: string): void } => {
  const holder = target === "buffer" ? j.buffers[0] : j.images[j.images.findIndex((i: any) => i.name === "geom_atlas_bl")]; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { uri: holder.uri, set: (u) => (holder.uri = u) };
};

export const uriRelative: FeatureModule = registerFeature({
  id: "uri.relative",
  group: "Uri_Relative",
  summary: "Relative uri of an external image / buffer: percent-encoded (upper / lower case hex), raw and encoded non-ASCII, reserved characters, sub-directories, ./ and ../. Decoy files next to the real one carry the red X.",
  axes: [
    { name: "target", values: ["image", "buffer"] },
    { name: "form", values: Object.keys(FORMS) }
  ],
  oracle: "occlude",
  external: "glTF",
  unsupportedFormats: () => ["glTF-Binary", "glTF-Embedded"],
  sheet: false,
  covers: ["behaviour.external-uri", "behaviour.uri-percent-decoding", "behaviour.uri-non-ascii", "behaviour.uri-path-segments", "image.uri", "buffer.uri"],
  coverWhere: {
    "behaviour.external-uri": "implicit",
    "behaviour.uri-percent-decoding": { form: ["space", "pct-lower", "unicode-pct", "reserved"] },
    "behaviour.uri-non-ascii": { form: ["pct-lower", "unicode-pct", "unicode-raw"] },
    "behaviour.uri-path-segments": { form: ["subdir", "dot-slash", "dot-dot"] },
    "image.uri": { target: ["image"] },
    "buffer.uri": { target: ["buffer"] }
  },
  coverNotes: {
    "behaviour.external-uri": "the render harness loads these assets from an http server over the multi-file glTF directory, so the engine's own uri resolution is what is tested",
    "behaviour.uri-path-segments": "a non-normalized path (sub/../tex.png) is valid but SHOULD be normalized by writers (l.600); the cell is a robustness check of the reader"
  },
  build(p, cell) {
    standardPlate(cell);
    void p;
  },
  finalize(p: Params, doc) {
    const f = FORMS[p.form as string](p.target === "image" ? "png" : "bin");
    if (p.target === "image") {
      const img = doc.images.find((i) => i.name === "geom_atlas_bl")!;
      img.external = { uri: f.uri, file: f.file };
      doc.extraFiles.set(f.decoy, bytesOf(doc, ATLAS_TL)); // the red X atlas
    } else {
      doc.buffer0External = { uri: f.uri, file: f.file };
      doc.extraFiles.set(f.decoy, shiftedPositions(doc.bin(), checkPositionOffset(doc.json))); // the plate is off to the side
    }
  },
  mutants: [
    mutant({
      id: "uri-resolved-wrongly",
      description: "Viewer resolves the uri to a different file (the decoy next to the real one): percent escapes not decoded, non-ASCII mangled, directory or .. segment dropped",
      effective: () => true,
      rewrite: (j, p) => {
        const f = FORMS[p.form as string](p.target === "image" ? "png" : "bin");
        targetUri(j, p.target as string).set(f.broken);
      }
    })
  ]
});
