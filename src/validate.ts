/** Node-only validator wrapper around the Khronos glTF-Validator npm package. */
import validator from "gltf-validator";

export interface Issue {
  code: string;
  message: string;
  pointer?: string;
  severity: 0 | 1 | 2 | 3; // error, warning, info, hint
}
export interface ValidationResult {
  name: string;
  errors: Issue[];
  warnings: Issue[];
  infos: Issue[];
}

/** Validate one .gltf/.glb. `readExternal` resolves relative resources (.bin/.png). */
export async function validateAsset(
  name: string,
  bytes: Uint8Array,
  readExternal: (uri: string) => Uint8Array | undefined
): Promise<ValidationResult> {
  const report = await validator.validateBytes(bytes, {
    uri: name,
    maxIssues: 0,
    externalResourceFunction: async (uri: string) => {
      const b = readExternal(decodeURIComponent(uri));
      if (!b) throw new Error(`missing external resource ${uri}`);
      return b;
    }
  });
  const msgs: Issue[] = report.issues.messages;
  return {
    name,
    errors: msgs.filter((m) => m.severity === 0),
    warnings: msgs.filter((m) => m.severity === 1),
    infos: msgs.filter((m) => m.severity >= 2)
  };
}

/** Validate every .gltf/.glb in an in-memory tree (relPath -> bytes). */
export async function validateTree(files: Map<string, Uint8Array>): Promise<ValidationResult[]> {
  const out: ValidationResult[] = [];
  for (const [rel, bytes] of [...files].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!/\.(gltf|glb)$/.test(rel)) continue;
    const dir = rel.slice(0, rel.lastIndexOf("/") + 1);
    out.push(await validateAsset(rel, bytes, (uri) => files.get(dir + uri)));
  }
  return out;
}
