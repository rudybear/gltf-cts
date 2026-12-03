# Upstream reports (drafts, not filed)

Problems found while building and running this suite that belong to someone else's repository. Nothing here is
filed yet: filing is the repository owner's call. Each entry was checked against the upstream text on 2026-12-03.

## 1. KhronosGroup/glTF-Test-Assets-Interactivity: `/scene` is read as `int`, the Object Model says `ref`

**Status:** no existing issue (searched the repository's issues; #11 is about `/scenes/0/nodes.length`).

**Draft title:** CoreReadOnlyPointers_GetTests: `/scene` is read as `int`, but the Object Model defines it as `ref`

**Draft body:**

> `Tests/Interactivity/pointer/CoreReadOnlyPointers_GetTests` reads `/scene` with `pointer/get` and checks it as an
> `int` (`resultVarType: "int"`, `expectedResultValue: [0]`, test-Json l.424-433 at 716b55b).
>
> The glTF 2.0 Object Model (`specification/2.0/ObjectModel.adoc`, core pointers table) defines `/scene` as
> `ref` ("Reference to the scene"), like `/scenes/{}`. KHR_interactivity has a `ref` value type (Specification.adoc
> "ref", default "Null reference", `ref/eq`). A `pointer/get` of `/scene` with an `int` output therefore has a
> type mismatch. Per the pointer/get rules, such a pointer is invalid: `isValid` is false and the value is the
> type's default.
>
> An implementation that follows the Object Model fails this test. Implementations that pass it treat references as
> integers. Suggested fix: read `/scene` as `ref` and compare it with `ref/eq` against `/scenes/0`, or note the
> int-compatibility reading explicitly if that is intended.

**Our handling:** the gltf-interactivity runtimes keep the `int` reading for compatibility with this corpus, and
gltf-cts tests `/scene` as `ref`. See docs/interactivity-notes.md.

## 2. KhronosGroup/glTF: KHR_texture_transform rotation matrix vs. the README example

**Status:** already reported upstream as **KhronosGroup/glTF#1563** ("KHR_texture_transform has the wrong rotation
matrix", open since 2019, fix PR stalled on conflicts). Nothing new to file. A comment with this evidence could help:

- The README's GLSL (column-major `mat3(cos, sin, 0, -sin, cos, 0, 0, 0, 1)`), read literally, maps the README's own
  example (`offset [0, 1]`, `rotation pi/2`, `scale [0.5, 0.5]`) to the upper-right quadrant. The example text says it
  uses the lower-left quadrant.
- The opposite sign gives the lower-left quadrant. three.js, Babylon.js and the Khronos Sample Renderer all follow
  it, and gltf-cts tests it (`KHR_texture_transform`, transform=`specExample`). The literal GLSL reading is the CTS mutant
  `rotation-clockwise`, which shows a red X.

## 3. Engine findings (three.js, Babylon.js, Khronos glTF Sample Renderer)

Every engine finding is recorded with its root cause in [`expected-failures.json`](../expected-failures.json). The
interactivity ones are also in [docs/interactivity-notes.md](interactivity-notes.md), and the README has a summary
table. Each one is reproducible from a single generated asset (the site's suite page links the GLB). They are
candidates for issues in mrdoob/three.js, BabylonJS/Babylon.js and KhronosGroup/glTF-Sample-Renderer. Before
filing, check each against the engine's current release, since the suite pins three.js 0.180.0, Babylon.js 9.38.1 and
Sample Renderer 1.2.0.
