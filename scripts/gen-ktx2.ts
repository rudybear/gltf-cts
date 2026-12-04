/** Regenerate (default) or verify (`--check`) src/features/khr/blobs/basisuBlobs.ts and basisuLinearBlobs.ts. */
import fs from "node:fs";
import { encodeAll, encodeLinear, linearModuleText, moduleText } from "./ktx2Blobs";

const files: [URL, string][] = [
  [new URL("../src/features/khr/blobs/basisuBlobs.ts", import.meta.url), moduleText(await encodeAll())],
  [new URL("../src/features/khr/blobs/basisuLinearBlobs.ts", import.meta.url), linearModuleText(await encodeLinear())]
];
for (const [file, text] of files) {
  if (process.argv.includes("--check")) {
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) {
      console.error(`${file.pathname} is stale: run \`pnpm tsx scripts/gen-ktx2.ts\``);
      process.exit(1);
    }
    console.log(`${file.pathname} is up to date`);
  } else {
    fs.writeFileSync(file, text);
    console.log(`wrote ${file.pathname} (${text.length} bytes)`);
  }
}
