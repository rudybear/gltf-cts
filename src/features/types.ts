import type { CellBuilder } from "../cell/cell";
import type { Doc, Format } from "../builder/doc";
import type { EvalOptions } from "../oracle/sceneEval";
import type { Box, Colour, MarkerMeta, OracleKind } from "../oracle/types";
import type { Where } from "../permute";

export type AxisValue = string | number | boolean;
export type Params = Record<string, AxisValue>;

export interface Axis {
  name: string;
  values: AxisValue[];
  /** Human-readable text for a value (labels, README); defaults to String(v). */
  describe?(v: AxisValue): string;
}

/** "What a broken viewer would do": the params a defective viewer effectively renders with. */
export interface Mutant {
  id: string;
  description: string;
  /**
   * Spec ids this mutant breaks. When set, the coverage matrix counts it only for those ids; when absent, for every
   * id its module covers where the mutant is effective. Material/texture modules set it; geometry modules rely on the
   * narrowed `coverWhere` permutations.
   */
  covers?: string[];
  mutate(p: Params): Params;
  /** Geometric oracles: rewrite the generated glTF JSON the way this broken viewer reads it (in place, on a clone). */
  rewrite?(json: any, p: Params): void; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Container oracles (module.container === "glb"): the GLB bytes as this broken viewer reads them. */
  rewriteGlb?(glb: Uint8Array, p: Params): Uint8Array;
  /** Geometric oracles: evaluator behaviour of this broken viewer (e.g. ignoring the determinant rule). */
  evalOptions?: EvalOptions;
  /** False when the mutant is a no-op for these params (it is then left out of the manifest). Default: true. */
  appliesTo?(p: Params): boolean;
  /**
   * The broken render is only "not green", never a red X (e.g. a wrong shading model that changes brightness, not hue).
   * The coverage matrix then does not count the rewrite as a red-showing mutant.
   */
  notRed?: boolean;
}

/** Loosely typed glTF JSON, as seen by mutant rewrites. */
export type GltfJson = Record<string, any>;

/**
 * One scripted pointer event of an interactivity render, in VIEWPORT pixels (origin top-left of the canvas = the render width x height).
 * `t` is seconds on the harness's fake clock (the one `interactivity.duration` advances in steps of 1 / tickHz): the event is delivered after the
 * first frame step whose fake time is >= t (t <= 0: right after the graph started, before the first step) and before the next frame; events with
 * equal t keep array order. `click` = move + down + up at (x, y); `down` / `up` first move the pointer to (x, y) when it is elsewhere.
 */
export interface InputEvent {
  /** Required with `interactivity` (fake-clock time). Without `interactivity` (no clock: the three.js pick-recorder proof of concept, harness/pointer.ts) events run in array order right after loading and `t` is ignored. */
  t?: number;
  kind: "move" | "down" | "up" | "click";
  x: number;
  y: number;
}

/** What the render harness needs to run an interactivity asset: duration (s), tick rate (default 60 Hz) and optional scripted pointer input. */
export interface InteractivitySpec {
  duration: number;
  tickHz?: number;
  input?: InputEvent[];
}

