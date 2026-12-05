# gltf-cts

An extensible **glTF conformance test suite generator**. Each feature module declares parameter
axes and validity constraints. The tool emits every valid permutation (full cartesian, or a
deterministic pairwise subset) as **self-verifying test assets**: open one in any glTF viewer and

- a **green check** (✓) means the viewer implements the feature correctly;
- a **red X** (✗) means it does not.

Failures differ in *shape* as well as colour, so colour-blind readers can tell them apart.

**Live site:** <https://rudybear.github.io/gltf-cts/>. It has the prebuilt suite, an
[on-demand generator with side-by-side viewers](https://rudybear.github.io/gltf-cts/generate.html)
and the [render report](https://rudybear.github.io/gltf-cts/render/index.html).

![Correct viewer vs a viewer that ignores node rotation](docs/images/pass-vs-fail.png)

*The same `Node_Transform` sheet (33 permutations) in a correct viewer and in one that ignores
`node.rotation`. Every cell whose transform uses rotation exposes the red X.*

## What it covers

**2235 hosted test assets** (196 feature modules, 6,908 mutants; the generator makes 2,393 tests and 7,540 mutants, because the
[property x writer matrix](#property-x-writer-matrix-matrix) hosts only 111 of its 269 tests) in three sections (the site shows one at a time:
*Core*, *Extensions*, *KHR_interactivity*; the 54 interactivity-writer sheets of the matrix are in the last one, the other 57 in *Extensions*):

- **Core glTF 2.0** (1075 assets):
  - **Data:** buffer layouts, accessor component types (signed and unsigned, normalized), sparse accessors (with
    and without base data, byte offsets), MAT2/MAT3/MAT4 accessors, GLB container padding.
  - **Geometry:** all seven primitive modes, node transforms (matrix/TRS, hierarchy, negative scale), the default
    scene, morph targets (static and animated weights; every attribute; initialised from a single target, partial targets, colour clamping and
    VEC3 / VEC4 alpha, several TEXCOORD sets, the normals rules; weights 0.5, 2 and -1: see [Morph targets](#morph-targets-issue-301)) and skinning.
  - **Materials:** base colour, alpha modes, double-sided, emissive, metallic-roughness, normal and occlusion maps,
    the default material, sRGB vs linear textures.
  - **Lighting, textures:** flat normals, tangent generation, back-face normal flipping; image formats and
    sources, sampler wrap and filter modes.
  - **Animations:** every channel path and interpolation, normalized outputs, skinned joints, sampler edge cases
    (the *lockstep* oracle, judgeable at any moment).
  - **Cameras:** perspective, orthographic, clipping (including infinite far), camera node poses, multiple cameras.
  - **Extension handling:** unknown optional extensions must be ignored; unknown *required* ones must be refused.
- **Khronos extensions** (992 assets, 57 of them matrix sheets): every ratified and release-candidate KHR extension with a visible effect.
  - All PBR material extensions: clearcoat, sheen, specular, ior, iridescence, anisotropy, transmission, volume,
    dispersion, diffuse transmission, emissive strength, unlit and retroreflection.
  - Also: texture transform, mesh quantization, Draco, meshopt (KHR and EXT), KTX2/BasisU, punctual lights,
    node visibility, animation pointer, materials variants, Gaussian splatting, selectability, hoverability and XMP.
- **KHR_interactivity** (168 assets with hundreds of cells, 54 of them matrix sheets): every node and type overload, flow control, variables,
  events (including scripted pointer select and hover input), and Object Model pointers on real glTF and extension
  properties.
  - Every cell is wired to a visible effect: the graph moves the ✓ plate into place only when the result is right.
  - The graphs are written with the [gltf-interactivity](https://github.com/rudybear/gltf-interactivity) toolchain
    (`interactivity/tests/*.ts`, compiled by `pnpm interactivity:compile`). See [docs/interactivity.md](docs/interactivity.md).

Coverage is **95.8% of 1391 testable items covered and 100% at least touched**:

| Section | Covered |
| --- | ---: |
| Core | 97.3% |
| Ratified KHR | 85.5% |
| Release candidates | 93.8% |
| KHR_interactivity | 98.4% |

The behaviour list was widened by a spec audit that applies the method of glTF-Sample-Assets issue #301 (edge-case inputs, mixed types,
order of operations, omitted data, out-of-range values, feature interactions, "not testable" rules) to the whole core spec:
[docs/gap-audit.md](docs/gap-audit.md). Its P1, P2 and P3 gaps, every #301 and #308 case, and a KHR_interactivity pass (section B11) are implemented; what stays weak is listed per row.

See [Coverage](#coverage). Planned follow-ups: glTF 2.1 and negative (invalid) cases.

Every asset passes the Khronos glTF-Validator with 0 errors. The only accepted issues are deliberate:
- the tangent-generation cells omit TANGENT;
- the Mesh_MorphNormals `tangentsIgnored` cell carries a TANGENT without NORMAL on purpose (the spec says it is ignored);
- the validator has no Gaussian splatting or KTX2 support;
- interactivity assets carry extension pointers.

Each case is listed in `acceptedIssue` in `src/validate.ts`. Generation is byte-deterministic.

**Red means fail, always.** No test uses red as artwork. CI fails any correct asset whose render shows red outside
its markers. Reference screenshots come from a renderer that passes the test, preferring the Khronos Sample Renderer.

## Coverage

`gltf-cts coverage [--format md|json]` and the site's **Coverage** tab (`coverage.html`, data at `api/coverage.json`, served as
`GET /api/coverage.json` by `gltf-cts serve`) show which parts of the glTF 2.0 core spec the suite tests. Rows are every property and
enum value in the official JSON schemas (`scripts/gen-spec-catalogue.ts` -> `src/coverage/spec-2.0.json`, from the schemas vendored in
`third_party/gltf-2.0-schema`) plus a hand-kept list of normative behaviours (`src/coverage/behaviours.ts`). Current numbers:

<!-- coverage-summary -->
| status | items | meaning |
| --- | ---: | --- |
| covered | 319 | a module exercises it with a self-verifying oracle (occlude / reveal / uvSelect / subtractive / mustRefuse) and a mutant shows a red X for it |
| weak | 9 | exercised, but only by comparePair / goldenOnly, by "not green" mutants, or implicitly (no mutant isolates it): default material (its wrong reading clips to white), sRGB / vertex-colour linearity, magFilter and byteLength mutants without rendered red evidence, the points/lines SHOULD |
| partial | 0 | some enum values are missing |
| planned | 0 | nothing is waiting on a follow-up oracle |
| not covered | 0 | no module exercises it |
| n/a | 11 | not visually testable (metadata, hints) |
<!-- /coverage-summary -->

That is 97.3% of the 328 testable items covered, 100% at least touched (Cameras: 18 of 18 covered, was 15 planned; Animations: 23 of 23 covered, was 23 planned; static gaps closed: lit shading, default material, sRGB, signed morph deltas, sparse byteOffsets, GLB container, unknown / required extensions).

**A mutant counts as red only with rendered evidence.** A JSON / GLB `rewrite` or `evalOptions` is no proof that the broken render shows a red X (a dim
tint below the red threshold, or a comparePair difference, is only "not green"). `src/coverage/red-evidence.json` lists the rendered mutants that never
showed red in any engine (a marker of a self-verifying oracle with fRed at the red threshold, or a mutant caught without markers; see
`harness/redEvidence.ts`); coverage treats them like `notRed: true` (which stays available for explicit declarations), so an item whose only mutants
are listed is "weak". Mutants that no engine rendered (evaluator-only) keep the old rule. `pnpm render:merge` (CI) re-derives the evidence and prints
`RED-EVIDENCE` lines: a mutant coverage counts as red that rendered but never showed red fails the job (new overclaim; give it `notRed` or fix the
mutant, then regenerate), a listed mutant that now renders red is only reported. The guard is not enforced when fewer than all three engines are in
the merged reports (a partial local run). Regenerate the list from a full render run (merged or per-shard report dirs):
`pnpm red-evidence reports/render --source "CI run N" --date YYYY-MM-DD`.

The harness has a **lit staging** (`lighting: "lit"` on a module: fixed directional light plus dim ambient, same in three.js / Babylon.js / the Sample Renderer) for shading comparePairs, an **asset-lights staging** (`lighting: "asset"`: no harness light at all, ambient and image-based light 0 in all three engines, so only the lights the asset declares via KHR_lights_punctual shine; a viewer that ignores them renders black) and a **mustRefuse** oracle (a valid asset that requires an unknown extension must not load: pass on a load error or nothing drawn, fail when the red X renders). Container tests render the GLB itself. The page also joins the CI render report
(`render/report.json`, any renderer) to show pass counts per item and renderer.

Updating the declarations: a feature module lists what it really exercises in `covers` (spec ids and `behaviour.*` ids) and may narrow an id to the
permutations that exercise it with `coverWhere` (`{ wrapS: ["MIRRORED_REPEAT"] }`, a list of those for "or", or `"implicit"` when every asset contains the
item but no mutant isolates it). Material and texture mutants say which ids they break with `covers`. A test fails on an unknown id, an unknown axis or an
empty declaration. After changing the vendored schemas run `pnpm spec:catalogue` (`tsx scripts/gen-spec-catalogue.ts --check` and the test suite fail on a
stale catalogue). Mutant counts of geometry modules are per module and permutation (their mutants carry no per-id attribution).

### Extension coverage

The same matrix covers every ratified and release-candidate Khronos extension (`extensions/2.0/Khronos` of KhronosGroup/glTF; status from
`extensions/README.md`, or the extension's own README for ones the registry table omits), with **KHR_interactivity** in depth. The Khronos
schemas and specs are under the Khronos Specification Copyright, so they are **not vendored**: `scripts/gen-ext-catalogue.ts [--schemas DIR]`
(`pnpm ext:catalogue`) reads a clone and writes the derived `src/coverage/ext-catalogue.json` (ids, areas, kinds, required / default, status, short
schema titles, the interactivity node / overload / configuration / socket inventory; no spec prose). The file records the source commit and a hash
of the inputs; `pnpm tsx scripts/gen-ext-catalogue.ts --check` and the test suite verify it is well-formed and self-consistent without a clone, and
additionally fail on drift when a clone is present (`GLTF_REPO` or `--schemas`).

Ids: `KHR_<name>/<schema path>` (`KHR_texture_transform/offset`, `KHR_lights_punctual/light.spot.outerConeAngle`), enum values
`...=<value>` (`KHR_lights_punctual/light.type=spot`), behaviours `KHR_<name>/behaviour.<slug>` (hand-kept, cited to README lines, in
`src/coverage/ext-behaviours-khr.ts` and `ext-behaviours-interactivity.ts`). KHR_interactivity adds `node:math/add`, overloads
`node:math/add#float3`, configurations `node:flow/for.config:initialIndex` and Object Model pointer templates `pointer:/nodes/{}/translation`.
A module that covers `KHR_x/...` ids must list `KHR_x` in `extensionsUsed` (generated assets carry it; `extensionsRequired` likewise, a subset);
`coverageProblems()` rejects unknown ids, including extension ids. `gltf-cts coverage --extension KHR_x|core [--format md|json]` prints one extension.
The Coverage tab has four sections (core, ratified, release candidates, KHR_interactivity with node-category sub-areas and an overload heat map),
an extension summary table and a renderer x extension support matrix built from the render report (tests of modules that declare the extension).

## Property x writer matrix (`matrix.*`)

KHR_animation_pointer and KHR_interactivity both write into the glTF Object Model. The matrix tests every property with every way of writing it, so an
engine that animates `baseColorFactor` but ignores an animated `clearcoatRoughnessFactor`, or a texture-transform rotation written by a graph, shows up.
Design, rationale and "as built" notes: [docs/plans/property-writer-matrix.md](docs/plans/property-writer-matrix.md); what it taught about the two
extensions: [docs/interactivity-notes.md](docs/interactivity-notes.md#part-4-what-the-property-x-writer-matrix-taught-2026-12-05).

- **Probes** (`src/probes`, 110): one per Object Model property that a viewer can show (node TRS, weights and visibility, material factors, every
  `KHR_materials_*` property, every `KHR_texture_transform` on every textureInfo, lights, cameras). A probe is a plate that is authored with a **decoy** value W
  (not green) and turns **green** only when the target value V arrived. 15 families = 15 modules (`matrix.node`, `matrix.material.core`,
  `matrix.material.<extension>`, `matrix.textureTransform`, `matrix.lights`, `matrix.cameras`, `matrix.invalid`).
- **Writers** (`src/writers`, 9): `static` (authored V), `anim.step`, `anim.linear`, `anim.cubic`, `anim.slerp` (KHR_animation_pointer, captured at t = 1 s with
  timing designs that make the wrong interpolation read W), `ia.set`, `ia.interpolate`, `ia.animStart`, `ia.variable` (KHR_interactivity).
- **Triggers** (interactivity writers): `onStart`, `onTick`, `receive` (custom event), `delay` (counted ticks, never wall-clock) and `select` (scripted click).
  **Values**: `typical`, `boundary` (an edge value that is also green), `invalid` (a wrong type, a read-only property or an out-of-range index must be answered
  with `err` and keep the value; an invalid VALUE is implementation-defined and is not tested).
- **Cells and sheets**: a cell is probe x writer x trigger x value; cells with compatible staging are packed into one asset (up to 30 cells, one marker set each,
  `c<index>` markers). 816 probe x writer pairs are valid (11 more are not applicable); 891 real cells per engine in the per-push set (pairwise), 928 in the full set.
- **Mutants** per writer (property ignored, channel dropped, STEP/LINEAR swapped, cubic tangents ignored, wrong slot, write ignored, never reaches the end, trigger
  never fires, ...): 1,090 for the matrix. **Matrix pairs proven: 700 / 816**: a pair counts as proven only when a mutant that changes that very cell shows a red X in
  some engine; `render:merge` fails when a proven pair never showed red in a render (`PAIR-EVIDENCE OVERCLAIM`). The other 116 pairs are weak (`neverRedPairs` in
  `src/coverage/red-evidence.json`, from a three-engine render of 2026-12-05): their broken variants render not-green but never red (spot cone angle, the clearcoat
  roughness and normal-texture transforms, `metallicFactor`, the volume probes); 11 pairs of `matrix.node` are not applicable.
- **Hosted vs on demand.** The site hosts the first sheet of every writer of every family (111 of 269 tests, `publish: "examples"`). Everything else is
  generated on demand: [generate.html](https://rudybear.github.io/gltf-cts/generate.html) has a matrix picker (family, probes, writer, trigger, value, "whole sheet"),
  previews the result in three.js and Babylon.js and downloads GLB / glTF. The URL is shareable, for example
  <https://rudybear.github.io/gltf-cts/generate.html?feature=matrix.material.clearcoat&probe=%2Fmaterials%2F%7B%7D%2Fextensions%2FKHR_materials_clearcoat%2FclearcoatRoughnessFactor&writer=anim.cubic&trigger=none&value=typical>
  (`probe` absent = every probe of the family; a trigger or value the writer cannot do falls back to its first valid one). CLI:
  `gltf-cts generate --feature 'matrix.*' --coverage pairwise`.
- **Coverage grid.** `coverage.html` has a collapsible "Property x writer matrix": per family a grid (rows: templates, columns: writers, cell: proven / weak / n/a
  with the engines whose real cell fails). The headline shows "Matrix pairs proven: N / M" next to, not inside, the item percentage.
- **CI.** Every push renders the hosted examples plus the pairwise set of every matrix module (252 tests) in the three engines; the **nightly** run
  (`.github/workflows/nightly-matrix.yml`, 02:23 UTC and on demand) renders the full set with every trigger and value class (`--matrix-coverage full --matrix-axes all`:
  461 tests, 1,624 cells) and checks the same guards. Results per cell are merged into `render/matrix-pairs.json`.
- **Engine tables.** `pnpm tsx scripts/matrix-tables.ts <matrix-pairs.json | URL>` turns that file into the property x writer table per engine (passing / total real
  cells) and the list of failing cells with the root cause of the covering `expected-failures.json` entry. Real cells passing today (local pairwise render of 2026-12-05, 891 cells per engine):

| Engine | static | anim.* (step, linear, cubic, slerp) | ia.set | ia.interpolate | ia.animStart | ia.variable | all |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| three.js r187 | 95/105 | 4/314 | 137/147 | 99/109 | 99/109 | 97/107 | 531/891 |
| Babylon.js 9.38.1 | 101/105 | 289/314 | 138/147 | 100/109 | 97/109 | 100/107 | 825/891 |
| Khronos Sample Renderer 1.2.0 | 105/105 | 314/314 | 95/147 | 34/109 | 109/109 | 59/107 | 716/891 |

The per-family tables and root causes are in the engine reports of the owner's audit; the headline causes: three.js r187 GLTFLoader has no KHR_animation_pointer (every
anim cell), no diffuse transmission and no retroreflection; Babylon.js has no retroreflection, decides transmission / thickness / iridescence factors that start at 0
once at load (a later write has no effect) and does not animate a single morph weight element or `alphaCutoff`; the Sample Renderer does not register the
texture-transform pointers of textureInfos owned by a material extension and its `pointer/interpolate` of scalar floats does not follow the curve.

## Screenshots

**The suite.** Each group has a table of permutations with downloads, a reference screenshot,
"what a broken viewer shows" screenshots and a *View in Khronos Sample Viewer* link.

The suite page is split into *Core*, *Extensions* and *KHR_interactivity* tabs (`index.html?section=...`).
The **JSON** button on each row, or the *Show glTF JSON* toggle, shows the asset's glTF JSON next to the viewers.
It works for GLB and .gltf, with embedded data URIs shortened.

![Suite page with the glTF JSON pane](docs/images/site-index.png)

![Group table with reference thumbnails](docs/images/site-group.png)

**Compare viewers.** The generate page builds any permutation in the browser and renders it in
three.js, Babylon.js, the Khronos glTF Sample Renderer and `<model-viewer>` side by side, with
identical staging. In this example three.js and `<model-viewer>` fail to load a valid `TEXCOORD_0`
morph target; Babylon.js and the Sample Renderer pass.

![Viewer comparison](docs/images/compare-viewers.png)

**Failure modes.** Every test declares *mutants*: what a broken viewer would do. The render harness
applies each one and requires a visible failure, which proves that the marker catches the bug.
The renders are published as failure-mode screenshots:

![Failure-mode screenshots for a skinning test](docs/images/failure-modes.png)

**Render report.** CI renders every asset and every renderable mutant in each engine. It checks
the marker regions for green or red and publishes a per-renderer report. Known engine gaps live in
[`expected-failures.json`](expected-failures.json), each with its root cause.

![Render report](docs/images/render-report.png)

**Coverage.** The Coverage tab matrix of the glTF 2.0 core spec against the suite (here filtered to the gaps of one area, with the render report joined):

![Coverage matrix](docs/images/coverage.png)

The same tab covers the Khronos extensions and KHR_interactivity. Its extension summary joins the render report,
showing how many of each extension's tests every engine passes:

![Extension coverage with per-renderer support](docs/images/coverage-extensions.png)

## Engine findings

Running the suite in three engines found these real differences from the spec. Each one is checked against
our own asset first, and is recorded with its root cause in [`expected-failures.json`](expected-failures.json):

| Engine | Finding |
| --- | --- |
| three.js r187 | `TEXCOORD_n` and `TANGENT` morph targets are ignored. node.weights on such a mesh throws, so the asset fails to load |
| three.js r187 | A morph target with COLOR_0 or NORMAL but no POSITION delta throws in `WebGLMorphtargets` |
| three.js r187 | An absent camera `zfar` (infinite projection) becomes a finite far plane of 2e6 |
| three.js r187 | Assets whose `extensionsRequired` lists an unknown extension are rendered instead of refused |
| Babylon.js 9.38 (three.js until r186; fixed in r187) | A camera's view matrix includes the non-uniform scale of its ancestors (the spec uses rotation and translation only) |
| Babylon.js 9.38 | CUBICSPLINE channels whose first key is after t = 0, or times after the last key, move instead of holding the end value |
| Babylon.js 9.38 | `camera.aspectRatio` is never read (allowed when it differs from the viewport) |
| Babylon.js 9.38 | KHR_materials_specular: the IOR F0 times `specularColorFactor` is not clamped to 1 before the specular weight is applied |
| Babylon.js 9.38 | KHR_materials_diffuse_transmission is applied on top of KHR_materials_transmission (the spec: transmission overrides) |
| Khronos Sample Renderer 1.2.0 | After the last STEP keyframe it shows the second-to-last value instead of holding the last one |
| Babylon.js 9.38 (three.js until r182; KHR_meshopt_compression landed in r183) | Only `EXT_meshopt_compression` is implemented: a `KHR_meshopt_compression` asset is read from its parent bufferViews (the decoy, or no data in the required form); the bundled meshopt decoder (0.22) also cannot decode the v1 bitstream. The same v0 assets renamed to EXT decode fine (the `namespace=EXT` control) |
| Babylon.js 9.38 | KHR_draco_mesh_compression: primitive attributes that are NOT listed in the extension's `attributes` (here a plain TEXCOORD_0) are never loaded; the spec says they are processed as usual (README l.133) |
| Babylon.js 9.38 | Clearcoat textures and iridescence thickness textures are sRGB-decoded (they hold linear data) |
| Babylon.js 9.38 | `transmissionFactor`, `thicknessFactor` and `iridescenceFactor` that start at 0 are decided once at load: an animation or pointer write that raises them has no effect (the earlier "thin-walled transmission renders opaque" and "volume without attenuation is opaque white" entries were a harness artefact and are withdrawn) |
| Babylon.js 9.38 | KHR_node_visibility hides the node's meshes but not a KHR_lights_punctual light on it (also through the animation pointer) |
| Babylon.js 9.38 | An animated `/materials/N/alphaCutoff` pointer never changes what is drawn |
| Babylon.js 9.38 | KHR_gaussian_splatting `colorSpace` is never read: linear splat colours are shown without conversion to the display |
| three.js r187 | No KHR_animation_pointer, KHR_node_visibility, KHR_materials_variants, diffuse transmission, retroreflection or Gaussian splatting support |
| Sample Renderer 1.2.0 | Quantized morph deltas stored as non-normalized BYTE/SHORT are ignored; a single-mip KTX2 image uploads with INVALID_OPERATION and renders black (under SwiftShader's uncompressed fallback) |
| Sample Renderer 1.2.0 | A KHR_animation_pointer channel on `/nodes/N/rotation` is interpolated component-wise (no slerp / renormalisation), unlike the plain rotation channel |
| three.js r180-r185 (fixed in r186, mrdoob/three.js#34033) | KHR_texture_transform: the uv matrix is built as T * S * R, not T * R * S as specified; rotation with non-uniform scale samples the wrong texels |
| three.js r187 | A TANGENT attribute on a primitive without NORMAL is used for the normal map, although the spec says the tangents are ignored then (flat shading plus `vertexTangents`, which never checks for normals) |
| Sample Renderer 1.2.0 | Missing tangents are generated from TEXCOORD_0 only, not from the texture coordinate set of the normal texture (`normalTexture.texCoord = 1`) |
| Sample Renderer 1.2.0 | Without NORMAL the UV derivative that builds the tangent frame is replaced by a default when it is shorter than 1e-2 per pixel, so a normal-mapped plate with more than ~100 px per UV unit gets the wrong tangent frame |
| three.js r187, Babylon.js 9.38, Sample Renderer 1.2.0 | A JPEG's Exif orientation tag is honoured (all three decode through the browser: `createImageBitmap` without `imageOrientation: "none"`, an `<img>` element): the texture arrives rotated / mirrored. Embedded ICC, gAMA and cHRM data ARE ignored (`colorSpaceConversion: "none"`, `UNPACK_COLORSPACE_CONVERSION_WEBGL`) |
| three.js r187 | A morph target that omits POSITION / NORMAL / COLOR_0 gets the BASE attribute as its morph attribute, but `morphTargetsRelative` makes it a delta: weight 1 on a NORMAL-only target adds the base positions again (GLTFLoader.addMorphTargets). A TANGENT attribute on a primitive without NORMAL is used although the spec says it is ignored (`useDerivativeTangents`, GLTFLoader l.3520) |
| Babylon.js 9.38 | The bounding box of a morphed mesh is that of its unmorphed vertices, so a mesh whose BASE positions lie outside the view is culled although the morphed ones are inside (`refreshBoundingInfo` applyMorph defaults to false) |
| Babylon.js 9.38, Khronos Sample Renderer 1.2.0 | SHOULD (spec l.982: matrices SHOULD be computed in double precision): node matrices are stored in float32, so a +1e7 / -1e7 + 0.3 translation pair loses the 0.3 and the plate lands 0.3 away (`node.hierarchy` case `precision-SHOULD`; three.js composes in doubles and passes) |
| Khronos Sample Renderer 1.2.0 | SHOULD (spec l.1816: a primitive without POSITION SHOULD be skipped): every pass over a mesh reads `accessors[primitive.attributes.POSITION]` unconditionally, so such a primitive makes the whole asset fail to load (`mesh.primitives` cases `no-position-*`) |
| three.js r187 | MAY (spec l.2095: a client MAY support a single JOINTS / WEIGHTS set): only JOINTS_0 / WEIGHTS_0 are read, a vertex with eight influences is skinned by the first four (`skin.weights` `set2-*`) |
| three.js r187 | SHOULD (spec l.2981-2986: points and lines without NORMAL are unlit, base colour times COLOR_0 plus emissive): the Points / Line material copies only `color` and `map`, the emissive term is dropped (`mesh.pointLineUnlit` source `emissive`) |
| Babylon.js 9.38 | A `COLOR_0` morph target is read with the base colour's component count: a VEC4 delta on a VEC3 original fails to load (DataView offset), a VEC3 delta on a VEC4 original shifts the channels (glTFLoader.pure.js l.1131-1156) |
| Sample Renderer 1.2.0 | An all-zero POSITION base (degenerate triangles) traps its wasm MikkTSpace (`unreachable`): tangents are generated for every primitive with NORMAL and a TEXCOORD, used or not. VEC4 deltas on an original VEC3 COLOR_0 lose their alpha (`getTargetColor0(...).xyz`) |
| Sample Renderer 1.2.0 | The shader cache hashes a shader's defines by XOR-ing their string hashes, so two primitives that list the same morphed attributes in a different key order (different layer offsets) share one program and read swapped morph layers; the same weak hash makes other cells order-dependent within one page session |
| Sample Renderer 1.2.0 | A primitive whose morph targets are ALL empty objects (`{}`, valid: "an empty morph target object does not modify any vertex attribute values", l.1836) throws `Cannot read properties of undefined (reading 'count')` (`attributes[0]` of an empty key set, gltf-viewer.module.js l.74340-74345); the mutants that delete the only delta of a cell cannot be rendered there (reported as skipped) |

**KHR_interactivity engines** (Babylon.js FlowGraph, the Sample Renderer's interpreter, three.js with
@gltfi/three-adapter): 
- Missing overloads: matrix arithmetic, and the scalar `length`, `normalize` and `dot`.
- Degenerate math inputs (zero, NaN, Inf) break the spec's `isValid` rules.
- Pointer problems: reference-typed pointers don't resolve, null references throw, and read-only pointers accept writes.
- Pointer writes of material extensions: the material, texture-transform and light pointers are self-verifying probes (`ptr/gates.ts`, one `reveal` marker per cell: the probe is authored with a decoy value, the graph writes the target value, the probe shows green only when the engine rendered the write; see docs/interactivity-notes.md, "Gate cells"). The Sample Renderer 1.2.0 ignores pointer writes to the KHR_texture_transform of textures owned by clearcoat / sheen / specular / transmission / volume (core slots pass), and Babylon.js 9.38 ignores the transmission / thickness writes of a material that starts thin-walled (thickness 0). Iridescence and anisotropy pointers are gates too (a glossy plate under a red and a green directional light: the film thickness / anisotropy direction decides which light's highlight shows; roughness 0.5 / 0.32 and small assets keep the highlight independent of the engine's view vector). Babylon.js 9.38 ignores an iridescenceFactor write when the factor starts at 0 (`iridescence.isEnabled` is set once at load), and the Sample Renderer ignores texture-transform writes of iridescence / anisotropy textures. Only the dispersion pointer stays a pair comparison: it only fringes the silhouette of a refracting volume, and how far each colour channel moves is engine-specific screen-space refraction, so no uniform region switches between green and not green.
- `KHR_interactivity` `custom` type signature (`interactivity.customType`): custom entries in `types` that nothing uses must not make an engine reject the graph.
- `animation/start` semantics differ.
- Audit rows (`interactivity.audit`, `interactivity.audit.anim`; docs/gap-audit.md B11): the reference interpreter (and so three.js) assigns the variables of one `variable/set` one at a time (a swap in one node fails), Babylon.js cannot interpolate float4 (without slerp) / float2x2 / float3x3 / float4x4 variables, the Sample Renderer has no `limits/*` pointers.
- Sample Renderer 1.2.0: a variable without an initial value starts at `[0]` instead of its type's default (float vectors, matrices, ref).
- Babylon.js 9.38: `/animations.length` and `/skins.length` are invalid when the asset has no such array (the Object Model says 0);
  a pointer template whose parameter id uses `~1` / `~0` escapes makes the loader reject the whole graph; `ref` variables don't compare equal.
- Graphs that break the spec's validation rules must not run: 37 assets each carry one invalid graph (`interactivity.graph`, oracle
  mustRefuse; the mutant is the repaired graph).

Each item is in [docs/interactivity-notes.md](docs/interactivity-notes.md) and `expected-failures.json`. The same work
found and fixed deviations in our own interpreter: the gltf-interactivity kernel and its five runtimes now match the
spec registry and the Object Model table. The six later deviations this suite found (unknown input flows, unsupported
operations, absent-array lengths, matrix-only nodes, escaped template ids, simultaneous `variable/set`) are fixed in @gltfi/runtime
0.3.1 (gltf-interactivity f7262ac); `KNOWN_INTERPRETER_DEVIATIONS` is empty. Two further gaps of the owner's libraries were found by the pointer cells and are fixed in the vendored @gltfi/runtime 0.3.3 / @gltfi/kernel (the KHR_texture_transform pointers on the diffuse_transmission and retroreflection textureInfos, gltf-interactivity 91c7900) and @gltfi/three-adapter 0.2.3 (glTF camera pointers drive the GLTFLoader cameras; 0.2.2 wrote KHR_texture_transform pointers as the glTF T*R*S matrix the r186+ GLTFLoader builds).

The Sample Renderer crash on morph targets whose base mesh was all zeros was first filed as our own bug (valid glTF, but degenerate triangles break its
tangent generation) and `mesh.morphStatic` uses a non-degenerate base. KhronosGroup/glTF-Sample-Assets issue #301 says the opposite: lexaknyazev
calls viewers that glitch on an all-zero POSITION base buggy, so `mesh.morphInit` keeps that base on purpose and the trap is listed above as an engine finding.

## Quick start

```sh
pnpm install
pnpm gltf-cts list                                      # features, axes, permutation counts
pnpm gltf-cts generate --out out                        # whole suite as files
pnpm gltf-cts generate --feature material.alphaMode --where mode=BLEND --out out-alpha
pnpm gltf-cts validate out                              # Khronos glTF-Validator, expect 0 errors
pnpm gltf-cts serve --port 8090                         # on-demand HTTP server (see below)
pnpm render --renderer all --out reports/render         # render check in real engines
pnpm site:build                                         # the static site into dist-site/
```

Generated output is **not committed**; this repo holds only the generator. CI builds the suite and
publishes it to GitHub Pages. Assets are CC0-1.0, code is Apache-2.0.

## Marker convention

Marker techniques follow the Khronos glTF-Sample-Assets test models:

| Oracle | Idea |
| --- | --- |
| `occlude` / `reveal` | quads z-stacked ~0.01 apart: correct behaviour covers or hides a red X |
| `uvSelect` | UVs / wrap modes land on a check or an X region of an atlas |
| `subtractive` | vertex colour multiplies the X away |
| `comparePair`, `goldenOnly` | compare to a reference neighbour / golden screenshot only |
| camera "peephole" (`occlude` / `reveal`) | seen THROUGH the asset's camera the green tiles fill the frame; wrong projection parameters show red or cut the tile frames (see below) |

A **cell** is a 1x1 world-unit test fixture in the XY plane facing +Z: neutral backplate, the test
object and markers at small +z offsets, and a label quad below with the parameter text. A **sheet**
lays all cells of a group into one asset (one node per cell, named by params). Materials are plain
`metallicFactor 0 / roughnessFactor 1`.

Every marker is recorded in `manifest.json` (world-space AABB, expected colour, sample points), and
every module declares **mutants**: what a broken viewer would do. A CPU oracle simulator proves in
the unit tests that the correct reading is green at every marker point and each mutant is red at
least once, so a marker that cannot catch its failure fails the build.

## Camera tests

A camera test only means something when the viewer renders **through the asset's own camera**. In most viewers that is a user choice
(Khronos Sample Viewer: Camera drop-down; three.js and Babylon.js demos: select the glTF camera; `<model-viewer>` cannot). Through the free
camera a camera asset is a pile of unrelated quads. The manifest says which camera (`assetCamera`, an index into `cameras`) and at which
viewport size (`viewport`) the oracle holds; the site's viewers have a **Camera** selector (free camera plus every glTF camera) and open camera
tests on `assetCamera` with the stage shaped like `viewport`; the render harness renders through `cameras[assetCamera]` at exactly that size.

| Group | Tests | Axes | What is checked (spec: Cameras / Projection Matrices) |
| --- | ---: | --- | --- |
| `Camera_Perspective` | 36 | yfov (rad) x viewport (1:1, 5:3, 3:5) x aspectRatio (given / absent) x zfar (finite / absent) | yfov is the VERTICAL FOV in radians; effective aspect = `aspectRatio` or the viewport's; absent zfar renders |
| `Camera_Orthographic` | 6 | xmag:ymag (1:1, 5:3, 3:5) x scale | xmag / ymag are HALF extents; depth does not change size |
| `Camera_Clipping` | 6 | projection x znear (small / large) x zfar (finite / absent) | red X closer than znear and beyond zfar are clipped, tiles just inside stay, absent zfar = infinite projection (tiles out to depth 5e6) |
| `Camera_Pose` | 10 | pose (identity, translated, rotated, two parents, non-uniformly scaled parent) x projection | camera looks down local -Z; view = rotation + translation of the global matrix, scale dropped |
| `Camera_Multiple` | 10 | count x pick x node order | the camera index a viewer renders through; node order != camera order |

Every piece is authored in view space and sized to an exact NDC rectangle of the correct view (tile at depth d: half height d * tan(yfov / 2),
half width times the effective aspect; orthographic: xmag / ymag). Green check tiles at several depths meet edge to edge; a red backdrop behind,
a red wall behind the camera and red X decoys that only a wrong near / far plane lets through stay hidden. Markers are *screen-space*: `screenBox`
(viewport fractions) plus sample points on every tile's frame bands and check stroke; `forbidRed` regions must show no red (clipped geometry).
Why a too-**narrow** projection cannot show red: every pixel is one ray, a narrower FOV only re-maps pixels to a subset of the correct view's rays,
which are all green; such a view is caught because the frame bands move off their sample points ("not green"). Wide views reveal the red backdrop.
The browser-safe CPU evaluator `src/oracle/cameraEval.ts` ray-casts every sample point through the camera per spec; the unit tests prove the correct
reading is green everywhere and every mutant (yfov as degrees / horizontal / ignored, aspect fixed 1:1 / inverted, xmag/ymag as full extents / doubled / swapped,
znear / zfar ignored or off, finite default for an absent zfar, ignored ancestors / own transform, camera looking down +Z, rotation as wxyz, wrong camera) is caught.

Engines differ (see `expected-failures.json`): three.js and Babylon.js keep the camera's ancestor scale in the view matrix (spec: dropped), three.js turns an
absent `zfar` into 2e6, Babylon.js ignores `aspectRatio` (always the render size's; allowed by the spec when it differs from the viewport), and the
Khronos Sample Renderer letterboxes a mismatching aspect. The harness pages set the aspect as the spec says (given ratio, else the viewport's).

## CLI

```
pnpm install
pnpm gltf-cts list
pnpm gltf-cts generate [--feature id] [--where axis=v1,v2;axis2=v] [--coverage full|pairwise]
                       [--format glb,gltf,embedded] [--layout cells,sheet] [--out DIR]   # default DIR: Output
pnpm gltf-cts check [--out DIR]     # determinism self-check; with --out, also verifies the tree on disk
pnpm gltf-cts validate [DIR]        # gltf-validator over every .gltf/.glb (fails on any error)
pnpm gltf-cts serve [--port 8090] [--host 127.0.0.1]
```

Output tree (identical for `generate --out` and the server's `/assets/...` mirror):

```
Output/manifest.json  Output/test-index.json
Output/Positive/<Group>/README.md
Output/Positive/<Group>/<Group>_<NN>/{glTF,glTF-Binary,glTF-Embedded}/<Group>_<NN>.*
Output/Positive/<Group>/<Group>_<NN>/metadata.json
Output/Positive/<Group>/<Group>_Sheet/...
```

`NN` is the index among *all* valid permutations of the feature, so a name always means the same
parameters regardless of `--where` / `--coverage`. Output is byte-deterministic: fixed
`asset.generator` (`gltf-cts 0.1.0`), no timestamps, PNGs use stored deflate blocks (no zlib).

## Server

`gltf-cts serve` is a plain `node:http` server on top of the same pure core
(`generateSuite` / `generateOne`); physical generation with `generate --out` is still supported.

| Endpoint | |
| --- | --- |
| `GET /` | HTML index with download links and a "View in Khronos Sample Viewer" link per test |
| `GET /api/features` | features, axes, value domains, full/pairwise counts |
| `GET /api/tests?feature=&where=a=v1,v2;b=v&coverage=full\|pairwise` | manifest entries |
| `GET /api/manifest.json`, `/api/test-index.json` | whole suite for the query |
| `GET /assets/<Group>/<Name>/glTF-Binary/<Name>.glb` | also `glTF-Embedded/<Name>.gltf`, `glTF/<file>` (.gltf + .bin + .png), `metadata.json`; same for `<Group>_Sheet` |
| `GET /asset?feature=sampler.wrap&wrapS=REPEAT&wrapT=CLAMP_TO_EDGE&samplerPresent=true&format=glb\|embedded` | one permutation by parameters |

Invalid combinations return `400 {"error": ..., "reason": <constraint text>}`; unknown axis or
value returns 400. Responses carry `Access-Control-Allow-Origin: *`, an `ETag` (sha256, `304` on
`If-None-Match`), correct `Content-Type` (`model/gltf-binary`, `model/gltf+json`, `image/png`, ...)
and come from a bounded in-memory LRU cache. Path traversal is rejected.

```sh
pnpm gltf-cts serve &
curl -s localhost:8090/api/features | jq '.features[].counts'
curl -s 'localhost:8090/api/tests?feature=sampler.wrap&where=wrapS=MIRRORED_REPEAT&layout=cells' | jq '.tests[].name'
curl -o t.glb 'localhost:8090/asset?feature=sampler.wrap&wrapS=REPEAT&wrapT=CLAMP_TO_EDGE&samplerPresent=true'
curl -i 'localhost:8090/asset?feature=sampler.wrap&wrapS=CLAMP_TO_EDGE&wrapT=REPEAT&samplerPresent=false'   # 400 + reason
```

**Sample Viewer:** open
`https://github.khronos.org/glTF-Sample-Viewer-Release/?model=<absolute asset URL>`, e.g.
`...?model=http%3A%2F%2F127.0.0.1%3A8090%2Fasset%3Ffeature%3Dsampler.wrap%26wrapS%3DREPEAT%26wrapT%3DREPEAT%26samplerPresent%3Dtrue`
(the CORS header lets the hosted viewer fetch it). The index page builds these links for you.

## Layout and browser-safe core

```
src/builder   Doc (views/accessors/images), GLB v2, base64, sha256     } browser-safe:
src/raster    RGBA image, deterministic PNG, 5x7 font, check/X art     } no node:*, no Buffer,
src/cell      CellBuilder, SheetComposer (+ dedup scene)               } no fs/path/crypto/http
src/oracle    oracle kinds, marker metadata, uvSelect simulator        } (enforced by a test)
src/features  FeatureModule contract, registry, Texture_Sampler        }
src/permute   cartesian, constraints, pairwise, --where parser         }
src/core.ts   generateSuite / generateOne / planTests / manifestFor    }  exported via src/index.ts
src/cli.ts, src/server/*, src/node/*, src/validate.ts                  Node-only
```

## Adding a feature module

1. Create `src/features/myFeature.ts` exporting a `FeatureModule` via `registerFeature({...})`:
   `id`, `group` (output folder), `summary`, `axes` (`{name, values}`), optional `valid(p)`
   (`true` or the reason the combination is filtered out), `oracle`, optional `minVersion` /
   `extensionsUsed`, `build(p, cell)` (use `cell.addQuad` / `cell.addUvMarker` / `cell.addMarker`;
   markers get their world-space box automatically), and `mutants` (`mutate(p)` = what a broken viewer
   effectively renders).
2. For CPU-checkable oracles add `simulate(markers, viewer)`; the generic tests then require green for
   the correct reading and red for each mutant.
3. Geometric (occlusion / reveal) modules also declare, per mutant, `rewrite(json, p)` (the generated glTF as a broken
   viewer reads it) and/or `evalOptions`; `src/oracle/sceneEval.ts` is a browser-safe CPU scene evaluator (accessor
   decoding incl. sparse, node worlds, morph weights, static skinning, primitive modes, front-face rule, visibility)
   that `tests/geom.test.ts` uses to prove the correct reading covers the red X and every mutant exposes it.
   Optional module flags: `sheet: false` (no sheet, e.g. several scenes), `unsupportedFormats(p)` (formats that cannot
   carry a permutation, e.g. a second buffer in GLB), `finalize(p, doc)` (restructure the finished single-cell document).
   `expected-failures.json` lists renderer gaps found while rendering the assets.
4. Import it from `src/features/index.ts`. Nothing in `permute`, `emit`, `core`, the CLI or the server
   changes.

## Texture_Sampler (`sampler.wrap`)

Axes `wrapS`, `wrapT` in {REPEAT, CLAMP_TO_EDGE, MIRRORED_REPEAT} and `samplerPresent`; an absent sampler
means REPEAT, so `samplerPresent=false` only combines with REPEAT/REPEAT (10 valid of 18). The shared
256x256 atlas has a green-framed check tile at top-left and red-framed X tiles elsewhere; each marker
quad's UV window spans exactly one tile and is placed outside [0,1] so only the correct wrap mode lands
on the check tile. Filters are NEAREST, no mipmaps. See the header of `src/features/textureSampler.ts`.

## Tests / CI

`pnpm test` (vitest), `pnpm typecheck`. CI: install, typecheck, test, `gltf-cts check`,
`gltf-cts generate --out $RUNNER_TEMP/out`, `gltf-cts validate $RUNNER_TEMP/out`.

## Geometry and structure groups (occlude / reveal)

Every cell has a red X plate (0.80 wide, +0.01 z) under a green check plate (0.86 wide, +0.02 z) that only
covers it when the feature is read correctly. Headers of `src/features/geom/*.ts` document each design.

| Group (`id`) | Axes | Valid / total |
| --- | --- | --- |
| Buffer_Layout (`buffer.layout`) | tight/interleaved, accessor byteOffset, bufferView byteOffset, 1/2 buffers (buffer 1 is a data URI, so those cells have no GLB) | 12 |
| Accessor_ComponentType (`accessor.componentType`) | indices none/u8/u16/u32, TEXCOORD_0 float/unorm8/unorm16, COLOR_0 VEC3/VEC4 x float/unorm8/unorm16 (one factor at a time) | 12 |
| Accessor_Sparse (`accessor.sparse`) | base present/absent, index type u8/u16/u32, POSITION/TEXCOORD_0 | 12 |
| Mesh_PrimitiveMode (`mesh.primitiveMode`) | 7 modes x indexed (line/point modes are goldenOnly ✓ glyphs) | 14 |
| Node_Transform (`node.transform`) | matrix/TRS/T/R/S, depth 1-3, negative scale none/one/three axes | 33 |
| Scene (`scene.default`) | `scene` 0/1/omitted, 1/2 scenes (no sheet) | 4 |
| Mesh_Morph (`mesh.morphStatic`) | weights on mesh/node/both, 1/2 targets, POSITION/TEXCOORD_0 | 12 |
| Skin_Static (`skin.static`) | 1/2 joints, inverseBindMatrices present/absent, skeleton set/unset, JOINTS_0 u8/u16 | 16 |
| Accessor_SparseUse (`accessor.sparseUse`) | sparse on morph target deltas (#61), indices, normalized unorm8 / unorm16 TEXCOORD_0, inverseBindMatrices, an interleaved (byteStride) base bufferView, count == accessor.count; base present/absent x index type u8/u16/u32 (spec l.1531-1542) | 40 |
| Skin_MeshNode (`skin.meshNode`) | the skinned mesh node (and its parent) carries a transform that must be ignored (spec l.2261, l.2281-2287, Sample-Assets #263): root TRS / `matrix`, transformed parent, child of a joint, zero scale on the node or its parent (still drawn, l.993) | 6 |
| Skin_Winding (`skin.winding`) | single-sided skinned plate: winding from the determinant of `skin.skeleton` or of the joints' lowest common ancestor, never from the mesh node (l.2254-2257, Sample-Assets #312: node / joint negative scale); skin attributes on a node without `skin` are rigid (l.2205) | 22 |
| Skin_MorphOrder (`skin.morphOrder`) | skinned + morphed plate: the delta is applied before skinning (l.2005); joint rotated / scaled, 1 or 2 joints, weights on mesh or node | 12 |
| Mesh_Instancing (`mesh.instancing`) | one mesh, two nodes: different transforms, per-node weights over the mesh default (explicit zero too), skinned vs rigid, two skins (l.2176, l.2221) | 6 |
| Mesh_MorphInit (`mesh.morphInit`) | all-zero POSITION / TEXCOORD_0 / COLOR_0 originals and ONE target with the real values; weights on mesh / node / both; w = 1, 0.5 (delta x2), 2 (delta x0.5), -1 (delta x-1); one extra cell whose degenerate base point lies outside the camera view | 37 |
| Mesh_MorphInitLit (`mesh.morphInitLit`, lit) | the same for NORMAL / TANGENT (unit-length nonsense originals), green only when the shading normal faces the sun | 24 |
| Mesh_MorphPartial (`mesh.morphPartial`, lit) | target 0 only POSITION, target 1 only NORMAL, weight states [0,0] [0,1] [1,0] [1,1], and the same with explicit zero accessors (fallback) | 8 |
| Mesh_MorphColorClamp (`mesh.morphColorClamp`) | clamp(original + sum w t) with negative weights, read through alpha (MASK / BLEND) or the red channel | 4 |
| Mesh_MorphTexCoords (`mesh.morphTexCoords`) | TEXCOORD_0 only / TEXCOORD_1 only / both (opposite deltas), base colour texture on set 0, emissive texture on set 1, 4 weight cases | 12 |
| Mesh_MorphNormals (`mesh.morphNormals`, lit) | POSITION+NORMAL both applied, POSITION-only keeps normals, NORMAL-only keeps positions, no normals = flat normals at every state, TANGENT without NORMAL ignored | 5 |
| Mesh_MorphTangentSpace (`mesh.morphTangentSpace`, lit) | issue 308: original with NORMAL+TANGENT / NORMAL / TANGENT (ignored) / neither, crossed with every subset of POSITION, NORMAL, TANGENT, TEXCOORD_0 a target modifies, normal-textured lit plate | 32 |
| Mesh_MorphColorAlpha (`mesh.morphColorAlpha`) | COLOR_0 VEC3 / VEC4 mixing: VEC3 original = alpha 1, VEC3 delta = alpha delta 0, targets [4] [3,4] [4,3] on both original types | 8 |

## Morph targets (issue 301)

KhronosGroup/glTF-Sample-Assets issue #301 ("More advanced morph target tests", javagl and lexaknyazev) lists the morph cases that the earlier modules
(`mesh.morphStatic`, `mesh.morphAttributes`, `animation.weights`, the comparePair `mesh.morphLit`) did not cover. Each is a self-verifying module; the headers of
`src/features/geom/morph*.ts` carry the designs and the spec lines (Specification.adoc at `895b1e2a5e`: "Applying Morph Data" l.1961-1998).

| Issue case | Module (`id`) |
| --- | --- |
| 1 / 2 initialise from a single target, original zeros (nonsense unit NORMAL / TANGENT), weights on mesh / node / both, doubled delta with w 0.5, w 2 and w -1 | `mesh.morphInit` (POSITION, TEXCOORD_0, COLOR_0), `mesh.morphInitLit` (NORMAL, TANGENT) |
| 3 partial targets and the fallback with explicit zero accessors | `mesh.morphPartial` |
| 4 colour clamping after the sum | `mesh.morphColorClamp` |
| 5 TEXCOORD_0 / TEXCOORD_1 / both | `mesh.morphTexCoords` |
| 6 normals (a) both deltas, (b) POSITION only, (c) NORMAL only, (d) no normals, (e) tangents without normals | `mesh.morphNormals` |
| 7 COLOR_0 VEC3 / VEC4 mixing and alpha | `mesh.morphColorAlpha` |

How they are made self-verifying:
- **Weights.** Every "initialise" cell reaches the same final value with delta x1 / w 1, delta x2 / w 0.5, delta x0.5 / w 2 and delta x-1 / w -1, so a viewer that clamps weights to [0, 1], snaps them to {0, 1} or ignores the sign shows the wrong state. The all-zero POSITION base is deliberate (lexaknyazev: viewers that glitch on it have a bug); `mesh.morphStatic` keeps its non-degenerate base.
- **The lit plate** (`morphKit.ts`). A wrong normal only changes shading, which cannot flip a colour class under the harness's lit staging (sun plus ambient). The plate therefore carries an `occlusionTexture` of 0 (it removes the ambient only, so a normal facing away leaves the surface black), a green base (0, 1, 0.1) and a dark-red X emissive glyph; the sample points sit on the strokes. A plate shaded with the right normal reads green, with a wrong one it reads RED. Every case is built so that the right normal faces the fixed sun (n.l about 0.9) and the wrong one is perpendicular to it (the tangent cases use a normal map whose z is 0 on a plane tilted 64 degrees, so that rotating the tangent turns the world normal around the plane normal). Engines that ignore the occlusion texture for ambient light (Babylon.js) show the wrong state dim instead of red: still not green, judged as a weak catch.
- **Alpha and colour.** A colour or alpha value is read through red / green reveal pairs (a plate over opaque backdrops): the cross-fade of `morphColorAlpha` is green only at alpha 0.5 (alpha 0 reveals a red backdrop under the left half, alpha 1 a red plate over the right half), and `morphColorClamp` turns the value into alpha (MASK / BLEND) because a clamp error can only make a colour larger.
- **Mutants** are JSON rewrites (ignore the target, the node or mesh weights, clamp / snap / negate the weights, drop POSITION or NORMAL deltas, drop partial targets, read tangents without normals, ...). The colour-arithmetic bugs (clamp the sum or each term before adding the original, VEC3 delta given alpha 1, VEC3 original given alpha 0, VEC4 alpha dropped, element type taken from the first target) are BAKED by `bakeColor0`: the asset is rewritten as a static colour holding what the wrong viewer computes.
- **Oracle proof.** `src/oracle/morphRender.ts` is a small CPU reference renderer that follows the spec's morph arithmetic (weights, VEC3 / VEC4 colour, flat normals recomputed from the morphed positions, intact normals, tangent generation, BLEND / MASK compositing, the lit staging). `tests/morph301.test.ts` proves with it that every cell is all-green with no red anywhere and that each mutant is not green (and shows red, except the listed `SOFT` cells where the wrong state is only dim or mixed).
- **Not covered here:** the animated variant of the partial-target states (the four states are static cells), colour values that are not clamped at all (invisible: the output clamps anyway) and issue #308 (the 32+ morphed tangent-space combinations). #308 fits the same pieces: one `mesh.morphTangentSpace` module whose axes are NORMAL / TANGENT present or absent in the primitive and in each target, with or without a normal texture, using `litPlateMaterial` and the `N_PERP` / `T_C` frame of `morphKit.ts`.

### Morphed tangent space (issue 308)

`mesh.morphTangentSpace` answers glTF-Sample-Assets issue #308 in one module: axis `base` is the original primitive (`NT` NORMAL + TANGENT, `N` NORMAL, `T` TANGENT without NORMAL (ignored, l.1818), `none`) and axis `mask` is the subset of POSITION / NORMAL / TANGENT / TEXCOORD_0 (letters P N T U) that one morph target modifies: 15 + 7 + 7 + 3 = 32 cases, each a normal-textured lit plate (green only when the final shading normal faces the sun).
- Every morphed attribute holds a garbage rest value and the delta brings it to the final one; an attribute not in the mask holds its final value, so ignoring a delta, applying it to the wrong attribute, or recomputing a value that must stay intact (provided normals and tangents, l.2009 / l.2013) shows a dark plate. The garbage values were searched numerically so that no combination of them reads bright under any of three shading models (tangent attribute, screen-derivative frame, tangents generated once from the rest pose).
- Provided normals are not flat (per-vertex tilt) and differ from the geometry's flat normal; provided tangents differ from what MikkTSpace generates from the UVs; base `T` carries a garbage TANGENT and garbage TANGENT deltas that must be ignored (l.2011). Not covered: several targets or primitives per mesh, TANGENT deltas on a primitive without TANGENT for base `N` / `none`, the issue's "variations of the originals".
- Engine findings (expected-failures.json): three.js ignores TANGENT and TEXCOORD morph targets, uses a TANGENT without NORMAL and throws on a NORMAL-only target; the Sample Renderer generates tangents once at load from the rest pose and ignores the UVs in its derivative branch when they change by less than 0.01 per pixel; Babylon.js passes all 32 cases.

## Animation groups (lockstep oracle)

Animation must be judgeable in any viewer at any moment: looping or not, any playback speed, any start time. So no test says
"at t = 1 s the check covers the X". Each test is a **pair of plates animated along the same world-space path in the same
animation** (animation 0, the one viewers play by default):

- the red X plate is driven by a trivially correct **reference**: dense LINEAR float keys (30 per second, plus the test channel's key
  times, plus a near-coincident key pair `t - 1e-4`, `t` at every STEP edge) resampled from the intended motion by the CPU evaluator
  (`src/oracle/animation.ts`). It uses no feature under test, so it cannot share a bug with the check;
- the green check plate is larger than the X by `MARGIN` (0.015) per side and is driven by the **test channel** (STEP, CUBICSPLINE with
  tangents, slerp over large angles, normalized-integer outputs, scale, weights, skin joints, ...).

A correct viewer keeps the check over the X at every instant. A wrong interpolation, decoding or clamping makes them diverge and the
X shows. A viewer that does not animate at all shows the X too: the check node's *rest* transform is displaced from where the X
rests (its t = 0 pose). Error bound of the reference: linear resampling at step h of a motion with second derivative bounded by M
deviates at most `M h^2 / 8` (1.4e-4 per unit of M at 30 Hz) and is exact at the test channel's keys; the motions here stay under 1.2e-3,
a tenth of the margin. `tests/animation.test.ts` measures the real deviation on a 1/240 s grid and fails above MARGIN / 4.

| Group (`id`) | Axes | Valid |
| --- | --- | --- |
| Animation_Node (`animation.trs`) | path translation / rotation / scale, STEP / LINEAR / CUBICSPLINE, rotation output float32 / snorm8 / unorm8 / snorm16 / unorm16, one node / several channels on a node / animated parent + child | 37 |
| Animation_Morph (`animation.weights`) | STEP / LINEAR / CUBICSPLINE, weights output float32 / snorm8 / unorm8 / snorm16 / unorm16, 1 or 2 targets (non-degenerate base plate; the target moves it) | 26 |
| Animation_Skin (`animation.skin`) | animate the joint or its parent, translation / rotation, STEP / LINEAR / CUBICSPLINE (skinned check plate vs a plain X plate driven by the joint matrices) | 12 |
| Animation_Sampler (`animation.sampler`) | key times not starting at 0, hold after the last key, single key, non-uniform key spacing, samplers sharing an input accessor, one sampler on two channels, a second animation in the asset, omitted `interpolation`; x STEP / LINEAR / CUBICSPLINE | 21 |
| Animation_Rotation (`animation.rotation`) | slerp branches (#317): orthogonal keys d = 0, antipodal keys (d = -1, negated lerp), near-identical keys (lerp fallback), identical keys with d > 1 (clamp); CUBICSPLINE rotation with a negative dot product takes the long path and is renormalised (#316, l.3499) | 5 |
| Animation_Sparse (`animation.sparse`) | sampler input / output / both stored sparsely, base present/absent, translation / rotation, LINEAR / CUBICSPLINE, float / snorm16 sparse values (l.1531-1542) | 28 |
| Animation_Instancing (`animation.instancingWeights`) | a weights channel animates one instance of a shared morphing mesh; the other instance keeps node weights / the mesh default / no weights (static check plate judged at every time; any leak shows the X) | 6 |

Key details: rotation LINEAR uses > 170 degree spans with the third key stored as `-q` (the shortest-path flip), so slerp, nlerp and
Euler lerp all differ; CUBICSPLINE keys at 0, 1, 3 s so a tangent not scaled by the key interval shows; unsigned outputs carry only
non-negative components (and no cubic tangents). Plates float at z = 0.15 so an X tilt never dips behind the backplate. These groups
have no sheet (one animation per asset).

Manifest and render check: a test carries `times` (seconds, inside the animation: 0, interior points of every segment, shortly before the
end; never an exact STEP key time) and every marker carries a `timed` frame (AABB + sample points) per time. The harness renders each
time (`RenderRequest.time`: three.js `AnimationMixer.setTime` with every clip, Babylon `goToFrame(t * 60)` on every animation group, the
Sample Renderer's `animationIndices` + `animationTimer.setTimeOverride`). The real asset must pass at **all** times; a mutant is caught when
**any** time catches it. Animated markers add 20 rim points hugging the check plate's edge and use stricter bars (97% green, 2% red),
so any misplacement that lets the X show is a failure. Goldens: the t = 0 screenshot plus `strip.png` (4 frames); failure-mode shots are the
catching frame. Mutants (JSON rewrites): STEP read as LINEAR and the reverse, missing `interpolation` read as STEP, CUBICSPLINE read as
LINEAR on the value elements / zero tangents / tangents not scaled by the key interval, rotation nlerp / Euler lerp / no shortest path
(baked: the evaluator runs the bug, the asset is rewritten as dense LINEAR keys), signed normalized read as unsigned, normalized not decoded
(weights), only the first channel per node / per sampler, weights channel ignored, parent channels ignored, joint animation ignored, no
clamping outside the key range, first key rebased to time 0, single-key samplers dropped, animation not played.

### KHR_animation_pointer (`src/features/khr/animationPointer*.ts`)

Pointer channels (`target.path = "pointer"`, no `node`, `extensions.KHR_animation_pointer.pointer`) reuse the lockstep oracle above; the CPU evaluator
(`src/oracle/animation.ts`) resolves node pointers (`/nodes/N/translation|rotation|scale|weights`) as node channels and exposes every other pointer through
`pointerChannels`. A viewer without the extension ignores node-less channels, so the check side stays at its displaced rest value and the X shows.

| Group (`id`) | What moves | Oracle |
| --- | --- | --- |
| KHR_animation_pointer (`khr.animationPointer.node`) | node translation / rotation / scale / weights by pointer; alone, next to plain node channels of other properties, all pointers, parent + child | lockstep (X plate = plain node channels) |
| KHR_animation_pointer_texture_transform (`khr.animationPointer.texture`) | `offset` / `scale` / `rotation` of the baseColorTexture KHR_texture_transform: a green block of an alpha-masked texture moves / resizes / turns | lockstep (X plate = node TRS of the block pose) |
| KHR_animation_pointer_material (`khr.animationPointer.material`) | baseColorFactor, emissiveFactor, emissiveStrength, alphaCutoff (rest value fails, every key is green) | static colour, weak on STEP vs LINEAR (convex colour classes) |
| KHR_animation_pointer_node_visibility (`khr.animationPointer.visibility`) | `/nodes/N/extensions/KHR_node_visibility/visible` (bool, STEP) on the plate or its parent; red decoy plate hidden only by a channel | static colour at manifest times |

`tests/khrAnimationPointer.test.ts` proves correct = green and every declared mutant red (node, texture) or not green (material, visibility; an
Object Model applier writes the sampled values into the JSON, then the static evaluator judges it). three.js r187 GLTFLoader has no KHR_animation_pointer
(nor KHR_node_visibility): every pointer test is an expected red in `expected-failures.json`.

## Compression extensions (`ext.dracoCompression`, `ext.meshopt`)

`src/features/khr/dracoCompression.ts` (KHR_draco_mesh_compression, 28 assets) and `src/features/khr/meshopt.ts` (KHR_meshopt_compression, a release candidate; 36 assets). Occlusion family: the green check plate
(4 vertices, 2 triangles) exists ONLY inside the compressed data, the red X plate is plain. A viewer that cannot decode, ignores the extension or decodes the wrong attribute shows the X.

- **Optional form** (`form=decoy` / `optional`): the core accessors / the fallback buffer view hold a deliberate DECOY (positions collapsed on a diagonal with the same min / max, clockwise indices, the X tile's UVs, normals facing away,
  a white vertex colour on the orange tile). The spec's non-normative advice is equivalent fallback data; a decoy is still valid glTF and is the only way to prove which data the viewer used.
- **Required form** (`form=required`): no fallback at all (Draco: accessors without bufferView, `extensionsRequired`; meshopt: a placeholder buffer without uri tagged `fallback: true`, `extensionsRequired`). A viewer without the decoder must
  refuse; the harness sees "no green", the same outcome as a red X.
- Draco axes: attrs in the stream (POSITION only with plain UVs / + TEXCOORD_0 / + NORMAL / + COLOR_0 / all), quantization 14-12-10 vs 8 bits, attribute ids in encoder order or REVERSED. Plain attributes beside the stream follow the DECODED vertex
  order (Draco reorders vertices, README l.141). NORMAL permutations use the lit staging (baseColorFactor 0.4 keeps the dark decoy out of the green class).
- meshopt axes: case (separate / interleaved views, u32 triangles, INDICES mode u16 / u32, mixed compressed + plain views, EXPONENTIAL positions, OCTAHEDRAL int8 / int16 normals with KHR_mesh_quantization, COLOR filter u8 / u16, QUATERNION animation output),
  form, bitstream v1 / v0, and a control namespace: the same v0 baseline assets under the multi-vendor `EXT_meshopt_compression` name (README l.208-232).
- Encoders are NOT in the core: `scripts/gen-compressed.ts` (draco3d 1.5.9, meshoptimizer 1.3.0, pinned devDependencies) writes `src/features/khr/blobs/{draco,meshopt}.ts`; `pnpm gen:compressed --check` and `tests/compressedBlobs.test.ts` verify the committed bytes are what
  the encoders produce today (byte-identical, twice per process and across runs: both are deterministic wasm encoders) and that every blob decodes to the expected geometry with the real decoders.
- `tests/khrCompression.test.ts`: reference viewers (tests/compressedViewer.ts) apply the specs' loading rules with the real decoders and hand the decoded plain glTF to the CPU scene evaluator: correct = green, every mutant (ignores the extension, one attribute
  not decoded, attribute ids swapped / assumed in semantic order, index views not decoded, filter skipped, interleaved stride ignored) not green. Decoders for the browsers are local: three.js DRACOLoader + MeshoptDecoder (`/draco/`), Babylon.js's own
  `assets/Draco` + `assets/meshopt` (`/babylon-draco/`, `/babylon-meshopt/`), the Sample Renderer's `libs/draco_decoder_gltf.js` (it bundles its meshopt decoder).
- The validator knows neither extension (INFO UNSUPPORTED_EXTENSION, 0 errors, 0 warnings); the tests check the meshopt validity rules (l.79-89, 127-157) themselves.

## Material and texture modules (M1-mat)

All are static, metallic 0 / roughness 1 unless stated, and covered by CPU simulator tests
(`tests/material.test.ts`, evaluator in `src/oracle/material.ts`: factor x texture x COLOR_0, sRGB
encode, alphaMode/cutoff, culling): the correct reading is green at every marker sample point, and every
declared mutant is not-green (mostly red) somewhere. Header comments in each module explain the art.

| Feature id | Group | Axes | Oracle |
| --- | --- | --- | --- |
| `material.baseColor` | Material_Base | factor set/default, texture none/present, texCoord 0/1, COLOR_0 present/absent (11 valid) | subtractive: orange x red-stripping terms = green |
| `material.alphaMode` | Material_Alpha | mode OPAQUE / MASK 0.25 / MASK default / MASK 0.75 / BLEND x alpha from factor / texture / COLOR_0 VEC4 (15) | reveal (keeper + discarder regions) |
| `material.doubleSided` | Material_DoubleSided | doubleSided x plate facing toward/away (4) | reveal |
| `material.emissive` | Material_Emissive | factorOnly / textureOnly / both on a black base (3) | subtractive; "no emission" shows a dark-red X |
| `material.pbr` | Material_PBR | property (metallicRoughness, ...Factors, normalScale, occlusionStrength) x variant a/b (8) | comparePair, golden-backed |
| `texture.image` | Texture_Image | PNG/JPEG x uri/bufferView/dataUri (6) | uvSelect-style (orange factor x cyan image) |
| `sampler.filter` | Texture_SamplerFilter | magFilter x minFilter incl. mipmap modes and unset (21) | comparePair where deterministic, else golden |

Notes. Image sources: `uri` (external file) exists only in the `glTF/` layout, and a data URI is not used inside a
GLB; other containers use their default (bufferView / data URI), see `DocImage.source`. JPEGs come from the in-repo
baseline encoder (`src/raster/jpeg.ts`). Known weak oracles: omitting baseColorFactor / COLOR_0 / baseColorTexture or an
emissive term leaves a non-green "other" colour (teal / yellow / white), not red, because a product of terms can only
remove light; PBR pairs are compared by effective parameters on the CPU and by eye / golden in a real viewer; a missing
ignoring occlusion entirely and non-mipmapped / unset sampler filters are golden-only (the back-face normal flip and the direct / indirect scope of the occlusion texture are self-verifying in `lit.normalGate`).

## Shading-normal rules (`lit.normalGate`, Lit_NormalGate)

Self-verifying replacement for the old lit comparePairs, in the asset-lights staging (`lighting: "asset"`: no ambient, no environment, the only light
is the asset's own KHR_lights_punctual directional light; the occlusion cells use `lighting: "furnace"`, a uniform white environment). The plate is
a metal (green, roughness 0.25) and the light is placed on the mirror direction of the EXPECTED shading normal for the orthographic view +Z, so the GGX
peak shows green only at that normal; any other normal (smooth, +Z, garbage tangent, wrong set, flipped bitangent) is tens of degrees off and leaves
the plate black with a dim red X (an emissive ghost texture; the neighbour faces of the shared-vertex roofs sample its black margin).

| case | topology | rule | wrong readings (mutants) |
| --- | --- | --- | --- |
| `flat` | triangles (indexed roof), strip (roof), triangles-noindex / fan (tilted quad) | no NORMAL: flat normals, also on shared vertices (l.1818-1823) | smooth normals, +Z, clockwise flat normal |
| `flat-tangents-ignored` | 4 | no NORMAL + garbage TANGENT + normal texture: tangents ignored (l.1818) | tangents used |
| `tangent-uv1` | 4 | NORMAL, no TANGENT, `normalTexture.texCoord = 1` against a rotated TEXCOORD_1: tangents from that set (l.1826, Sample-Assets #307 base cases with topology variants) | generated from TEXCOORD_0, T = +X |
| `bitangent-w+1`, `bitangent-w-1` | triangles | B = cross(N, T) * w (l.1830), green = +Y (l.2873) | w ignored, cross(T, N), green inverted |
| `backface` | triangles | double-sided back face: normal negated (l.2965) | not flipped |
| `occ-direct` | triangles | R = 0, strength 1 under a directional light: direct light is not dimmed (l.2885-2889) | occlusion applied to direct light |
| `occ-strength0`, `occ-partial`, `occ-full`, `occ-none` | triangles | furnace: effective occlusion 1 + strength * (R - 1) (l.2897-2901) on indirect light; strength 0 = off, default strength 1 = full | strength ignored, occlusion ignored, read from G |

`shadeAsset` in the module is an independent CPU reader of the glTF (a spec-conforming viewer: flat normals, UV-derived tangents, GGX, back faces)
used by `tests/litNormalGate.test.ts`: correct = every sample point green, every mutant red. The old `lit.shading` pairs stay as a comparePair
cross-check. Not tested: a normal texture on a back face (the spec does not define the tangent frame there), UV seams and degenerate UVs for MikkTSpace.

## Texture and material-slot gaps (P1 audit)

Eight gaps of the spec audit, each with a self-verifying oracle (green plate, red when mis-read) and mutants that are JSON rewrites of what a wrong viewer shows:

| Module | Group | Spec | What it checks |
| --- | --- | --- | --- |
| `texture.pngKind` | Texture_PngKinds | l.2464-2470 | PNG colour types and bit depths: greyscale 1/2/4/8/16 bit gives R = G = B, greyscale + alpha, `tRNS` on palette / grey / RGB, RGB 16 bit, RGBA 8/16 bit. Written by `encodePngKind` (`src/raster/png.ts`, checked against pngjs in `tests/pngKinds.test.ts`). Colour cells: orange factor x cyan texel; alpha cells: two MASK plates over a green backdrop, the discarded plate is red |
| `texture.embeddedColour` | Texture_EmbeddedColour | l.2447, 2478-2480, 2534-2535 | PNG `iCCP` / `cHRM`+`gAMA` / `gAMA` and JPEG ICC must be ignored (a profile that swaps red and green turns the plate red when honoured; `src/raster/colourData.ts`), JPEG Exif orientation 2, 3, 4, 6, 7, 8 must be ignored (honouring it moves the check tile away) |
| `material.slotChannels` | Material_SlotChannels | l.2665, 2740, 2791, 2871, 2889 | `texCoord` of the emissive, normal, occlusion and metallic-roughness slots; ignored channels (alpha 0 texels, decoys in R / G / B / A). Probes: flat staging (emissive), "asset" light (normal), "furnace" (occlusion; metallic-roughness through a transmissive plate that only a metal blocks) |
| `material.slotDefaults` | Material_SlotDefaults | l.2705, 2808 | `emissiveFactor` omitted (an emissive texture alone shows nothing), COLOR_0 linear (an sRGB-decoded COLOR_0 only darkens: the cell fails olive, a decode cannot reach red) |
| `material.coreGates` | Material_CoreGates | l.2705, 2678 | four one-plate cells for rules every other module only contains: `pbrMetallicRoughness` (an alpha-0 MASK plate that is drawn only when the object is ignored), `textureInfo.index` (a decoy red-cross texture), COLOR_0 as an extra multiplier (ignored; replacing the base colour). Red when read wrongly |
| `material.litGates` | Material_LitGates | G55, G64, l.2678, 2970 | asset-light gates: `roughnessFactor` (a smooth lobe adds green over a red bed; the omitted default 1 adds no red lobe over a green bed) and the default material as a metal (a vertex-coloured primitive without `material` is a green metal; a matte default clips to white: not green, red is impossible there) |
| `mesh.primitiveModeGate` | Mesh_PrimitiveModeGate | l.1760-1780, 2981 | POINTS / LINES / LINE_STRIP / LINE_LOOP as a dense field over a red plate (point and line size are not defined by the spec, so the field is dense for any size): not drawn, drawn as triangles, strip as lines and a loop without its closing segment all show red. LINES read as a strip only ADDS pixels that are already green and stays a golden comparison in `mesh.primitiveMode` |
| `ext.textureTransformSlots` | KHR_texture_transform_Slots | ext. l.51 | the transform on the normal, occlusion, metallic-roughness and transmission (extension) textures, with texCoord absent / override / override to 0 |
| `ext.textureTransformPair` | KHR_texture_transform_Pair | ext. l.51 | two slots of one material with different transforms (a shared matrix fails) |
| `ext.textureTransform` | KHR_texture_transform | ext. l.58 | gained `texCoord = overrideToZero` (textureInfo 1, extension 0: the falsy zero) and the mutant `zero-texcoord-as-absent` |

Mutants that cannot be red: greyscale decoded into the red channel only (dark, not red: a grey texel has one hue), an sRGB-decoded COLOR_0 (a decode only darkens; the best margin is 75 of the 140 sRGB codes a green -> red flip needs), a gamma-honoured `gAMA` chunk (a monotone curve keeps the channel order). They are caught as "not green" (weak in the render report). The sRGB PNG chunk is not a cell: decoders give it priority over `gAMA` / `cHRM`, and honouring it changes no texel.

## Texture and material gaps (P2 audit)

Eleven more modules for the rows G43-G64 of the audit. Each is self-verifying (green when right, red or "not green" when a mutant's JSON rewrite is rendered) unless stated:

| Module | Group | Rows | What it checks |
| --- | --- | --- | --- |
| `material.alphaEdge` | Material_AlphaEdge | G51 G56 G57 G58 G59 | MASK alpha equal to the cutoff is kept (factor 0.5 / 0.5, texture 1.0 / 1.0), cutoff 1.5 discards, `alphaCutoff: 0` is a value, the cutoff is ignored under OPAQUE and BLEND, the texture alpha is linear (128 against cutoff 0.35), the BLEND alpha product with one source at 0 |
| `lit.normalScale` | Lit_NormalScale | G61 | `normalTexture.scale` 0, -1, 2, 4 (X and Y scaled, then normalized) and the surface normal as is without a normal texture: `lit.normalGate`'s metal plate shows its highlight only at the expected normal |
| `material.metalRough` | Material_MetalRough | G55 | metalness from the BLUE channel times `metallicFactor`, and the default `metallicFactor` 1 (a RED metal under a green glow stays green); asset-light staging, a metal has no diffuse term |
| `material.defaultDark` | Material_DefaultDark | G64 | a primitive without material is a metal, so it is dark next to an explicit matte plate. `mustDiffer`, not a colour class: dark is not a class and a primitive without material cannot carry a glow (the explicit-material version is self-verifying in `material.metalRough`) |
| `material.shared` | Material_Shared | G63 | one material on primitives with different attribute sets (explicit NORMAL + TEXCOORD_1 + COLOR_0, tilted plate without NORMAL, NORMAL only, a morph target), separate meshes or primitives of one mesh, both orders: a cached shader variant shows black plates. TANGENT and skinned primitives are not part of the set |
| `sampler.minFilter` | Texture_MinFilter | G48 | SHOULD rules. A minified one-texel ALPHA checker over a MASK plate: every mipmap mode averages it (the plate is kept), without mipmaps it aliases (red behind); NEAREST keeps pure texels. LINEAR (no mipmaps): the same checker with texel alpha 255 / 125 over a 0.5 cutoff: bilinear keeps every pixel, NEAREST cuts half of them (red behind); a LINEAR sampler that is mipmapped is not told apart. Unset minFilter remains golden-only in `sampler.filter` |
| `texture.sharedImage` | Texture_SharedImage | G46 | one image under two samplers (REPEAT / CLAMP, MIRRORED / REPEAT, CLAMP / MIRRORED): the second texture must not inherit the first sampler |
| `texture.sharedTexture` | Texture_SharedTexture | G49 | SHOULD NOT but allowed: one texture in an sRGB (emissive) and a linear (normal) slot, each decoded on its own. The sRGB-decoded normal is red; a linear-decoded emissive tint is only "not green" |
| `texture.imageOpaque` | Texture_ImageOpaque | G43 | images without alpha are opaque under BLEND (RGB PNG, baseline and progressive JPEG), a one-component JPEG gives R = G = B, progressive JPEG (SOF2) decodes. The encoder gained `grey` / `progressive` options (`src/raster/jpeg.ts`) |
| `texture.imageMime` | Texture_ImageMime | G45 | SHOULD: media type from the first bytes: image files without an extension or with the other format's extension. Files only in the glTF folder layout, which the harness does not load (a data URI with a wrong media type is invalid, spec l.532, and is not tested) |
| `sampler.wrapExtra` | Texture_WrapExtra | G47 | wrap modes at NEGATIVE coordinates (-0.4 repeats to 0.6, mirrors to 0.4) and on a 96 x 160 non-power-of-two atlas, also with mipmaps (36 cells) |

`lit.normalGate` exports its plate machinery (`buildDesign`, `designOf`, `shadeAsset`, the constants); `shadeAsset` now reads the metallicRoughness texture. Mutants that cannot be red: a grey JPEG read into the red channel only (dark), a linear-decoded emissive tint next to the highlight, the matte default material (a `mustDiffer` pair), and the four mip modes among themselves (a one-texel checker is the same average at every level, so they are judged as "mipmaps exist").
Not covered: skinned and TANGENT-only primitives of G63, the 50% "over" blend of G59 (the blend space differs by engine), the file-based G45 cases in the render harness, and non-mipmapped LINEAR / unset minFilter (G48).
## Geometry gaps (P2 audit: scenes, meshes, skins)

Rows G15-G41 of [docs/gap-audit.md](docs/gap-audit.md) (B2-B4). Every cell has a self-verifying oracle (occlude / reveal / lockstep) and baked mutants that render red in a correct viewer; `tests/p2geom.test.ts` and `tests/p2lit.test.ts` prove correct = green and every mutant red on the CPU. SHOULD / MAY rules say so in their behaviour title and in the expected-failure reason.

| Module | Rows | What it checks |
| --- | --- | --- |
| `node.hierarchy` | G15, G16, G19, G20, G21 | nodes no scene references (and their subtrees) are not shown; a scaled parent over a rotated child has shear (not a TRS); two mirrors in one chain keep the winding, three flip it; zero-scaled nodes draw nothing and break no sibling (viewers MAY skip them: only "the decoy does not show"); SHOULD: a +1e7 / -1e7 + 0.3 translation pair composes in double precision |
| `lit.nodeNormal` | G17 | asset-lights staging as `lit.normalGate`: normals use the inverse transpose under non-uniform scale and shear, a mirrored node reverses the winding but mirrors the normal once |
| `mesh.primitives` | G23, G24, G26, G27 | four primitives of one mesh (own material, mode, indices, COLOR_0), one material over primitives with different attributes, SHOULD: a primitive without POSITION is skipped, VEC3 COLOR_0 has alpha 1 on BLEND / MASK (float, unorm8, unorm16), COLOR_1 never tints |
| `mesh.stripWinding` | G22 | strip / fan triangles keep one winding (odd strip triangles are not flipped), single-sided, indexed and not, plain and mirrored node |
| `skin.weights` | G35, G36, G37 | unorm8 / unorm16 weights, (MAY) a second JOINTS_1 / WEIGHTS_1 set, zero-weight components between non-zero ones, an IBM accessor with extra elements |
| `skin.joints` | G38, G39 | `joints` listed child first with a transformed non-joint node between joints; one skin on two meshes |
| `animation.skinJoints` | G38 | the same chain animated at its top (lockstep) |
| `animation.mirrorFlip` | G19 | a STEP scale channel flips the determinant sign: the single-sided plate stays front-facing in both states |
| `mesh.pointLineUnlit` | G32 | SHOULD: dense LINES / POINTS glyph without NORMAL under no light reads green (base, COLOR_0, emissive); failures read black, so it is a "lit or not" oracle |
| `ext.nodeVisibilitySkin` | G41 | a hidden joint / skeleton root hides what hangs below it, not the skinned mesh it drives; a hidden skinned node does not draw |

Engine behaviour worth knowing: a uniform scale of a vertex's weights (the unorm `normalized` flag ignored on a single set) is invisible in engines that keep the homogeneous `w` of the skinned position (Babylon.js, Sample Renderer: the perspective divide cancels it), so `skin.weights` also has a mixed unorm8 + float cell where the error is not uniform.

## PBR material extensions (KHR_materials_*)

Ten ratified / RC extensions, one group each (`src/features/khr/*.ts`; the header of every module cites the spec lines it tests):
clearcoat (`khr.clearcoat`), sheen, specular, ior, iridescence, anisotropy, transmission, volume, dispersion, diffuse_transmission. They change
shading, so they cannot be a plain check / X. Every test is a **pair of swatches** (reference left, test right); the harness compares their mean
colours over a marker region. Two oracle kinds: **comparePair** ("same": a texture x factor x channel decoding against the equivalent plain
factor, an extension against its core or sibling-extension equivalent, e.g. `ior` 7/3 against `specularColorFactor` 4, a volume's Beer-Lambert tint
against a thin sphere with that baseColor, diffuse transmission against an opaque plate of the mixed albedo) and **mustDiffer** ("differ": the
reference lacks the extension or has another parameter and the look must change by more than 24/255; a viewer that ignores the extension shows
two equal swatches). Both are "weak" in the coverage matrix by design: they prove decoding and presence, never the BRDF. Mutants are JSON rewrites
applied to both swatches (extension / factor / texture / texCoord ignored, wrong channel, sRGB vs linear, min / max swapped, ...). The pair groups
also test behaviours that need a specific combination (a base normal map under a coat, specular 0 on a metal, F0 clamped before the weight, a
node scale on a volume's thickness, MASK alpha on a transmissive plate, transmission with a diffuse-transmission or volume extension, ...).

Two further modules go beyond pairs. `ext.materialGates` (group Material_Gates, "furnace" staging) holds **self-verifying gates**: one swatch and one
marker, green exactly when the extension is read as specified (a transmissive plate revealing a green backdrop, an opaque plate hiding a red one
because the default transmission factor is 0, MASK alpha discarding a tinted transmissive plate, a metal refusing to transmit, thin-walled and
default-attenuation volumes not tinting, diffuse transmission colouring the plate), clearly not green when a mutant reads it wrongly. Their oracle
is `reveal`, so they count as "covered". `ext.materialCombos` (group Material_Combinations, no sheet because its cells use different stagings)
holds pair cells that mix specular, transmission and volume. KHR_materials_unlit's tilted cells also cover "no upgrade to PBR".

Behaviours that no mean-colour measurement can isolate are marked n/a with a reason in `src/coverage/ext-behaviours-khr.ts` (the Cauchy fit and
the 20 / Abbe encoding of dispersion, the iridescence angle dependence and coat interface, the coat's emission attenuation, the absence of roughness
on the diffuse BTDF, the sheen roughness independence, retroreflection on transmissive lobes, untextured volume media).

Texture slots are tested with a two-texel image and two UV sets: TEXCOORD_0 lands on a decoy texel, TEXCOORD_1 on the value texel, so a slot's
`texCoord` is checked by the same pair as its channel.

Three new lighting stagings (`FeatureModule.lighting`, `RenderRequest.lighting`, all three engines): `"lit"` (as before), `"env"` and `"furnace"`.
`"env"` is image-based lighting from a deterministic procedural environment (`src/oracle/env.ts`): radiance depends only on elevation (so engine
differences in equirect seams cannot matter), with a bright softbox band between +30 and +70 degrees; every swatch is a sphere and the marker
sits on the band's reflection (the "hot" region), the sheen marker on the grazing upper limb. three.js builds a PMREM from a half-float
equirect, Babylon.js an HDR cube texture from a generated `.hdr`, the Sample Renderer loads the same `.hdr` (the sheen LUT it needs is not in
the npm package: a flat 0.2 stands in). `"furnace"` is a uniform white environment (Babylon.js only transmits when an environment exists).
Transmission, volume, dispersion and diffuse transmission use it; the flat / lit stagings are unchanged.

Findings (all in `expected-failures.json` with root causes): three.js has no KHR_materials_diffuse_transmission; Babylon.js 9.38 sRGB-decodes
`clearcoatTexture`, `iridescenceTexture` and `iridescenceThicknessTexture`, decides a transmission / thickness / iridescence factor that starts at 0
once at load (a later animation or pointer write has no effect), does not clamp the specular F0 before applying the weight, and lets diffuse
transmission act together with transmission (the spec says transmission overrides it). (Earlier versions listed "thin-walled transmission renders opaque" and
"volume with KHR_materials_ior / without attenuation renders opaque": a harness artefact, withdrawn 2026-12-05.) Known weak spots: no mutant isolates a sheen colour texture read as linear, an ignored
`sheenRoughnessFactor`, or the anisotropy strength factor (the response is below the pair tolerance); the site viewers do not implement the
`env` / `furnace` stagings yet (only the render harness does).

### Self-verifying PBR gates (`ext.lightGates`, `ext.furnaceGates`; gap-audit G81-G84)

The pair modules above prove decoding, not the BRDF. Two more modules turn the specular-lobe and transmission behaviours into gates (one plate, one `reveal` marker, green when the
extension is read as specified, a RED mutant for every wrong reading). The trick, because an effect that only adds or removes light can only brighten or darken: cast it against a dim bed of
the opposite colour, so its presence / absence flips green and red.

* **`ext.lightGates`** (`Material_LightGates`, staging `asset`: no environment, the asset's own KHR_lights_punctual directional lights; the cell's backplate and label are made
  KHR_materials_unlit so a coloured light cannot wash the frame red). PRESENT gate: red emissive bed + green light, the lobe under test adds green. ABSENT gate: green bed + red light, a lobe that
  should not be there adds red. CROSS-FADE: a red and a green light, the property decides which lobe survives (specular colour; anisotropy direction: half vector tilted 20 degrees along the expected
  direction for the green light and across it for the red one, so `anisotropyRotation` 45 degrees clockwise vs counter-clockwise, texture direction, texture blue strength all swap the winner;
  iridescence thickness: a film of ior 5 turns F0 0.04 into 0.81 (green) at 130 nm and 1.06 (red) at 100 / 160 nm, computed with the spec's thin-film model in `tests/pbrGates.test.ts`).
  Clearcoat: factor / default / texture R / texCoord / roughness factor x texture G / coat normal texture (light on the mirror direction of the tilted normal) / `scale` 0 / base normal map not reaching the coat.
  Specular: factor, A, colour x texture (two gates, each ignoring one operand turns the plate red), F0 clamped before the weight (colour 1000 x 0.05), metals unaffected. IOR: default 1.5, 1 (no
  reflection), 10, 0 (Fresnel 1). Sheen: grazing light, black-metal base (no base lobe), colour x texture, roughness x alpha, roughness 0, under a coat. 64 gates.
* **`ext.furnaceGates`** (`Material_FurnaceGates`, staging `furnace`): base-colour tint of a transmissive plate, roughness blur (red stripe behind the plate), Beer-Lambert with finite distance / colour /
  thickness, thickness texture G (a "window" gate whose absorber keeps 0.59 of G at exponent 0.07 and none at 1) and UV set, node scale on the mesh-space thickness (plate 0.43 / 16 on a node scaled 16),
  base colour next to absorption, a volume WITHOUT transmission (pale-green opaque plate over a pure red backdrop: a plate that transmits turns red), diffuse transmission (red base + green transmitted
  colour; factor, alpha, colour texture, UV sets) and transmission overriding it. 20 gates.

Left weak on purpose (red is provably impossible or needs a measurement no engine reproduces): clearcoat `layered-over-base-and-emission` (the coat only dims the base by its ~4% Fresnel),
`ior`/`volume` refraction (the unrefracted state needs a red backdrop that stays visible in the correct render, which the "no red in a passing render" rule forbids), dispersion (the R / B
channels' screen-space offsets are engine-approximated, no geometry places a stripe between them for all engines; the green channel is not dispersed, so a green correct reading cannot be told
from the plain one), transmission `ior-affects-fresnel-split` / `fraction-of-non-specular-light` / `specular-reflection-unchanged` and the specular / transmission combos (a reflection that
adds the same white to every channel cannot turn a green plate red), `iridescence/uses-ior-and-specular` (a high-index film makes F nearly independent of the base F0: 0.81 vs 0.67),
diffuse transmission `factor-fraction-of-nonspecular` / `volume-boundary-translucency`, volume `nonzero-thickness-volume-boundary`.

Further gate modules / gates added by the weak-extension pass: `ext.retroGates` (`Material_RetroGates`, 14 gates, staging `asset`): the plate's shading normal is bent 50 degrees away from the camera under a headlight (light at the camera), so the regular GGX lobe sits at N.H = 0.64 (~4e-3 of its peak) while the retro lobe (V_retro = reflect(-V, N) gives H = N) hits the peak; a green light over a red bed (present) or a red light over a green bed (absent) turns the factor, default, fractions 0.5 / 0.05, texture R (G decoy), texCoord, factor x texture, the metal and dielectric BRDF and the lobe acting on the KHR_materials_specular-replaced BRDF into green / red verdicts (only the Sample Renderer implements the extension; three.js and Babylon.js are expected failures). `ext.meshQuantGates` (`Mesh_Quantization_Gates`): NORMAL / TANGENT of normalized byte / short under a mirror-direction light (ignored attribute, signed read as unsigned). New gates in `ext.lightGates` (`ir-base-ior`, `ir-base-specular`: a default 1.3 film is very sensitive to the base index, F 0.56 over ior 10, 0.27 over F0 0.4, 0.01 over 1.5) and `ext.furnaceGates` (`dt-half`, `dt-low`, `dt-volume`, `tx-low`: fractional diffuse transmission / transmission and the diffuse BTDF through a volume). Implicit items were given isolating mutants (`output-type-mismatch`, `fallback-accessors-mismatch`, `previous-variant-stays-active`, `ktx2-mimetype-rejected`, `colour-from-color0`, xmp `rejects-asset` / `reads-decoy-as-content`).

Still weak after that pass, with the reason: clearcoat `layered-over-base-and-emission` (a uniform scale below 1 cannot flip a colour class; a red design needs the coat at 88+ degrees where engines clamp N.V differently), dispersion (the channel offsets are engine approximations and a uniform backdrop shows none), transmission `ior-affects-fresnel-split` / `specular-reflection-unchanged`, `ior` / `volume` refraction, specular x transmission combos (the reflected share is a white pedestal on every channel: at most "not green"), KHR_gaussian_splatting `projection` (perspective is the only value; a red design needs splats at several depths whose perspective and orthographic footprints differ non-uniformly, not built), basisu `mip-pyramid-when-minified` (SHOULD).

Engine findings of these gates are in `expected-failures.json`: three.js ignores a provided TANGENT for `clearcoatNormalTexture` (and mirrors its green channel), renders NaN for a sheen roughness of 0
from a texture, has no diffuse transmission; Babylon.js refracts the environment (not the scene) through a thick volume, does not clamp the specular F0 before the weight and sRGB-decodes the
iridescence thickness texture.

## Site viewers (comparing engines)

The site renders every asset in several viewers side by side (`site/viewers/`): the point of the suite is that one viewer
can show a green check where another shows a red X. Every viewer implements `Viewer` (`mount / load / clear / dispose`),
is lazy-loaded (dynamic import, so only selected engines are downloaded) and uses the same presentation: orthographic
front camera looking down -Z fitted to the scene bounds (margin 1.05), flat `#808080` background, no tone mapping,
sRGB output, uniform ambient light, no shadows, no interaction. What each needed:

| Viewer | Version | Configuration |
|---|---|---|
| three.js | 0.187.0 | `site/preview.ts`: OrthographicCamera, AmbientLight at PI (albedo-exact matte), NoToneMapping |
| Babylon.js | 9.38.1 | left-handed + the loader's `__root__` handedness node (glTF X is negated in world space), so the orthographic camera sits at +Z; HemisphericLight with equal sky/ground colour, no environment, no tone mapping, animations not started |
| Khronos Sample Renderer | 1.2.0 | `userCamera` switched to orthographic and placed by hand (tight bounds: its own scene extents are inflated); IBL fed by a flat white `.hdr` + `useUniformEnvironment`; tone map NONE; wasm files copied to `viewers/khronos/libs/` by the site build (same setup as `harness/page/sample.ts`) |
| model-viewer | 4.4.0 | three.js inside; no orthographic camera, so an 8 degree field of view with the camera pulled back; orbit `0deg 90deg`; its built-in neutral environment (a flat custom environment never applied in headless Chromium); tone-mapping none, no shadows, no prompt |

Animated assets get a shared transport under the viewer bar (Play/Pause, time slider, loop, speed): one clock drives every viewer through `Viewer.animation()` (`setTime`; three.js `AnimationMixer.setTime`, Babylon `goToFrame`, Sample Renderer `animationTimer.setTimeOverride`, model-viewer `currentTime`, which plays only the first animation, the reason the lockstep pair lives in animation 0).

Known staging differences: engines with an environment (Khronos, model-viewer) add dielectric specular and metal reflections,
so greens are a little lighter and metallic cells (Material_PBR) are brighter than in three.js / Babylon.js, which have no
environment. Selection is remembered in `localStorage` and in the URL: `generate.html?feature=...&<axis>=<value>&viewers=three,babylon`.

## Render harness

`pnpm render [--renderer three|sample|babylon|all] [--shard i/n] [--feature id] [--out DIR] [--goldens DIR]` (Node only, `harness/`) renders every
manifest test, and every mutant that has a JSON `rewrite`, in headless Playwright Chromium (SwiftShader WebGL) with a fixed
orthographic front camera fitted to the asset bounds. Renderers: three.js 0.187.0 (ambient PI, no tone mapping, sRGB), the
Khronos glTF Sample Renderer 1.2.0 (white uniform HDR environment, no tone mapping, orthographic camera node injected into the
asset) and Babylon.js 9.38.1 (hemispheric white ambient light, no tone mapping, no environment; left-handed, so the camera is
mapped through the loader's `__root__` X mirror by `babylonCamera`; staging shared with the site viewer in
`site/viewers/babylonStage.ts`). Animated tests are rendered at each of their `times` (see Animation groups). Marker AABBs are projected to pixel rectangles and classified with `classifyColour`:

| Check | Rule (`harness/thresholds.ts`) |
| --- | --- |
| area marker, real asset | rectangle shrunk 15% per side: at least 50% green and at most 2% red |
| sample-point marker, real | patches around the marker's sample points: at least 80% green, at most 2% red |
| mutant caught | some marker at least 25% red (10% for sample points), or less green than the real bar (weak); comparePair: swatch means differ by more than 24/255 |
| comparePair, real | the two swatches' mean colours within 24/255 (max channel) |
| goldenOnly | screenshot only, reported as `info` |

Output: `reports/render/{report.json,report.md,index.html,images/}`; exit code 1 on any unexpected failure. Known gaps live in
`expected-failures.json` (matched per renderer, feature, `where`, test glob and optional `mutant`); they report as `xfail`.
Mutants without a `rewrite` (evaluator-only) and mutated assets a renderer cannot load are reported as `skipped`, never as passes.
With `--goldens DIR` (an output tree's `Positive/` or the site's `assets/`) the reference renders are written to
`<Group>/<Name>/screenshot/screenshot.png` and `fail-<mutant>.png` (plus `strip.png` for animations). The reference renderer is chosen per
test, preference Khronos Sample Renderer > Babylon.js > three.js, among renderers whose REAL render has status `pass` (`info` for goldenOnly):
a renderer with a known gap (xfail) never supplies a golden, and a test no renderer passes gets none ("no reference screenshot" in
report.md; `mustRefuse` assets have none by design). A `--shard` run only writes candidates to `<DIR>/<renderer>/...`; `render:merge`
chooses. `report.json` records `goldenSource` per result and `goldens` counts / missing tests. Red means FAIL: a passing real render
with more than 0.3% red pixels over the whole frame (mustRefuse exempt) is itself reported as `fail` ("red visible in a passing render").
Group READMEs gain thumbnail and failure-mode columns
(`generate`/`check` pick up screenshots already in `--out`; without them output is unchanged). Screenshots are never committed.

Sharding and CI: `--shard i/n` renders a deterministic round-robin slice of the test list, and
`pnpm render:merge <dir>... --out DIR [--goldens DIR]` merges partial report directories (report.json, images, and any
`<dir>/goldens` trees) into one report with recomputed summaries; it exits 1 on unexpected failures. CI runs a renderer x shard
matrix plus a merge job. A real asset whose renderer page hangs or crashes is retried on a fresh page (up to 2 times; `retries`
in report.json); corrupt mutants that fail to load are never retried. The HTML report highlights tests where renderers differ.

## KHR_materials_variants selection (`ext.variantSelect`)

`FeatureModule.variant(p)` puts the variant to select (root list index or name) into the manifest (`variant`); `RenderRequest.variant` makes the harness page select it after loading. Engines: Babylon.js `KHR_materials_variants.SelectVariant` (by name; `GetAvailableVariants` lists only variants some mapping names, so the page resolves indices from the asset's root list), Khronos Sample Renderer `state.variant` (by name). three.js GLTFLoader r187 has **no variants support**: the page applies the mappings itself (as three-gltf-extensions' plugin does), so three.js is a harness-provided reference here, not a conformance data point. The primitive's own material is a red X; the selected variant's mapping points at the green check. Mutants: variant-index-off-by-one, mapping-ignored.

## Data-level modules (audit B1: JSON forms, URIs, containers, accessors)

`json.integers` (4.0 / 4e0 / 0.4e1), `json.duplicateKeys`, `json.extras` (extras of every JSON type and unknown properties on every object kind), `asset.version` / `asset.minVersion` (the latter `mustRefuse`),
`uri.dataUrl` (scheme case, percent-encoded payload, media types; Sample-Assets #306), `uri.relative` (percent-encoded / non-ASCII / sub-directory / `./` / `../` file names with literal-name decoy files),
`container.glbExternal` (#76) and `container.glbSlack`, `buffer.overlap` (#311), `buffer.stride`, `accessor.noStorage`, `accessor.highIndex`, `accessor.normalizedDecode`, `image.unknownFormat`, `ext.unknownHosts`.

- **Raw JSON text**: `Doc.textRewrite` post-processes the serialized JSON (token level, any formatting); `FeatureModule.rawJson` makes the harness regenerate the text from the document after a mutant / camera injection (`Doc.lastJson`, `Doc.serialize`).
- **External files**: `FeatureModule.external` ("glTF" or "glTF-Binary") makes the harness serve the test directory over http (`PageServer.mount`, request path decoded once) and every engine loads the main file by URL (`RenderRequest.url`), so its own uri resolution is tested. Decoys are files named like the undecoded uri (`tex%20ture.png`, requested as `tex%2520ture.png`). The harness now generates the glTF folder rendition too.
- **Hosting limits**: GitHub Pages / the `serve` handler serve these names correctly (tests/dataLevel.test.ts); a static host that decodes the path twice would serve the decoy for the real request, and file systems that normalize Unicode (NFD on macOS) can rename the non-ASCII files (generated in NFC). Names avoid `?`, `\`, `:` for Windows checkouts.
- Not covered: version 3.0 (the validator errors, not a valid 2.x asset); a texture referencing an unknown-format image (invalid by spec).
## P2 audit: animation semantics, pointers, compression, lights, camera, linear KTX2 (rows G65, G68-G71, G74-G79)

| Group (`id`) | What it checks | Oracle |
| --- | --- | --- |
| Animation_Semantics (`animation.semantics`) | CUBICSPLINE with different in / out tangents and non-zero unused end tangents (l.3239, l.3466); unanimated TRS keeps its rest value (l.3354); a channel without `target.node` is ignored (l.3305, l.3338); weights animate on a node with `matrix` (l.3296-3303, #283 a) with a T / R / S control | lockstep (X side animates every property, so a reset of unanimated properties only hits the check) |
| KHR_animation_pointer_objects (`khr.animationPointer.objects`) | `/nodes/N/weights/I` (one element), the translation pointer of a node with `matrix` (ObjectModel.adoc: always defined), a node scale that flips sign during playback (winding recomputed at run time, STEP) with a plain-channel control. `/meshes/{}/weights` is NOT an Object Model pointer | lockstep |
| KHR_lights_punctual (`khr.lightsPunctual`, 4 new cases) | light axis under a mirrored parent (directional + spot), under a non-uniformly scaled and rotated parent (spot; MAY-level for the sheared part), explicit intensity 0 adds nothing | probes (reveal) |
| Compression_MorphSkin (`ext.compressedMorphSkin`) | Draco and meshopt (KHR v1, and EXT v0 control) compressed base plate stretched back by a morph delta / two joints; plain delta / JOINTS_0 / WEIGHTS_0 follow the DECODED vertex order (Draco reorders [3,0,2,1]) | occlude; blobs in `blobs/morphSkin.ts` (`pnpm gen:compressed`) |
| KHR_texture_basisu_linear (`ext.basisuLinear`) | a KTX2 normal texture with a LINEAR DFD (UASTC, ETC1S) under the `lit.normalGate` metal-highlight gate, flat-normal decoy PNG; an sRGB transcode bends the normal and kills the highlight. Blobs in `blobs/basisuLinearBlobs.ts` (`pnpm tsx scripts/gen-ktx2.ts`) | reveal |
| KHR_texture_transform (`ext.textureTransform`, new `wrap=CLAMP_TO_EDGE` cell) | transformed UVs in [0,1], untransformed ones outside: a clamp before the transform collapses the window onto the edge | uvSelect |
| KHR_mesh_quantization_divisor (`ext.meshQuantizationDivisor`) | snorm8 / snorm16 TEXCOORD_0 / 127 (32767), amplified by a texture transform scale of 12 / 3200 so a 128 divisor lands on a red X tile | uvSelect |
| Camera_Animated (`camera.animated`) | the view follows an animated camera node (CUBICSPLINE translation, LINEAR rotation, animated parent + child); peephole pieces follow a dense reference of the camera pose | lockstep in view space |

Engine findings of this batch are in `expected-failures.json` (Babylon.js has no animation interpolation for `/nodes/{}/weights/{}`; the Sample Renderer ignores an animated translation of a node loaded with `matrix` and derives the light axis from a decomposed rotation; three.js and Babylon.js read only `EXT_meshopt_compression`; Babylon.js does not load JOINTS_0 / WEIGHTS_0 that sit beside a Draco stream). The Babylon harness page now samples animations at `time` for camera tests too.
