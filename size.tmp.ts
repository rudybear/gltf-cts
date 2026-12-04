import { generateSuite } from "./src";
import { publishedSuite } from "./src/publish";
const s = generateSuite();
const pub = publishedSuite(s);
const sum = (m: Map<string, Uint8Array>, pre: RegExp) => [...m].filter(([k]) => pre.test(k)).reduce((a, [, v]) => a + v.length, 0);
const mb = (n: number) => (n / 1e6).toFixed(2) + " MB";
console.log("all matrix", mb(sum(s.files, /Matrix_/)), "published matrix", mb(sum(pub.files, /Matrix_/)), "published total", mb([...pub.files.values()].reduce((a, v) => a + v.length, 0)));
console.log("published matrix tests", pub.tests.filter((t) => t.featureId.startsWith("matrix.")).length, "all matrix tests", s.tests.filter((t) => t.featureId.startsWith("matrix.")).length);
for (const w of ["static", "anim.step", "ia.set", "ia.interpolate", "ia.animStart", "ia.variable"]) {
  const names = new Set(pub.tests.filter((t) => t.featureId.startsWith("matrix.") && t.params.writer === w).map((t) => t.name));
  console.log(w, names.size, mb([...pub.files].filter(([k]) => [...names].some((n) => k.includes(`/${n}/`))).reduce((a, [, v]) => a + v.length, 0)));
}
