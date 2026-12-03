/** The KTX2 blobs of KHR_texture_basisu: encoding x mip chain x content kind (browser-safe constants shared with the encoder script). */
export type BasisuEncoding = "uastc" | "uastcRaw" | "etc1s";
export interface BasisuVariant { encoding: BasisuEncoding; mips: boolean; kind: "check" | "alpha" }
export const ENCODINGS: BasisuEncoding[] = ["uastc", "uastcRaw", "etc1s"];
export const blobKey = (v: BasisuVariant): string => `${v.encoding}.${v.mips ? "mips" : "nomips"}.${v.kind}`;
export const BASISU_VARIANTS: BasisuVariant[] = [
  ...ENCODINGS.flatMap((encoding) => [true, false].map((mips) => ({ encoding, mips, kind: "check" as const }))),
  // alpha (RGBA) textures: a single mip chain per encoding, raw UASTC is left out
  ...(["uastc", "etc1s"] as const).map((encoding) => ({ encoding, mips: true, kind: "alpha" as const }))
];
