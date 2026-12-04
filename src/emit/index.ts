import { pretty } from "../builder/bytes";
import type { Format } from "../builder/doc";
import type { Box, MarkerMeta, OracleKind } from "../oracle/types";
import type { InteractivitySpec, Params } from "../features/types";

export const GENERATOR_ID = "gltf-cts 0.1.0";
export const SPEC_VERSION = "2.0";

export const FORMAT_DIRS: Format[] = ["glTF", "glTF-Binary", "glTF-Embedded"];

export interface ManifestMutant {
  id: string;
  description: string;
  /** Params of the (defective) viewer this mutant models; differs from the test's params. */
  viewer: Params;
}

export interface ManifestEntry {
  name: string;
  group: string;
  featureId: string;
  layout: "cell" | "sheet";
  params: Params;
  /** Sheets only: the cells' names. */
  cells?: string[];
  oracle: OracleKind;
  bounds: Box;
  /** Animated tests: the animation times (seconds) at which the render check judges the asset; every one must be green. */
  times?: number[];
  /** KHR_materials_variants tests: the variant (root list index or name) to select before rendering (RenderRequest.variant). */
  variant?: number | string;
  /** Extensions the asset lists in `extensionsUsed` / `extensionsRequired` (the Coverage page joins renders to extensions through these). */
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  /** Staging hint: "lit" = the harness's fixed directional light instead of flat ambient; "asset" = no harness light at all (the asset's own lights only); "env" / "furnace": image-based staging. */
  lighting?: "lit" | "asset" | "env" | "furnace";
  /** "glb": the oracle depends on the container bytes, so the render harness loads the glTF-Binary file (and mutants rewrite its bytes). */
  container?: "glb";
  /** The render harness loads the main file of this format by URL from a server that serves the test directory (external files: uri forms, GLB with external resources). */
  external?: "glTF" | "glTF-Binary";
  /** The JSON text carries raw forms JSON.stringify cannot write (`4.0`, duplicate keys): the harness regenerates it from the document. */
  rawJson?: boolean;
  markers: MarkerMeta[];
  mutants: ManifestMutant[];
  /** Camera tests: the glTF camera (index into `cameras`) the viewer must render through (viewers do not choose it for you). */
  assetCamera?: number;
  /** Camera tests: viewport size in pixels the oracle assumes (effective aspect ratio = width / height). */
  viewport?: { width: number; height: number };
  /** KHR_interactivity assets: start the graph and tick it at `tickHz` (default 60) up to `duration` seconds before capturing. */
  interactivity?: InteractivitySpec;
  /** Render width in pixels (default 400 for a cell, 800 for a sheet). */
  pixelWidth?: number;
  /** test-index.json tags (default ["testing", "core"]). */
  tags?: string[];
  /** Corpus-style judge protocol file (`test-Json`) of an interactivity asset, relative to the output root. */
  testJson?: string;
  /** Format -> main file (path relative to the output root). */
  files: Partial<Record<Format, string>>;
  metadata: string;
}

export const pad = (n: number, width: number): string => String(n).padStart(width, "0");
export const testDir = (group: string, name: string): string => `Positive/${group}/${name}`;
export const mainFile = (group: string, name: string, format: Format): string =>
  `${testDir(group, name)}/${format}/${name}.${format === "glTF-Binary" ? "glb" : "gltf"}`;

export function metadataJson(opts: { name: string; group: string; summary: string }): Uint8Array {
  return pretty({
    version: 2,
    legal: [
      {
        license: "CC0-1.0",
        licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
        artist: "gltf-cts contributors",
        year: "2026",
        owner: "Public",
        what: "Everything",
        text: "Creative Commons Zero v1.0 Universal",
        spdx: "CC0-1.0",
        icon: "https://licensebuttons.net/p/zero/1.0/88x31.png"
      }
    ],
    tags: ["testing", "core"],
    // Placeholder: golden screenshots are rendered by a later milestone.
    screenshot: "screenshot/screenshot.png",
    name: opts.name,
    path: `./${testDir(opts.group, opts.name)}`,
    summary: opts.summary,
    createReadme: false
  });
}

