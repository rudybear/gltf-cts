declare module "gltf-validator" {
  interface Report {
    issues: { messages: { code: string; message: string; pointer?: string; severity: 0 | 1 | 2 | 3 }[] };
  }
  const validator: {
    validateBytes(data: Uint8Array, options?: Record<string, unknown>): Promise<Report>;
  };
  export default validator;
}
