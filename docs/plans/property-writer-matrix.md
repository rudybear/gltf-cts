# Plan: property × writer matrix (KHR_animation_pointer + KHR_interactivity over every Object Model property)

Status: DRAFT for owner approval (2026-12-04). P1, P2, P3, P4 and P5 are implemented (see "P3 as built", "P4 as built" and "P5 as built" at the end).

## Why
Both extensions write into the same set of properties, the glTF Object Model: every node TRS and weight, material factor, every
`KHR_materials_*` property, the texture transform on every textureInfo, lights, cameras and visibility. Today each extension is tested
one item at a time:

- `KHR_animation_pointer` animates about 12 targets in 111 one-cell assets. Most material-extension factors, light and camera
  properties, and texture transforms beyond `baseColorTexture` are never animated.
- `KHR_interactivity` writes each of 151/164 pointers once: `pointer/set` with one trigger (onStart) and one value.
  `pointer/interpolate` reaches only a handful of types.

The "98.4% covered" figure means each spec item is touched once. It says nothing about the *combinations*, and the combinations are
where engines break: an engine that animates `baseColorFactor` may still ignore an animated `clearcoatRoughnessFactor`, or a
`KHR_texture_transform` rotation on `sheenColorTexture`.

## Idea: probe × writer, generated
Every one of these tests is two independent halves:

1. **Property probe.** One per Object Model property (template). It knows how to make that property's value *visible*:
   - the staging: plate or sphere, backdrop, furnace / emissive / lit scenery, its own light;
   - a decoy value **W**, authored in the asset and rendering NOT green;
   - a target value **V** that renders green;
   - the signature, whether the property is read-only or animatable, and the spec references.

   The probes already exist, in three separate copies: the interactivity gates (`ptr/gates.ts`, `gateTables*.ts`), the static
   KHR gates (`khr/materialGates.ts`, `furnaceGates`, `lightGates`, `retroGates`, `meshQuantGates`, `gateKit.ts`) and the
   animation-pointer factor cells (`khr/animationPointerFactors.ts` and the related files).
2. **Writer.** One per way of putting V into the property. A writer authors the asset so that, at the harness capture time, a
   correct engine shows V and a broken one keeps W.

The generator multiplies **probe × writer × trigger/timing × value class**, filtered by validity rules. A new probe gets every writer
for free, and a new writer runs against every probe.

## Design

### 1. Probe registry: `src/probes/`
- `Probe` interface, lifted from `GateDef` and made writer-neutral. It does NOT build graphs or animations.
  - `tmpl` (Object Model template), `sig`, `V`, `W`, `staging`, `material(v)` / `light(v)` / `node(v)`, `post`, `readOnly`,
    `animatable` (Object Model table), `spec`, `uses`.
  - `solo`: properties that change the whole view (camera yfov and aspect, active camera) cannot share a sheet.
- The registry is **driven by the Object Model table** (spec + extension READMEs). There is already a catalogue in
  `src/coverage/ext-catalogue.json`.
  - A unit test fails when a mutable template has no probe. Missing probes then show as an explicit to-do list, not a silent gap.
- **Texture-transform expansion:** every textureInfo slot (core 5, plus clearcoat ×3, sheen ×2, specular ×2, iridescence ×2,
  transmission, volume thickness, anisotropy, diffuse_transmission ×2), times offset / rotation / scale. That is about 75 probes from
  one design: the two-texel image with `GATE_UV`, which already exists.
- The three current consumers are rewritten on top of the registry with **no behaviour change**: interactivity gates, static KHR gates
  and animation-pointer factors. Byte-identical output is checked with `gltf-cts check` before and after the refactor, except where a
  copy was knowingly different.

Expected size: about 250 probes (about 165 Object Model templates, plus the texture-transform expansion, plus node TRS, weights and
visibility).

