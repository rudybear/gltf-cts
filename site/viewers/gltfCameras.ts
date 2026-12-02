/** Camera list of a glTF / GLB (parsed from its JSON, no engine needed): names by glTF camera index. */
export function cameraNames(bytes: Uint8Array, kind: "glb" | "gltf"): string[] {
  try {
    let text: string;
    if (kind === "glb") {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      // 12-byte header, then the JSON chunk: length, type 0x4E4F534A, data
      text = new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true)));
    } else text = new TextDecoder().decode(bytes);
    const cams = (JSON.parse(text) as { cameras?: { name?: string; type?: string }[] }).cameras ?? [];
    return cams.map((c, i) => `${i}: ${c.name ?? c.type ?? "camera"}`);
  } catch {
    return [];
  }
}
