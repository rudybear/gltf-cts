/**
 * Regenerates (or with `--check` verifies) the precomputed compressed blobs under src/features/khr/blobs/ used by the
 * KHR_draco_mesh_compression and KHR_meshopt_compression modules. The core never links an encoder: it embeds these bytes.
 *
 *   pnpm gen:compressed            write the blob files
 *   pnpm gen:compressed --check    exit 1 when a committed file differs from a fresh encode (also run by tests/compressedBlobs.test.ts)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateFiles } from "./compressedCodec";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");
const files = await generateFiles();
let stale = 0;
for (const [rel, text] of Object.entries(files)) {
  const file = path.join(root, rel);
  const have = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
  if (check) {
    if (have !== text) { console.error(`STALE ${rel}`); stale++; } else console.log(`ok    ${rel}`);
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${rel} (${text.length} bytes)`);
  }
}
process.exit(stale ? 1 : 0);