### 2. Writer registry: `src/writers/`
Each writer exports `valid(probe)`, `build(stage, probe, axes)`, `mutants`, and the capture time it needs.

| Writer | How V arrives | Timing design (binary probe) |
|---|---|---|
| `static` | authored V directly (the core/extension test, kept as the baseline column) | n/a |
| `anim.step` | `KHR_animation_pointer` channel, STEP | keys 0:V, 1:W; capture at t = 0.9 → V (LINEAR would give ≈ W) |
| `anim.linear` | LINEAR | keys chosen so V is reached exactly at capture t, while STEP/held values show W |
| `anim.cubic` | CUBICSPLINE | tangents that put V at capture t only if the Hermite equation is applied (STEP/LINEAR-as-cubic → W side) |
| `anim.slerp` | rotation quaternions (node + texture-transform rotation is float, so not here) | existing slerp twin design |
| `ia.set` | `pointer/set` | trigger axis below |
| `ia.interpolate` | `pointer/interpolate` | verdict on the onTick clock (lesson from 141cfba) |
| `ia.animStart` | graph starts an animation_pointer clip (`animation/start`) | the clip writes V; ties both extensions together |
| `ia.variable` | value computed by math nodes → variable → set | proves the value path, not only the constant |

Interactivity **trigger axis**: onStart, onTick (n-th tick), `event/receive` (after `event/send`), and after a delay. The delay uses a
tick count, not `flow/setDelay`, because the Sample Renderer's delay is wall-clock. onSelect is included only on probes that can share
the scripted-input harness (`inputSmoke`).

**Value-class axis:**
- `typical`: the V/W design.
- `boundary`: V at a legal edge, e.g. factor 0 or 1, roughness 0.
- `invalid`: the write must be rejected and W kept. This covers NaN for interactivity (must → err), a wrong type, read-only templates
  and out-of-range indices. Here the probe's decoy and target swap roles: the green state is "still W".

**Validity rules:**
- Interpolation writers need an animatable template; STEP-only types get `anim.step` only.
- Read-only templates get only the `invalid` class.
- `solo` probes are not packed into sheets.

### 3. Matrix feature modules
- One module per family, so the README, coverage and on-demand UI stay navigable: `matrix.node`, `matrix.material.core`,
  `matrix.material.<ext>` (one per KHR_materials_*), `matrix.textureTransform`, `matrix.lights`, `matrix.cameras`,
  `matrix.visibility`.
- Axes: `probe`, `writer`, `trigger`, `value`.
- **Sheet packing:** cells with compatible staging (furnace / emissive / lit / own-light) go in one asset, up to about 30 cells. The
  render cost is per asset, so this keeps CI time bounded.

### 4. Publishing tiers (owner decision: the site hosts examples, the rest is on demand)
- New `FeatureModule.publish` field:
  - `"all"`: today's behaviour.
  - `"examples"`: only a curated `examples` list is part of the prebuilt suite.
  - `"none"`
- Matrix modules use `"examples"`, which hosts about 1–2 sheets per writer plus a few showcase cells per extension. Only those go into
  `dist-site/assets`, the manifest, the gallery and the render report. The site stays well inside the 1 GB Pages limit (currently
  0.9 GB, and it has its own size guard).
- **On-demand** (`generate.html`):
  - a matrix picker: family → probe(s) × writer(s) × trigger × value, or a "whole sheet for extension X + writer Y" shortcut;
  - generated in the browser with the same browser-safe core, previewed in three.js and Babylon, downloadable as GLB/glTF;
  - shareable URL: `generate.html?feature=matrix.material.clearcoat&probe=clearcoatRoughnessFactor&writer=anim.cubic`.
- CLI: `gltf-cts generate --feature matrix.* --coverage pairwise|full` for local or offline runs.