export interface FeatureModule {
  /** Stable id, e.g. "sampler.wrap". */
  id: string;
  /** Output folder / README group, e.g. "Texture_Sampler". */
  group: string;
  /** One-line description used in metadata.json and READMEs. */
  summary: string;
  axes: Axis[];
  /** Validity constraint on a full parameter set: true, or the reason it is filtered out. */
  valid?(p: Params): true | string;
  oracle: OracleKind;
  /**
   * Spec items this module really exercises: ids from src/coverage/spec-2.0.json (`sampler.wrapS=33648`)
   * and src/coverage/behaviours.ts (`behaviour.default-sampler`). Claim only what a mutant can break;
   * a test fails on an unknown id. Without `coverWhere` an id is exercised by every valid permutation.
   */
  covers?: string[];
  /**
   * Narrows a covered id to the permutations that exercise it: a Where (axis -> values, all must match),
   * a list of Wheres (any may match), or "implicit": every asset contains it but no mutant isolates it
   * (status "weak"). The mutants counted for the id are those that change the narrowed permutations.
   */
  coverWhere?: Record<string, Where | Where[] | "implicit">;
  /** Caveats shown next to a covered id on the coverage page. */
  coverNotes?: Record<string, string>;
  /** The oracle alone cannot judge every aspect; golden screenshots complement it. */
  golden?: boolean;
  minVersion?: "2.0" | "2.1";
  /** Extensions the generated assets list in `extensionsUsed` (must include the extension of every `KHR_x/...` id the module covers). */
  extensionsUsed?: string[];
  /** Subset of `extensionsUsed` that is also listed in `extensionsRequired` (the asset cannot be shown correctly without it). */
  extensionsRequired?: string[];
  /**
   * Camera tests only: the glTF camera (index into `cameras`) a viewer must render through and the viewport size
   * the oracle assumes. Recorded in the manifest as `assetCamera` / `viewport`; the render harness uses both.
   */
  camera?(p: Params): { assetCamera: number; viewport: { width: number; height: number } };
  /**
   * Staging hint for the render harness: "lit" renders with a fixed directional light plus a dim ambient (see
   * harness/page/*) instead of the default flat ambient. A function decides per permutation; a sheet is lit only when
   * every cell is. Needed by oracles that compare shading (normals, tangents, metalness, back faces).
   * "env": image-based lighting from the deterministic procedural environment of src/oracle/env.ts (no ambient light, no sun), for
   * extensions that only show in specular reflections (clearcoat, sheen, specular, iridescence, anisotropy, ior).
   * "furnace": a UNIFORM white environment (radiance 1 in every direction) as the only light: albedo-exact matte shading, light behind a plate equal
   * to light in front of it. Needed where an engine only refracts / transmits when an environment exists (Babylon.js) and by diffuse transmission.
   * "asset": the harness adds NO light of its own (no sun, ambient intensity 0, no image-based light), so the only light a viewer
   * has is what the asset declares (KHR_lights_punctual); a viewer that ignores the asset's lights renders black.
   */
  lighting?: "lit" | "asset" | "env" | "furnace" | ((p: Params) => "lit" | "asset" | "env" | "furnace" | undefined);
  /**
   * "glb": the render harness loads the glTF-Binary rendition instead of the embedded .gltf, because the oracle is about the
   * container (chunk layout, padding). Mutants of such a module use `rewriteGlb`.
   */
  container?: "glb";
  /**
   * The asset has external files (uri / percent-encoded / sub-directory / GLB with external resources): the render harness serves the whole
   * directory of this format over http and loads the main file by URL (the other renditions are self-contained and would not test the uri).
   * Formats other than this one should be listed in `unsupportedFormats`.
   */
  external?: "glTF" | "glTF-Binary";
  /**
   * The emitted JSON text is not what JSON.stringify writes (integers as `4.0`, duplicate keys: `Doc.textRewrite`). The harness then regenerates the text of the
   * rendered asset from the document (after a mutant's rewrite or the injected camera) instead of re-serializing parsed JSON, which would lose the raw forms.
   */
  rawJson?: boolean;
  /** Backplate size of the cell (default 1 x 1): grid-style assets (interactivity) use a larger plate. */
  cellSize?(p: Params): [number, number];
  /** Render width in pixels of the single-cell asset (default 400). */
  pixelWidth?: number;
  /**
   * KHR_interactivity assets: the render harness starts the graph, advances time in fixed ticks up to `duration` seconds
   * (default tick rate 60 Hz), then captures. Also recorded in the manifest.
   */
  interactivity?(p: Params, view?: { bounds: Box }): InteractivitySpec | undefined;
  /** Extra files next to the asset (relative to the output root), e.g. the corpus-style test-Json of interactivity assets. */
  extraFiles?(p: Params, name: string, doc: Doc): Record<string, Uint8Array>;
  /**
   * Publishing tier of the module's tests (the prebuilt site): "all" (default) hosts every permutation, "examples" only the permutations listed in `examples`,
   * "none" nothing. The tier only decides what the site hosts (assets, manifest, test index, goldens, render report): every test is still generated by the CLI /
   * on-demand generator and rendered by the CI harness.
   */
  publish?: "all" | "examples" | "none";
  /** With `publish: "examples"`: the params of the hosted permutations (every listed axis must match; unlisted axes are free). */
  examples?: Params[];
  /** Names of the cells a multi-cell asset holds (recorded as `cells` in the manifest entry; the expected-failure rules match them). */
  cellNames?(p: Params): string[];
  /** Tags written to the root test-index.json (default ["testing", "core"]). */
  tags?(p: Params): string[];
  /** Place the test object and its markers into the cell. */
  build(p: Params, cell: CellBuilder): void;
  /** Formats that cannot carry this permutation (e.g. a second buffer is a data URI, which GLB flags with a warning). */
  unsupportedFormats?(p: Params): Format[];
  /** `false`: the permutations cannot share one asset (e.g. they differ in scene setup); no sheet is emitted. */
  sheet?: false;
  /** Animated modules: the animation times (seconds, within the animation's duration) at which the asset is judged. */
  times?(p: Params): number[];
  /** KHR_materials_variants: the variant (index into the root `variants` list, or its name) the harness selects before judging the asset. Recorded in the manifest as `variant`. */
  variant?(p: Params): number | string;
  /** Runs on the finished single-cell document (scenes are set up); lets a module restructure scenes. */
  finalize?(p: Params, doc: Doc): void;
  mutants?: Mutant[];
  /**
   * CPU simulation of what a viewer behaving as `viewer` shows at every sample point of the
   * markers that `build` produced (one Colour[] per marker). Used to prove markers catch mutants.
   */
  simulate?(markers: MarkerMeta[], viewer: Params): Colour[][];
}

export const describeValue = (axis: Axis, v: AxisValue): string => (axis.describe ? axis.describe(v) : String(v));