export function manifestJson(tests: ManifestEntry[]): Uint8Array {
  return pretty({ generator: GENERATOR_ID, specVersion: SPEC_VERSION, tests });
}

/** Same shape as the Khronos interactivity corpus test-index.json. */
export function testIndexJson(tests: ManifestEntry[]): Uint8Array {
  return pretty(
    tests.map((t) => ({
      label: t.layout === "sheet" ? `${t.group} (sheet)` : `${t.group} ${paramText(t.params)}`,
      name: t.name,
      tags: t.tags ?? ["testing", "core"],
      variants: { ...t.files }
    }))
  );
}

export const paramText = (p: Params): string =>
  Object.entries(p).map(([k, v]) => `${k}=${v}`).join(", ");

export interface ReadmeAxisCol {
  name: string;
}
/** Per-group README: one row per model, a column per axis, links to the variants. */
export function groupReadme(group: string, summary: string, axes: string[], tests: ManifestEntry[], shots?: ReadonlySet<string>, shotSources?: ReadonlyMap<string, string>): Uint8Array {
  const link = (t: ManifestEntry, f: Format, label: string) =>
    t.files[f] ? `[${label}](${t.files[f]!.replace(`Positive/${group}/`, "")})` : "";
  // Thumbnail + failure-mode columns only when rendered screenshots exist (generate without rendering stays unchanged).
  const shot = (t: ManifestEntry, file: string) => (shots?.has(`${testDir(group, t.name)}/screenshot/${file}`) ? `${t.name}/screenshot/${file}` : undefined);
  const withShots = !!shots && tests.some((t) => shot(t, "screenshot.png"));
  const header = ["Model", ...(withShots ? ["Screenshot"] : []), ...axes, "glTF", "GLB", "Embedded", ...(withShots ? ["Failure modes"] : [])];
  const lines = [
    `# ${group}`,
    "",
    summary,
    "",
    "Open an asset in any glTF viewer: a **green check** means the feature is implemented correctly, a **red X** means it is not.",
    "",
    ...(shotSources?.size ? ["Screenshots are reference renders from a renderer that passes the test (preference: Khronos Sample Renderer, then Babylon.js, then three.js); hover a thumbnail for the renderer used.", ""] : []),
    ...(tests.some((t) => t.assetCamera !== undefined)
      ? [
          "**Camera tests: look THROUGH the asset's camera.** Select the glTF camera named in `manifest.json` (`assetCamera`, 0 unless the group says otherwise) at the viewport size given there (`viewport`): Khronos Sample Viewer: Camera drop-down; three.js / Babylon.js: use the glTF camera; `<model-viewer>` cannot. The free camera shows unrelated quads.",
          ""
        ]
      : []),
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`
  ];
  for (const t of tests) {
    const cols = t.layout === "sheet" ? axes.map(() => "all") : axes.map((a) => String(t.params[a]));
    const thumb = shot(t, "screenshot.png");
    const fails = t.mutants.map((m) => ({ id: m.id, path: shot(t, `fail-${m.id}.png`) })).filter((m) => m.path).map((m) => `[${m.id}](${m.path})`).join(", ");
    lines.push(
      `| ${t.name} | ${withShots ? `${thumb ? `<img src="${thumb}" width="120"${shotSources?.has(t.name) ? ` title="reference render: ${shotSources.get(t.name)}" alt="reference render: ${shotSources.get(t.name)}"` : ""}>` : ""} | ` : ""}${cols.join(" | ")} | ${link(t, "glTF", "glTF")} | ${link(t, "glTF-Binary", "GLB")} | ${link(t, "glTF-Embedded", "Embedded")} |${withShots ? ` ${fails} |` : ""}`
    );
  }
  return new TextEncoder().encode(lines.join("\n") + "\n");
}