### 5. CI verification (not hosted, but proven)
Unverified cells are worse than none. So:
- **Every push:** the hosted examples plus the **pairwise** set of every matrix module are rendered in all three engines, with
  mutants. Pairwise is dominated by probe × writer, about 250 × 9 ≈ 2,200 cells, or about 80 sheets per engine, which adds roughly
  3–4 shards per engine. These renders are used for the verdicts and the red-evidence check only; their images are not published.
- **Nightly / workflow_dispatch:** the `full` cartesian product (about 250 × 9 × 5 × 3 ≈ 30k cells, about 1,000 sheets) in more
  shards. Its report is an artifact plus a summary page on the site with no images.
- Red evidence (`red-evidence.json`) and the overclaim guard extend to matrix mutants unchanged.

### 6. Mutants (per writer, so each column proves red)
- **static:** property ignored.
- **anim.\*:**
  - channel dropped;
  - STEP↔LINEAR swap;
  - cubic tangents ignored (treated as LINEAR);
  - wrong keyframe (off by one);
  - pointer resolved to the wrong slot (e.g. `clearcoatTexture` → `clearcoatRoughnessTexture`);
  - an extension pointer ignored while the core pointer works.
- **ia.set:** write ignored; wrong property.
- **ia.interpolate:** never reaches the end; duration halved.
- **trigger:** event never fires.
- **ia.animStart:** start ignored.
- **ia.variable:** value path broken.
- **invalid class:** the write is accepted instead of rejected.

### 7. Coverage model
- New coverage dimension `pair: <template> × <writer>`, with status covered / weak / n/a under the same red-evidence rule.
  `coverage.html` gets a property × writer grid per family (rows: templates, columns: writers, cell: status plus engine failures).
- The headline adds a separate line, "matrix pairs proven: N / M". The existing per-item percentage keeps its meaning.

### 8. Expected failures at scale
- Engine gaps produce many cells. For example, three.js r187 GLTFLoader has no `KHR_animation_pointer` at all, so every
  `anim.*` × probe cell fails.
- Add **rule entries** to `expected-failures.json`: `{engine, match: {writer: "anim.*"}, reason}`, also `match: {probe: "<ext>/*"}`.
  One documented root cause then covers N cells instead of N copies of it.
- The rules are still checked: an unexpected pass of a rule-covered cell is reported (xpass), as today.
- The engine reports gain matrix tables per engine: which writers reach which families.

## Phases
1. **P1: probe registry.** Lift `GateDef` and the static/animation probe copies into `src/probes/`. Rewrite the three consumers. No
   output change (`gltf-cts check`). Add the "every mutable template has a probe" test, with an allowlist of the current gaps.
2. **P2: probe completion.** Texture-transform expansion over every textureInfo; missing light, camera and node probes. Each probe is
   rendered static plus `ia.set` in all three engines, with a set-ignored mutant red.
3. **P3: animation-pointer writers.** step / linear / cubic / slerp writers, with the timing designs and mutants. `matrix.*` modules
   with `publish: "examples"`. Pairwise set in CI. Rule-based expected failures.
4. **P4: interactivity writers.** interpolate, animStart and variable writers, the trigger axis and the value classes (including
   invalid).
5. **P5: publishing and UI.** `publish` tiers in `build-site`. Matrix picker and URLs in `generate.html`. Coverage grid. Nightly full
   run.
6. **P6: reports.** Engine-report matrix tables; README numbers; the interactivity-notes doc.

Each phase: Sonnet subagents implement, Fable reviews and integrates, push to main, and watch CI and Pages.

## Verification
- `pnpm test`, including new tests:
  - the probe registry completeness test;
  - the writer validity matrix;
  - packing determinism;
  - `publish` tiers in `build-site`: examples hosted, the rest absent, the manifest consistent.
- `gltf-cts check`: byte-identical for the existing modules after P1.
- Validator: 0 errors on the pairwise set.
- `pnpm render --feature matrix.* --coverage pairwise` in all three engines:
  - real cells green or explained by an expected-failure rule;
  - every writer mutant red in at least one engine;
  - red-evidence regenerated.
