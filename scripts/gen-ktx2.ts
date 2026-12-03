/** Regenerate (default) or verify (`--check`) src/features/khr/blobs/basisuBlobs.ts. */
import fs from "node:fs";
import { encodeAll, moduleText } from "./ktx2Blobs";

const file = new URL("../src/features/khr/blobs/basisuBlobs.ts", import.meta.url);
const text = moduleText(await encodeAll());
if (process.argv.includes("--check")) {
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) {
    console.error("basisuBlobs.ts is stale: run `pnpm tsx scripts/gen-ktx2.ts`");
    process.exit(1);
  }
  console.log("basisuBlobs.ts is up to date");
} else {
  fs.writeFileSync(file, text);
  console.log(`wrote ${file.pathname} (${text.length} bytes)`);
}