- Pages artifact under 1 GB (guard step); `generate.html` builds and previews a matrix URL in Chromium (site test).

## Open points (defaults chosen, change if you disagree)
- **Hosted examples per family:** default is one sheet per writer and family, with only `typical` values.
- **CI budget:** pairwise on every push (about +10 min wall time with extra shards); full only nightly.
- **onSelect trigger:** only on a small probe subset, because each scripted-input render is slow.


## P3 as built (2026-12-04)
- `src/writers/`: `Writer` (id, `valid(probe)`, `build(stage, probe)`, `time`, `mutants`), `static` and the KHR_animation_pointer writers. All animation writers share the capture time **t = 1 s**
  (`times` of the manifest entry). Timing designs (math in the header of `src/writers/anim.ts`, sampled with the spec formulas in `tests/matrix.test.ts`):
  - `anim.step`   keys 0: W, 0.5: V, 1.0001: W. STEP holds V at t = 1; STEP read as LINEAR is 0.9998 of the way back to W.
  - `anim.linear` keys 0: W, 0.5: W, 1.0001: V. LINEAR reaches V to within 0.02 %; LINEAR read as STEP holds W. (Exact V at an interior time would need extrapolation beyond V.)
  - `anim.cubic`  keys 0, 0.5, 1.5 all W, tangents (m, -m) with m = 4 (V - W) on [0.5, 1.5]: a Hermite bump of height exactly V - W at t = 1, never outside [W, V]; tangents ignored (LINEAR, STEP, zero tangents) give W.
  - `anim.slerp`  node rotation, keys 0: W, 0.25: W, 1.25: slerp(W, V, 4/3): slerp at u = 0.75 is exactly V. A binary plate cannot tell slerp from nlerp (the lockstep module `animation.rotation` owns that).
- `src/features/matrix/`: 14 `matrix.<family>` modules, axes `writer` and `sheet` (the cells of a sheet are the probes, listed in the manifest `cells`); packing by (lighting, shared scenery),
  at most 30 cells per sheet, own-light probes 2 per sheet (Babylon's four-light limit minus the two harness lights), solo probes alone. The `probe` axis of the plan is the cell list of a sheet;
  P4 adds `trigger` / `value` axes next to `writer`.
- `FeatureModule.publish` / `examples`: matrix modules host the first sheet of every writer; `build-site`, the manifest, the test index, goldens (`render:merge --goldens`) and the site render report skip the rest; CI still renders all of it.
- `expected-failures.json` rule entries: `{ "rule": { "feature": "matrix.*", "params": { "writer": "anim.*" }, "cells": "..." }, "expect": "fail", "reason": ... }`.


## P4 as built (2026-12-04)
- **Axes.** `matrix.*` cells now have `writer`, `trigger` (`none` for static / animation writers; `onStart`, `onTick`, `receive`, `delay`, `select` for the ia writers), `value` (`typical`, `boundary`, `invalid`) and `sheet`. `Writer.valid(probe, axes)` decides
  validity; `matrix.node`, `matrix.material.core` and the new `matrix.invalid` run EVERY trigger / value class, the other families run each ia writer with its first trigger and the typical value (an interactivity sheet costs about ten static renders,
  `harness/run.ts testCost`).
- **Writers** (`src/writers/ia.ts`, graph per sheet in `src/writers/iaSheet.ts`; the probe is authored with W, the RENDER is the oracle, a failed in-graph check writes W back):
  - `ia.set`: pointer/set V with the `writeFlow` idiom of the pointer gates (read W, write, read V back). Triggers: onStart, onTick (3rd tick), receive (custom event `cts.<cell>`, V is the payload), delay (30 ticks counted on onTick, never `flow/setDelay`),
    select (event/onSelect of the cell's own button quad, one scripted click per cell, small probe subset `SELECT_SUBSET`). Tick triggers capture "still the decoy" half way to the trigger (`early` row): a write before the trigger fails the cell.
  - `ia.interpolate`: pointer/interpolate W -> V, linear, 0.5 s, float / floatN / quaternion probes (spec l.4194-4196 rejects bool / int / ref). Judged on the graph's own `onTick` `timeSinceStart`: half way the property is on the line W - V (0.2 of the step),
    `done` at the duration, V after duration + 0.3 s; a failed check writes W back. Triggers onStart, onTick.
  - `ia.animStart`: animation/start of a KHR_animation_pointer STEP clip per cell (0: W, 0.1: V, 0.4: W, 0.5: W; the last key repeats W because the three.js adapter and Babylon.js do not apply the sample at the end time), captured 0.25 s after the trigger (V holds on [0.1, 0.4)); with the `delay` trigger (0.5 s) an engine that autoplays the clip shows W. Triggers onStart, delay.
  - `ia.variable`: V computed as W + (V - W) * 1 from variables (bool: or), variable/set -> variable/get -> pointer/set. Triggers onStart, receive.
- **Value classes.** `boundary` (ia.set, onStart): an edge value that is also green, only where a binary design exists (`BOUNDARY`: baseColorFactor (0,1,0,1), emissiveFactor (0,1,0), alphaCutoff 0). `invalid` (ia.set, ia.interpolate; onStart):
  the write must be answered with `err` (not `out`) and the property must keep its value; only then the cell makes the probe green with a VALID write of V. Cases: a wrong TYPE write (int) on every ordinary probe, and the read-only / out-of-range / negative-index
  targets of `src/probes/invalid.ts` (`matrix.invalid`); for ia.interpolate a NaN duration (KHR_interactivity Specification.adoc l.4241-4242).
  **Deviation from the brief:** a NaN or out-of-range VALUE is NOT an error (l.4135: "the effective property value becomes implementation-defined ... This is not an error"), so no cell requires its rejection. The brief's "author V, an accepted write is red" design is replaced by
  "author W, green only after the rejection was proven": a static green plate would also be green in an engine that does not run the graph at all.
- **Mutants** (module mutants `<writer>-<mutant>`): ia.set `set-ignored`, `set-wrong-property`, `set-writes-decoy`, `invalid-accepted`; ia.interpolate `interp-ignored`, `interp-wrong-property`, `duration-halved`, `never-reaches-end`, `never-done`, `invalid-accepted`;
  ia.animStart `start-refused`, `channel-dropped`, `sibling-slot`; ia.variable `variable-stale`, `set-ignored`; every ia writer `start-never`, `tick-never`, `delay-early`, `receive-never`, `select-never` where its trigger applies. `tests/matrixIa.test.ts` judges every ia sheet
  and every mutant with the reference interpreter (@gltfi/runtime) before any browser renders it.
- **Clearcoat decoy.** The rough BASE layer scattered a weak green lobe into the decoy (dark orange (143, 89, 0), not red: red is r > g + 80). The clearcoat probes now switch the base specular off (KHR_materials_specular specularFactor 0), and the coat-normal-scale
  and roughness probes (their own lobe leaks sRGB ~75 / ~90) raise the red tint (emissive 0.4 / 0.5). The `notRed` mark of `matrix.material.clearcoat` is gone: every mutant of the family is red in all three engines.
- **Harness.** `harness/page/sample.ts` starts `GltfState.animationTimer` for interactivity renders (it is created paused, `elapsedSec()` stayed 0, so an animation the graph starts never advanced: the host application owns the timer). This fixed `ia.animStart` in the Sample Renderer
  and part of the old `Interactivity_Ptr_Animation_01` / `_02` entries (the `_02` entry is gone, `_01` / `AuditAnim_01` are narrowed).
- **Findings (expected-failures rules).** Babylon.js: pointer/set accepts the read-only `doubleSided` (invalid class); pointer/interpolate refuses the morph weight element (no `interpolation` info); the `onStart` visibility finding B shows on the node `visible` probe. Sample Renderer: pointer/interpolate of scalar float properties
  fails the half-way check (reaches the target at the end); extension texture transforms and node `visible` writes hit the pointer-registration findings of the interactivity.ptr entries. three.js: no extension for diffuse transmission / retroreflection, coat normal scale.
- **Own-library bug (no expected-failure entry).** @gltfi/runtime `pointer/interpolate` treats every pointer that ends in `/rotation` as a quaternion (`isQuaternion: /\/rotation$/`), so the float `KHR_texture_transform/rotation` is slerped as a 4-vector: the `ia.interpolate` cells of every texture-transform rotation fail in three.js (the owner's adapter) and in the reference interpreter. **Fixed in @gltfi/runtime 0.3.3** (slerp only when start and target are 4-component), vendored 2026-12-04; the test exclusion is removed.


## P5 as built (2026-12-04)
- **On-demand picker (`generate.html`).** Selecting a `matrix.*` feature replaces the axis selects with the matrix picker: writer, trigger, value and sheet selects and a checkbox per probe of the family (the rows of its grid).
  Which probes, triggers and values are selectable is exactly `Writer.valid(probe, axes)` (the writer's own reason is the checkbox tooltip); changing the writer re-derives the trigger / value options and keeps the current choice where it is still valid.
  "Whole sheet for this family + writer" selects every probe the writer can drive (packed into sheets like the prebuilt ones: the sheet select appears when there are several). The generator is browser-safe
  (`src/features/matrix/generate.ts`: `matrixPicker`, `matrixValid`, `matrixSheets`, `generateMatrix`); it builds an UNREGISTERED module over the chosen probes (`customMatrixModule`), always with every trigger / value class the writer has (the `fullAxes`
  limit of the prebuilt modules does not apply on demand), and renders it with the same pipeline as every other feature. The result is previewed in the viewers and downloadable as GLB / embedded glTF like any other feature.
  Shareable URL: `generate.html?feature=matrix.material.clearcoat&probe=<id>[,<id>...]|all&writer=anim.cubic&trigger=none&value=typical[&sheet=2]` (`probe` absent = all). The page rewrites the query string on every change; opening such a URL restores the selection and generates;
  a trigger / value that the writer cannot do falls back to its first valid one. Tests: `tests/matrixPicker.test.ts` (units: validity, generation, whole-sheet equals the prebuilt sheet) and `tests/siteMatrixPicker.test.ts` (Playwright / Chromium against the built bundle: opens a matrix URL, checks the restored
  controls, the generated GLB and the rewritten URL; also the coverage page below). No hosted asset or image was added: `du -sb dist-site` went from 762,286,459 to 761,404,495 bytes (`du -sm` 803 -> 803), because `api/coverage.json` is now minified (it grew by the pair grid; the minified file is 2.1 MB, the old pretty one 3.0 MB).
- **Pair coverage (`src/coverage/pairs.ts`).** The dimension `pair: <probe template> x <writer>` is a separate field of the coverage report (`report.pairs`), not a coverage item, so the item percentage keeps its meaning. Status per pair:
  n/a = no sheet can hold it (the writer's own reason), covered ("proven") = a writer mutant that changes the pair's cell (`WriterMutant.applies` on the cell, not only the sheet) is `countsAsRed` (rewrite mutant, not `notRed`, not in `neverRed`) and the pair is not in `neverRedPairs`,
  weak = built but no such mutant. Today 816 of 816 buildable pairs are proven (11 pairs of `matrix.node` are n/a), i.e. the module-level evidence of `red-evidence.json` is empty for the matrix: the per-cell guard below is what can refute it.
  Headline: `Matrix pairs proven: N / M` (separate KPI on `coverage.html` and a line in `gltf-cts coverage --format md`). `coverage.html` has a collapsible "Property x writer matrix" with one grid per family (rows: templates, columns: writers, cell: status chip with the proof / reason as tooltip and, when
  `render/matrix-pairs.json` is next to the page, "fails: three.js 2/5" for the engines whose real cell fails).
- **Never overclaim: evidence per cell.** A sheet holds many cells, so the module-level rule alone could prove a pair with a red X that appeared in another cell. `harness/matrixPairs.ts` reads a render report per cell (markers `c<index>...`): a pair is RENDERED when a mutant that backs it
  (`countsAsRed`) has a non-skipped result and shows RED when the cell's own markers show red (the red rule of `harness/redEvidence.ts`). `render:merge` fails (exit 1, with all three CI engines; reported only for partial engines, like the module guard) on every proven pair that rendered without red
  (`PAIR-EVIDENCE OVERCLAIM ...`). `red-evidence.json` gained `neverRedPairs: {feature: ["<probe>|<writer>"]}` (rendered pairs that never showed red); the grid reads it, so after regenerating the pair turns weak. Refresh: `pnpm red-evidence <report dirs> [--matrix-axes all] [--matrix-only]`
  (`--matrix-only` for the nightly report, which holds only matrix tests: keeps the other features' `neverRed`). `neverRedPairs` is `{}` today: it can only be filled from a full CI render (the local check below rendered `matrix.material.ior` in the three engines: 8 pairs rendered, 0 never red).
  `render:merge` also writes `matrix-pairs.json` (engine pass / fail per real cell of every pair, from ALL results, hosted or not; under 250 KB; it lands in `dist-site/render/` with the site report).
- **CI tiers.** The per-push render used `full` for everything (269 matrix tests / 1,359 renders). `pnpm render` has two new flags: `--matrix-coverage full|pairwise` (applies to `matrix.*` only: every other module stays full; with pairwise the hosted examples of a `publish: "examples"` module are
  always kept, because goldens and the site report need them; names stay stable) and `--matrix-axes all` (re-plans every matrix module with every trigger / value class, `widenMatrixAxes()`; names change, so `render:merge` and `red-evidence` take the same flag). `--feature 'matrix.*'` selects a prefix.
  ci.yml: push renders `--matrix-coverage pairwise`: 252 instead of 269 matrix tests (2,376 instead of 2,393 of the whole suite; render cost 28,756 instead of 29,654 units, -3 %), every (writer, sheet) of the full set remains; the shard counts (6 / 8 / 30) are unchanged because the saving is small. The plan's
  "+3-4 shards for pairwise" never materialised: the P3 / P4 modules are already compact (the other families run each ia writer once), so pairwise saves only ~6 % of the matrix tests; the real difference to full is the trigger / value axes below.
  New `nightly-matrix.yml` (schedule 02:23 UTC + workflow_dispatch): `--feature 'matrix.*' --matrix-coverage full --matrix-axes all` = 461 tests / 1,624 cells (16,125 cost units, 54 % of a push), three.js 4, Babylon.js 5, Khronos 20 shards, only `report.json` per shard uploaded, merged by a report job with the
  same guards as ci.yml's (module and pair overclaims fail the job) and uploaded as the `nightly-matrix-report` artifact; nothing is deployed and no image is uploaded. `pnpm red-evidence ... --matrix-axes all --matrix-only` on that artifact refreshes the matrix evidence.
- **Not done / known.** (1) The ~30k-cell cartesian of the plan does not exist: validity (cameras, invalid, interpolation types) and the fact that trigger / value only vary per writer leave 1,624 cells; the nightly run is that full set. (2) `neverRedPairs` was not regenerated (needs a full CI render of
  three engines; the local check above only covered one module). (3) Pair evidence from a per-push report lacks the cells the pairwise set drops: regenerate from the nightly artifact. (4) The site test builds the bundle with vite (about 25 s) and uses the three.js viewer only (`viewers=three`).

