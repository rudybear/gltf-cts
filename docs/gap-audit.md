# gltf-cts gap audit: applying the #301 lenses outside morph targets

Date: 2026-12-03. Read-only audit of gltf-cts main at that date.

**Status (2026-12-03):** all 21 P1 rows are implemented (modules `lit.normalGate`, `accessor.sparseUse`, `animation.sparse`,
`animation.rotation`, `skin.meshNode`, `skin.winding`, `skin.morphOrder`, `mesh.instancing`, `animation.instancingWeights`,
`texture.pngKind`, `texture.embeddedColour`, `material.slotChannels`, `material.slotDefaults`, `ext.textureTransformSlots`,
`ext.textureTransformPair`; #301 in `mesh.morph*`). P2 / P3 rows were implemented on 2026-12-04 (see the README module tables); rows left weak or skipped say why in the module comments and the README.

**Sources.** Core spec line numbers (`l.NNNN`) refer to KhronosGroup/glTF
`specification/2.0/Specification.adoc` as of 2026-12-03.
Extension rows cite the existing behaviour ids, which already carry README lines.

**How the "status" column was established.** From `pnpm -s gltf-cts coverage --format json`, each core module's header comment
and `axes`, and keyword greps over `src/features` (interactivity excluded). I did not read every `build()` function. Statuses
marked *(unverified)* rest on a grep that found nothing, or on an axis list only; confirm before acting.

**Not audited.**
- Morph targets themselves (branch morph301). Interactions with morphing are listed.
- KHR_interactivity (779 items, 93 weak). It needs its own pass with the same lenses.
- The PBR extension READMEs line by line. Their behaviour lists are already fine-grained; the gap there is the oracle (section B10).

Lenses: 1 edge-case inputs, 2 mixed types, 3 order of operations, 4 omitted data and defaults, 5 out-of-range parameters,
6 feature interactions, 7 "not testable" or comparePair-only.

---

## A. Lessons

1. **One behaviour id hides many normative sentences.** `skinning-joint-matrices` is one id; the Skins sections contain at
   least nine separate client rules (node transform ignored, winding from the skeleton determinant, identity IBMs, unorm
   weights, second joint set, zero-weight components, skin attributes without a skin, morph-before-skin, zero-scale exception).
   The same holds for `animation-interpolation-math`, `alpha-source-product`, `srgb-color-textures`, `default-sampler`.
2. **"The suite must validate warning-free" removed real tests.** Three modules say so in their comments:
   - `geom/skinStatic.ts` (header, and l.111): the skinned mesh node is kept at the scene root with an identity transform,
     because the validator warns otherwise. That is exactly Sample-Assets #263 and half of #312.
   - `geom/containerGlb.ts`: a BIN chunk 4 or more bytes larger than the buffer, unknown chunks, and GLB with other buffers are excluded.
   - `geom/bufferLayout.ts`: buffer 1 is always a data URI.
   `acceptedIssue` in `src/validate.ts` already exists for this purpose; a validator *warning* on a spec-valid asset is not a reason to skip a rule.
3. **A renderer crash on valid data is a finding, not our bug.** README "Engine findings" ends with: the Sample Renderer
   crashed on an all-zero morph base, "our own bug", "the assets now use a non-degenerate base". In #301 the spec editor
   calls exactly this an engine bug. Other places where the design steps around an edge:
   - `materialPbr.ts`: the normal texel tilts along +X only, "so no handedness ambiguity". Green-channel direction and tangent `w` are therefore untested with explicit tangents.
   - `anim/trs.ts` l.64: CUBICSPLINE rotation uses the key set *without* the negated quaternion, so the long-path rule (#316) is avoided.
   - `materialEmissive.ts`: "texture only" sets `emissiveFactor` to (1,1,1) explicitly, so the default of zero is never exercised.
   - `meshQuantization.ts` l.29: the snorm divisor is declared "not testable geometrically".
   - `geom/scene.ts`: several scenes without `scene` (genuinely implementation-defined; fine).
4. **A comparePair can agree on being wrong.** `lit.shading` tangentGeneration b compares generated tangents with an explicit
   `TANGENT` of w = -1; a viewer that ignores `w` in both paths can pass. Pairs should only be used when the reference side
   uses a strictly simpler feature than the test side.
5. **"Not testable with colour classes" is usually a missing staging, not a real limit.** The `lighting: "asset"` staging
   (no ambient, no IBL, only KHR_lights_punctual lights) turns any normal-direction rule into a boolean: lit or black.
   See design patterns below. This covers flat normals, back-face flip, tangent handedness, normal scale, occlusion scope and metalness.
6. **Small numeric rules become visible when amplified.** A 1/127 vs 1/128 error is sub-pixel on a position but is half
   a plate when it is a morph weight multiplying a 60-unit delta.
7. **Defaults need the "falsy zero" and "omitted" cases separately.** `texCoord: 0` overriding a base `texCoord: 1`,
   `emissiveFactor` omitted, `alphaCutoff: 0`, `strength: 0`, `scale: 0` are all places where JavaScript truthiness or a
   wrong default constant gives a different result from the tested "non-default explicit value".
8. **Sharing is a test dimension of its own.** One mesh on two nodes, one image under two samplers, one texture in an sRGB
   and a linear slot, one material on primitives with different attributes, one skin on two meshes. Engines cache at
   exactly these joints. The suite has almost no sharing cases outside `animation.sampler`.
9. **A recorded "engine finding" may be our mis-reading.** README lists "Babylon.js: the occlusion texture affects only
   environment light" as a finding. The spec defines occlusion as indirect lighting only (l.2889). Re-examine before
   publishing it (row G61).
10. **Line references drift.** Module comments cite spec lines about 17 lines lower than the current local copy
    (for example flat normals: cited l.1801, now l.1818). Cite section anchors, or regenerate line numbers in CI.

### Design patterns used in section B

- **Light gate (LG).** `lighting: "asset"`, one KHR_lights_punctual directional light, zero ambient. The plate has a green
  base colour, metallic 0, roughness 1, and a dim red emissive "ghost X" (the `materialEmissive` trick). Correct normal faces
  the light: green diffuse dominates. Wrong normal faces away: black with a red X. Limit: a third-party viewer with IBL
  adds light to the wrong side, so the red reading is only guaranteed in the harness staging. The asset then needs KHR_lights_punctual.
- **Highlight gate (HG).** Same staging, light colour green, camera on the mirror direction of a smooth surface with a black
  base colour. A specular lobe that must exist shows green; one that must be absent leaves the ghost X.
- **Amplifier (AMP).** Feed the value under test into something with a large gain (morph delta, KHR_texture_transform
  scale, node scale) so that a small numeric error moves the plate off the X or the UV window onto an X tile.
- **Keeper / discarder.** As in `materialAlpha.ts`: a green plate that must stay, or a red X plate that must vanish.

---

## B. Gap table

Columns: id, statement (spec line), lens, current status, proposed self-verifying design (green vs red, mutants), priority.

### B1. JSON, URIs, containers, accessors

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G01 | Integer properties may be written as `4.0` or `4e0` (l.477). | 1 | Missing. | Occlude plate whose JSON is post-processed so `count`, `componentType`, `byteOffset`, `mesh`, `indices`, `mode` use decimal and exponent forms. Green: plate covers X. Red: loader rejects or drops the primitive. Mutant: plate removed. | P2 |
| G02 | Duplicate JSON keys: clients SHOULD let the later value win (l.475). | 1 | Missing. | Node with `translation` twice, decoy first. Red if the first wins. Mutant: keys swapped. Needs a raw-text writer; the validator may flag it (accept). | P3 |
| G03 | Unknown properties do not invalidate an asset (l.499); `extras` may be any JSON type (l.3722); unknown attribute semantics are out of scope (l.1652). | 4 | `ext.unknown` covers extension objects on 7 hosts. Extras of non-object type and unknown plain properties: missing *(unverified)*. `_MATRIX` is implicit in `accessor.matrix`. | Add axes to `ext.unknown`: `extras` as string, number, array, null-free object on every host; an unknown top-level property; a `_CUSTOM` attribute on a morphed and skinned primitive. Red: plate missing. | P3 |
| G04 | Forward compatibility: a higher minor `version` still loads (l.400); a `minVersion` above what the client supports must not load (l.674-679). | 4, 5 | Marked n/a ("the version check"). The `mustRefuse` oracle already exists. | Two cells: `version: "2.9"` without `minVersion` (occlude, must show the check) and `version: "2.9", minVersion: "2.9"` (mustRefuse). Mutant: `minVersion` removed. Validator warning accepted. | P2 |
| G05 | Data URLs (l.532-540, l.1031): scheme is case-insensitive; `;base64` is optional (percent-encoded payload); buffer media type may be `application/octet-stream` or `application/gltf-buffer`. Issue #306. | 1, 2 | `buffer.layout` and `texture.image` use one lowercase base64 form. | Axis on `buffer.layout`: `DATA:`, `dAtA:`, percent-encoded payload, both media types; same for an image. Red: geometry or texture missing. Mutant: buffer emptied. | P2 |
| G06 | Relative IRI resolution (l.561-615): percent-encoded characters, raw non-ASCII, sub-directories, `./`. Issue #283 (glTF#2245). | 1 | `texture.image` source=uri uses a plain file name. | glTF-folder-only cells: `tex%20ture.png` with a file named `tex ture.png`, a non-ASCII name written raw and percent-encoded, `sub/dir/a.bin`. Each cell's decoy sibling file (the literal un-decoded name) carries a red X texture, so a loader that does not decode shows red. | P2 |
| G07 | In a GLB only buffer 0 without `uri` is the BIN chunk; other buffers and images may be external (l.1040-1063). Issue #76. | 6 | Designed around (validator warning on data-URI buffers in GLB). | `container.glb` axis `external`: buffer 1 as an external `.bin`, image as an external file, and a GLB without BIN chunk whose buffers are all external. Red: plate missing. | P2 |
| G08 | Only bytes `[0, byteLength)` of a resource belong to the buffer (l.1029); BIN chunk may be larger than the buffer (l.3877); other chunk types MAY follow (l.3839). | 1 | `container.glb` covers a tail of 0..3 bytes. Tail of 4 or more, unknown trailing chunk, external `.bin` longer than `byteLength`: excluded because of validator warnings. | Add the three cases with accepted validator issues. Red: file rejected. | P3 |
| G09 | Buffer views may overlap. Issue #311. | 1 | Missing. | Two POSITION accessors over overlapping views (vertices 0-2 and 1-3) forming the plate from two primitives. Red: hole in the plate. | P3 |
| G10 | `byteStride` may exceed the element size (up to 252), and the view only needs `stride*(count-1) + elementSize` bytes (l.1126-1132, l.1338, l.1357). | 1 | `buffer.layout` has interleaved views; a stride with gaps and a tight final element are *unverified*. | Cells: stride 252 with junk in the gaps; a view whose `byteLength` is the minimum (last element not padded to a full stride). Red: loader rejects or reads junk (plate lands off the X). Mutant: `ignores-stride` already exists. | P2 |
| G11 | An accessor with neither `bufferView` nor `sparse` is all zeros (l.1146-1148, l.1573). | 4 | Only as the base of a sparse accessor. | Skinned plate whose `JOINTS_0` accessor has no storage (all joint 0), as #312 suggests; a morph target with a storage-less zero delta next to a real one. Red: attribute dropped, so skinning or morphing is skipped and the plate misses the X. | P2 |
| G12 | Sparse substitution applies to any accessor (l.1531-1542). Issue #61. | 2, 6 | `accessor.sparse` covers POSITION and TEXCOORD_0 float only *(unverified for interleaving)*. | New axis `use`: morph-target delta (the motivating use), indices accessor, animation output, inverseBindMatrices (MAT4), normalized-integer COLOR_0 / TEXCOORD_0, base view with `byteStride`, `sparse.count == accessor.count`, last element replaced. Red in each: the plate is collapsed or misplaced exactly as in the existing module. Mutant: `ignores-sparse`. | P1 |
| G13 | Normalized decoding: `max(c/127, -1)`, so -128 and -127 both give -1.0; divisor is 127 / 32767, not 128 / 32768 (l.1218-1232). | 1, 3 | Designed around: "not testable geometrically" (`meshQuantization.ts` l.29). | AMP in core: a single-key STEP `weights` sampler with snorm8 output -128 (and 127) driving a morph target with a 60-unit delta. Exact -1.0 lands the plate on the X; -1.0079 or 127/128 misses by about 0.47 units. Mutants: divisor 128, no clamp. | P2 |
| G14 | Index values up to 2^32-2 are valid (l.1743-1747). | 5 | `accessor.componentType` uses all three index types with small values. | One cell with more than 65536 vertices where the plate uses the high indices. Red: indices truncated to 16 bits pick decoy vertices. About 1 MB; keep it to one asset. | P3 |

### B2. Scenes and nodes

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G15 | A scene is its root nodes and their descendants (l.786). Nodes outside the displayed scene are not shown. | 4 | `scene.default` puts the decoy in a second scene. A node in *no* scene: *unverified*, probably missing. | Add `orphan` case: a red X plate on a node that no scene references, in front of the check. Red: loader instantiates every node. | P2 |
| G16 | Global transform is the product of local matrices (l.878-982); with a non-uniformly scaled parent and a rotated child it has shear and is not TRS. | 3, 6 | `node.transform` depth 2 is {T,R} then {S}: never scale above rotation. | Add order `{S}` then `{R}`. Plate authored as the inverse image. Red: an engine that stores world TRS loses the shear and the plate misses the X. Mutant: world matrix re-decomposed to TRS. | P2 |
| G17 | Normals transform with the inverse transpose under non-uniform scale; a negative-determinant node flips winding, not the normal twice. | 3, 6 | Missing (no lit node case). | LG: plate tilted so that the correct normal faces the light only after inverse-transpose; with the plain model matrix it faces away. Second cell: scale (-1,1,1). Mutants: normal uses model matrix; normal negated under mirroring. | P2 |
| G18 | The same mesh may be instantiated by several nodes with different transforms, morph weights and skins (l.2176, l.2221). | 6 | Missing (no instancing outside `ext.variants`). | Three cells, each two nodes sharing one mesh: (a) different transforms, both must cover their own X; (b) different `node.weights`, and one animated by a `weights` channel while the other stays static; (c) one node with `skin`, one without. Red: shared morph or skin state makes one instance wrong. Mutant: second instance copies the first's weights. | P1 |
| G19 | Winding follows the sign of the *global* determinant (l.2205-2208). | 3, 6 | `node.transform` negScale none/one/three at depth 1-3. Two mirrors in one chain (determinant positive again) and an *animated* sign change: missing *(unverified)*. | (a) parent scale (-1,1,1) and child scale (1,-1,1): CCW stays front. (b) STEP scale channel switching between (1,1,1) and (-1,1,1) with single-sided plates in the lockstep oracle. Red: a viewer that evaluates the determinant once at load culls the plate. | P2 |
| G20 | Zero scale on all axes: rendering may be skipped (l.993). | 1 | Missing. | Robustness only: a zero-scaled node with children next to the check plate; the asset must still load and siblings must be unaffected. Red X plate under the zero-scaled node must not appear. | P3 |
| G21 | Matrices SHOULD be computed in double precision (l.982). | 5 | Missing. | Parent translation +1e7, child -1e7 + 0.3. Red: float32 composition loses the 0.3. SHOULD-level; report as a quality finding. | P3 |

### B3. Meshes and primitives

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G22 | Strip and fan triangle vertex order (l.1801, l.1809) keeps a consistent winding; odd strip triangles are not flipped. | 3 | `mesh.primitiveMode` tests coverage of the area; winding with a single-sided material is not asserted *(unverified)*. | Single-sided strip and fan plates, each also under a negative-determinant node, and non-indexed. Red: every second strip triangle culled. Mutant: strip expanded to a list with naive order. | P2 |
| G23 | A mesh has several primitives, each with its own material, mode, indices and attribute set (l.1590-1601). | 6 | Only `ext.variants`. | Plate made of four primitives of one mesh: different materials, one non-indexed, one with COLOR_0, one strip. Red: any primitive missing or drawn with a neighbour's material. | P2 |
| G24 | A primitive without POSITION SHOULD be skipped (l.1816). | 4 | Missing. | Mesh with one such primitive plus the check primitive. Red: load fails. | P3 |
| G25 | COLOR_0 is linear and used as is (l.2705). Issues #69, #68. | 3 | `vertex-color-multiplication` is weak; no mutant for "COLOR_0 decoded as sRGB" *(unverified)*. | (a) Pair in `texture.colorSpace`: COLOR_0 value v against `baseColorFactor` v. (b) Self check: COLOR_0 green 0.6 over a dim red emissive: linear reading is green class, an sRGB-decoded reading (0.32) is not. Mutant: vertex colour decoded. | P1 |
| G26 | A VEC3 COLOR_0 has alpha 1.0 (l.1837). | 2, 4 | `material.alphaMode` uses VEC4 only; `accessor.componentType` uses VEC3 on an opaque material. | Keeper: BLEND and MASK material, VEC3 COLOR_0, green plate over the X. Red: alpha read as 0 or garbage. | P2 |
| G27 | Only COLOR_0 multiplies the base colour (l.2705). | 4 | Missing. | COLOR_1 = red-making decoy next to a neutral COLOR_0. Red: COLOR_1 applied. | P3 |
| G28 | Without NORMAL the primitive has flat normals (l.1818-1823). #301 case 4, #307, #311 comment. | 7 | Weak: `lit.shading` comparePair, two shapes. | LG roof: two slopes sharing ridge vertices; light placed so both flat slopes are lit, while a smooth (averaged) normal or an assumed +Z normal leaves sample points dark. Variants: indexed with shared vertices, non-indexed, strip, fan, negative-determinant node, quad whose flat normal direction follows the CCW winding. Mutants: smooth normals, +Z normals, normal from CW order. | P1 |
| G29 | Without NORMAL the provided tangents are ignored (l.1818). #307. | 4 | Missing. | LG with a normal texture: POSITION + TEXCOORD_0 + garbage TANGENT, no NORMAL. Garbage tangents rotate the perturbed normal away from the light. Red: garbage used. Mutant: tangents honoured. | P1 |
| G30 | Tangents are generated by MikkTSpace from positions, normals and *the texture coordinates of the normal texture* (l.1826). #307, #138. | 6, 7 | Weak: `lit.shading` two quads on TEXCOORD_0. | LG: normal texture on `texCoord: 1` with TEXCOORD_0 rotated 90 degrees against TEXCOORD_1, so tangents built from set 0 turn the normal away. Variants: mirrored UVs, strip/fan, indexed with a UV seam. Mutants: set 0 used, tangent = +X. | P1 |
| G31 | Bitangent = cross(N, T) * w (l.1830); normal texture green is +Y (l.2873). | 3 | Designed around: `materialPbr.ts` tilts along +X only. The `lit.shading` pair for w = -1 compares two paths that can share the bug. | LG with explicit TANGENT: texel tilted along +Y only, cells for w = +1 and w = -1; light placed so the correct bitangent tilts toward it. Mutants: `w` ignored, green inverted, bitangent = cross(T, N). | P1 |
| G32 | Points and lines without NORMAL SHOULD be unlit: base colour times COLOR_0 plus emissive (l.2981-2986). | 4, 7 | Golden only. | Asset staging with a light behind the geometry: a dense LINES / POINTS glyph in green must stay visible. Only a pixel-count check is possible; keep golden. | P3 |

### B4. Skins

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G33 | A skinned primitive ignores the transform of the node that instantiates it (l.2261, l.2281-2287). Issue #263. | 4, 6 | Designed around (validator warning). The behaviour title also still says "inverse(mesh node world) * ...". | `skin.static` axis `meshNode`: root identity, local TRS, child of a transformed parent, child of a joint. Plate authored for the joints only. Red: the node transform is applied on top and the plate leaves the X. Mutant: `mesh-node-transform-applied`. Accept NODE_SKINNED_MESH_NON_ROOT and NODE_SKINNED_MESH_LOCAL_TRANSFORMS. Also the l.993 exception: mesh node with scale 0 must still render. | P1 |
| G34 | Skinned winding follows the determinant of the `skeleton` node, or of the joints' lowest common ancestor (l.2254-2257). A mesh with skin attributes on a node without `skin` is rigid and uses the node rule (l.2205). Issue #312, glTF#2695. | 3, 6 | Missing. | The six cases of #312 as single-sided plates (keeper where front-facing, with an X behind). Add `skeleton` set vs unset with a mirrored ancestor. Red: plate culled. Mutants: winding from the mesh node; winding never flipped. | P1 |
| G35 | WEIGHTS_n may be unorm8 or unorm16 (l.1675-1677, l.2065). | 2 | Float only *(unverified)*. | Axis `weightsType` on `skin.static`; choose weights exact in both encodings (51/255). Red: raw integers scale the plate away. Mutant: `normalized` ignored. | P2 |
| G36 | JOINTS_1 / WEIGHTS_1 give up to eight influences; a client MAY support only one set (l.2028-2062, l.2095). | 5 | Missing. | Plate whose corners need joints from set 1. Report a failure as "capability not supported" rather than a defect. | P2 |
| G37 | Components with zero weight do not contribute, whatever their joint index (l.2040, l.2062); the IBM accessor may have more elements than joints (l.2131). | 1, 4 | Missing. | Zero-weight components pointing at a decoy joint with a large transform; an IBM accessor with two extra junk matrices. Red: plate displaced. | P3 |
| G38 | `joints` is an arbitrary list: any order, with non-joint nodes between joints (l.2107, l.2154-2162). | 1 | Two joints in natural order. | Joints listed child-first, with a transformed non-joint node between them, animated at the top. Lockstep oracle. Red: stale or missing intermediate transform. | P2 |
| G39 | One skin may serve several mesh nodes; one mesh may be used with different skins (l.2176). | 6 | Missing. | Two plates: same skin on two meshes; same mesh with two skins whose joints differ. Red: second instance reuses the first's joint matrices. | P2 |
| G40 | Morph displacements are applied before skinning and node transforms (l.2005). | 3, 6 | Missing in core *(unverified; `ext.meshQuantization` mentions both)*. | Skinned plate with a joint rotated 90 degrees and a POSITION delta along bind-space +X. Correct: displacement appears along world +Y and covers the X. Red: delta added after skinning. Mutant: order swapped. | P1 |
| G41 | KHR_node_visibility on a joint hides what is attached to it, not the skin it drives (node_visibility `hidden-node-not-rendered`). | 6 | Missing. | Hidden joint node driving a visible skinned plate; hidden mesh node with visible joints. | P3 |

### B5. Textures, images, samplers

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G42 | PNG: greyscale gives R = G = B (l.2468); `tRNS` supplies alpha (l.2464); all bit depths are supported (l.2470). Issue #67. | 2 | One PNG flavour *(unverified)*. | `texture.image` axis `pngKind`: grey 8, grey+alpha, palette, palette+tRNS, RGB+tRNS, 16-bit, 1-bit, interlaced. Atlas design as today, with factor (0.1, 1, 0.1) so a grey texture read as red-only goes dark and shows the ghost X. tRNS cells use MASK keeper / discarder. | P1 |
| G43 | PNG without alpha or tRNS is opaque (l.2466); JPEG is always opaque (l.2516); one-component JPEG gives R = G = B (l.2514); SOF0-SOF2 allowed (l.2520). | 4 | Missing. | BLEND keeper with an RGB PNG and with a JPEG; greyscale JPEG and progressive JPEG in the atlas design. | P2 |
| G44 | Embedded colour-space data MUST be ignored (l.2447, l.2478-2480, l.2534); Exif SHOULD be ignored (l.2535). Issue #179. | 4 | Missing. | PNG whose `iCCP` profile swaps red and green (or `gAMA` 1.0), and a JPEG with an ICC profile: ignoring it shows the green check, honouring it turns it red. JPEG with Exif orientation 180 degrees on the 4-tile atlas: honouring lands on an X tile. Mutant: the image re-encoded with the conversion applied. | P1 |
| G45 | Without `mimeType` the media type SHOULD be derived from the first bytes (l.2438). | 4 | Missing. | Image by `uri` with no extension, and with a misleading `.jpg` extension on PNG data. Red: texture missing. | P2 |
| G46 | A texture is an image plus a sampler (l.2332-2372): one image under two samplers, one texture in two slots. | 6 | Missing. | Two textures sharing a source with REPEAT and CLAMP_TO_EDGE, each on the `sampler.wrap` window design. Red: second texture inherits the first sampler. | P2 |
| G47 | Mirrored repeat for negative coordinates: -0.4 samples 0.4 (l.2609). Non-power-of-two textures with repeat or mipmaps (l.2638-2647). | 1, 5 | `sampler.wrap` windows are positive, textures are power of two. | Add negative windows; a 96x160 atlas. | P3 |
| G48 | Mipmap minification (l.2551, l.2571-2579). | 7 | Weak (comparePair + golden). | Heavily minified one-texel checker of yellow (255,255,0) and cyan (0,255,255): a mipmapped filter gives a greenish average at every sample point; an aliasing viewer shows yellow at about half the points. Require 90% green. | P2 |
| G49 | The same texture should not be used with two transfer functions, but may be (l.2667). | 6 | Missing. | One texture as `baseColorTexture` and `occlusionTexture` / `emissiveTexture` and `metallicRoughnessTexture`; pair against two separate textures. Red: one decode for both. | P2 |
| G50 | `texCoord` selects the set for *each* texture slot (l.2665). | 6 | `material.baseColor` only; emissive, normal, occlusion, metallic-roughness slots on TEXCOORD_1: missing *(unverified)*. | Emissive: uvSelect, self-verifying. Normal: LG with the right texel only on set 1. Occlusion and metallic-roughness: G61 / G56 designs with decoy texels on set 0. Mutant: `ignores-texCoord` per slot. | P1 |
| G51 | The base colour alpha channel is linear (l.2715). | 3 | Missing. | MASK keeper: texel alpha 128 with cutoff 0.35. A viewer that sRGB-decodes alpha gets 0.21 and discards the green plate. | P2 |
| G52 | Ignored channels: emissive alpha (l.2791), metallic-roughness R and A (l.2740), normal alpha (l.2871), occlusion G, B, A (l.2889). | 4 | R, G, B decoys exist; alpha is always 255. | Set alpha to 0 in each of these textures. Emissive is self-verifying (emission must still be green); the others via G56 / G31 / G61. Red: a decoder that premultiplies alpha zeroes the RGB data. Mutant: RGB multiplied by alpha. | P1 |
| G53 | Images of unknown formats MAY be present when unused (l.2395). | 1 | Missing. | Unused image entry with an unknown media type. Red: load fails. | P3 |

### B6. Materials

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G54 | `emissiveFactor` defaults to zero, so an emissive texture alone has no effect (l.2808); a missing texture counts as 1.0 (l.2682, l.2789). | 4 | Designed around: `material.emissive` "texture only" sets the factor to (1,1,1). | Discarder: emissive texture showing a bright red X, no `emissiveFactor`, over a lit green check base. Red: a viewer defaulting the factor to 1. Mutant: factor set to (1,1,1). | P1 |
| G55 | Metalness comes from B, roughness from G; factor times texture; defaults 1 (l.2682, l.2740). | 7 | Weak pairs. | LG: a metal has no diffuse term. Texture B = 0, R = G = 255, matte green base colour: correct is diffuse green; reading R or G as metalness gives black plus ghost X. Second cell: `pbrMetallicRoughness: {}` (default metallic 1) must be *dark* (discarder with a red base colour). | P2 |
| G56 | MASK: alpha greater than *or equal to* the cutoff is opaque (l.2940). | 3 | Values straddle the cutoff; equality is not tested. | Keeper with `baseColorFactor` alpha 0.5 and cutoff 0.5 (both exact). Red: strict `>`. Mutant: alpha 0.499. | P2 |
| G57 | Cutoff above 1.0 makes the material fully transparent (l.2945); cutoff 0 keeps everything. | 5 | Missing. | Discarder with cutoff 1.5 and alpha 1; keeper with cutoff 0 and alpha 0. Red: cutoff clamped, or `alphaCutoff: 0` treated as "unset" (0.5). | P2 |
| G58 | `alphaCutoff` is ignored outside MASK (l.2940). | 4 | Missing. | OPAQUE keeper with alpha 0.2 and cutoff 0.9; BLEND keeper with alpha 1 texture regions and cutoff 0.9 next to an alpha 0 discarder. | P2 |
| G59 | BLEND uses the "over" operator (l.2932); alpha is the product of factor, texture and COLOR_0 alpha. | 3 | Sources are tested one at a time; only alpha 0 and 1 in BLEND. | All three sources at once, product 0 (discarder) and product 1 (keeper); a 50% green over blue backdrop judged by colour class. | P3 |
| G60 | Effective occlusion = 1 + strength * (R - 1) (l.2897-2901); occlusion acts on *indirect* light (l.2887-2889). | 3, 7 | Weak pair; "a viewer that ignores occlusion cannot be seen". README records Babylon's "only environment light" as a finding, which contradicts l.2889. | LG: occlusion R = 0, strength 1, a directional light: the plate must still be lit green. Red: occlusion applied to direct light. Second cell `strength: 0` under ambient-only staging: no darkening. Re-examine the Babylon finding. | P1 |
| G61 | Normal scale multiplies X and Y, then the vector is normalized (l.2873-2880); no normal texture means the surface normal as is (l.2864). | 3, 5 | Weak pair, scale 1 and 2. | LG cells: `scale: 0` (must equal the geometric normal), a negative scale (tilt reversed), scale 4 on a slightly tilted texel. Mutants: scale ignored, scale applied to Z. | P2 |
| G62 | Double-sided back faces are shaded with negated normals (l.2965). | 7 | Weak (`backface-normal-flip`, note: "golden screenshots only"). | LG: light on the camera side, double-sided plate wound clockwise with normals pointing away. Flipped normal is lit green; unflipped is black plus ghost X. Second cell with a normal texture on the back face. Mutant: no flip. | P1 |
| G63 | One material on primitives with different attribute sets. | 6 | Missing. | Same material on four plates: with and without COLOR_0, NORMAL, TANGENT, TEXCOORD_1, skinned, morphed. Red: a cached shader variant from the first primitive is reused. | P2 |
| G64 | Default material (l.2970). | 7 | Weak pair. | Keep the pair; add the G55 "must be dark" discarder for a primitive without material. | P3 |

### B7. Cameras

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G65 | The view matrix follows the node's global transform (l.3005-3018), including when that node is animated. | 6 | Camera modules are static. Negative or zero scale above a camera is undefined (l.3020; #283) and stays untested. | Animated camera node with the lockstep pair expressed in view space. | P3 |

### B8. Animations

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G66 | Slerp steps (l.3430-3445): negate when d < 0; d = 0 leaves the second key intact; clamp d to [0,1]; near 1 switch to lerp and renormalize. Issue #317. | 1, 3 | Negative dot and wide spans are covered. d = 0 exactly, d slightly above 1, and two identical consecutive keys: missing *(unverified)*. | Lockstep cells: keys exactly 180 degrees apart (direction decided by "not negated"); two identical keys followed by a real move (acos of 1 + eps gives NaN and the plate vanishes, which shows the X); keys 0.01 degrees apart with non-unit stored length within tolerance. Mutants: no clamp, negate at d = 0, no renormalize. | P1 |
| G67 | CUBICSPLINE rotation interpolates components and renormalizes (l.3499); there is no shortest-path negation, so a negative dot follows the long path. Issue #316, glTF#2707. | 3 | Designed around: `anim/trs.ts` l.64 uses the non-negated key set for cubic. | Cubic rotation with the third key stored as -q; the dense LINEAR reference is sampled from the component-wise Hermite. Red: an engine that flips the key takes the short path. Mutant: key negated. Check first that the CPU evaluator does not flip for cubic. | P1 |
| G68 | Cubic data: in-tangent, value, out-tangent per key; the first in-tangent and last out-tangent are unused (l.3239, l.3469). | 1, 4 | Layout and t_d scaling covered. Discontinuous in/out tangents at one key and non-zero unused end tangents: *unverified*. | Keys with a_k different from b_k, and large garbage in the two unused tangents. Red: tangents swapped or the unused ones read. | P2 |
| G69 | Properties not referenced by a channel keep their values (l.3354). | 4 | Missing *(unverified)*. | Node with static rotation and scale, only translation animated; lockstep reference includes the static parts. Red: an engine that resets unanimated TRS to identity. | P2 |
| G70 | A channel without `target.node` is ignored (l.3305); its sampler is not "used" (l.3338). | 4 | Missing in core (only via KHR_animation_pointer). | Extra node-less channel with a long sampler next to the lockstep pair. Red: load error. Timeline length is not judged (loops are unspecified, l.3121). | P3 |
| G71 | A node with `matrix` and a morphed mesh can still animate `weights` (l.3300). Issue #283, glTF#2547. | 6 | Missing. | `animation.weights` axis `nodeRepr: matrix`. Red: channel rejected because the node has a matrix. | P2 |

### B9. Extension interactions and defaults

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G72 | KHR_texture_transform applies to any textureInfo, including normal, occlusion, metallic-roughness and extension textures (`applies-per-textureinfo`, `applies-to-extension-textures`). Issues #138, #156. | 6 | Slots baseColor and emissive only; `applies-to-extension-textures` is the one uncovered testable item. | Normal slot: LG with the tilted texel reachable only through the transform. Occlusion and metallic-roughness: G60 / G55 designs with decoy texels at the untransformed UV. Two slots of one material with *different* transforms (catches a single shared UV matrix). Extension slot: transmission texture (already self-verifying). | P1 |
| G73 | The extension's `texCoord` overrides the textureInfo's (`texcoord-override`). | 4 | Only "textureInfo 0, extension 1". | Override *to 0* while the textureInfo says 1 (falsy zero). Also single-property cells: offset only, scale only, rotation only, each with the others omitted. Mutant: `texCoord: 0` treated as absent. | P1 |
| G74 | Transformed coordinates under CLAMP_TO_EDGE (`wrap-mode-interaction`). | 6 | REPEAT and MIRRORED_REPEAT. | One clamp cell where the result stays inside [0,1]. | P3 |
| G75 | Lights take orientation from the node's world transform; scale only matters through it (`light-inherits-node-transform`, `properties-ignore-node-scale`). | 6 | Uniform and simple scale cases. | Spot / directional light under a mirrored parent, and under a non-uniformly scaled, rotated parent (sheared world matrix): the lit probe set must match the direction of the transformed -Z axis. Light with intensity 0 must add nothing. | P2 |
| G76 | KHR_animation_pointer may target any mutable Object Model property. | 6 | Node TRS, texture transform, material factors, visibility. `/nodes/N/weights`, `/meshes/M/weights`, cameras, lights: *unverified*, probably missing. `output-accessor-type-matches` is weak. | Lockstep cells for the missing targets; weights pointer against the plain `weights` channel; negative node scale through a pointer (winding at run time, see G19). | P2 |
| G77 | Draco / meshopt geometry with morph targets or skinning: the other accessors refer to the *decoded* vertex order. | 6 | Missing. | Compressed plate with a POSITION morph target and with a skin; the encoder is forced to reorder vertices. Red: deltas or joints applied to the wrong vertices. | P2 |
| G78 | KHR_texture_basisu in linear slots. | 6 | Colour and alpha slots. | KTX2 normal and metallic-roughness textures through G31 / G55. Red: transcoded to an sRGB format. | P2 |
| G79 | KHR_mesh_quantization: normals are renormalized (`normals-renormalized`, n/a); snorm divisor (ties to G13). | 7 | n/a and "not testable". | LG with a short quantized normal (length 0.5): unnormalized shading halves the brightness (colour margin only, so weak); AMP for the divisor with KHR_texture_transform scale on snorm TEXCOORD. | P3 |
| G80 | Unknown extension objects on every host type. | 4 | Seven hosts. | Add accessor, bufferView, buffer, image, sampler, animation, channel target, camera, skin. | P3 |

### B10. PBR material extensions (lens 7: everything is comparePair)

Nine ratified material extensions report 0% covered because every claim is a pair. The behaviour lists are detailed enough;
what is missing is an oracle that can show red.

| id | Statement (behaviour ids) | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| G81 | Clearcoat: `intensity-factor-times-texture-r`, `roughness-factor-times-texture-g`, `no-coat-normal-means-geometric`, `zero-factor-disables`. | 7 | Done: `ext.lightGates` (cc-* gates). | HG: black base, green light on the mirror direction. Coat texture R = 255 with G, B decoys: highlight present. Base normal texture tilting away while the coat keeps the geometric normal: highlight must remain. Factor 0: discarder. | P2 |
| G82 | Specular and IOR: `zero-specular-pure-diffuse`, `ior-drives-dielectric-fresnel`, `factor-times-texture-a`, `color-factor-times-texture-rgb`, `default-1-5`. | 7 | Done: `ext.lightGates` (sp-*, ior-* gates). | HG: `specularFactor` 0 or `ior` 1 removes the dielectric highlight (discarder with a red light); texture A channel with RGB decoys; white light with `specularColorFactor` (0,1,0) gives a green highlight. | P2 |
| G83 | Volume: `attenuation-beer-lambert`, `thickness-factor-times-texture-g`, `needs-transmission-to-take-effect`. | 7 | Done: `ext.furnaceGates` (vol-* gates); refraction stays weak. | Subtractive: a white-yellow backdrop seen through a slab with `attenuationColor` (0,1,0) must turn green; thickness from texture G with R, B decoys; without transmission the slab must stay opaque (discarder). | P2 |
| G84 | Sheen, anisotropy, iridescence, dispersion, diffuse transmission remainder, transmission roughness and tint. | 7 | Done where a gate exists: sheen, anisotropy, iridescence (`ext.lightGates`), transmission tint / blur and diffuse transmission (`ext.furnaceGates`); dispersion and a few combos stay weak, see README. | No boolean design found; keep pairs, but add the "reference side is simpler than test side" rule (lesson 4) and alpha = 0 texels (G52). | P3 |

### B11. KHR_interactivity

Audited 2026-12-03 against `Specification.adoc` of KHR_interactivity (5744 lines, `l.N`) with the seven lenses, after reading what the 779 coverage
items, `ext-behaviours-interactivity.ts`, `docs/interactivity-notes.md` and the cells of `interactivity.flow`, `.semantics`, `.ptr.*` already do. The node
and overload tables are covered one by one (math, type, flow, variable, pointer, animation, event nodes); the gaps are in the cross-cutting rules the
node tables only imply. Implemented rows are in `interactivity.audit` (`src/features/interactivity/auditCases.ts`, group `Interactivity_Audit`) and
`interactivity.audit.anim` (`auditAnim.ts`, group `Interactivity_AuditAnim`); every cell is judged inside its graph (the check plate is revealed only when
all rows hold) and has graph-rewrite mutants (`AUDIT_MUTS`, `ANIM_MUTS`) that the headless judge proves red.

| id | Statement | Lens | Status | Proposed design | Pri |
| --- | --- | --- | --- | --- | --- |
| I01 | `flow/switch` with a `cases` array that has a non-integer or non-int32 element uses the default configuration (only `default`); duplicates are one socket; no configuration at all is the default (l.3328-3356). | 4, 5 | Only a valid `cases` array was tested. | **Done** (`flow/switch invalid cases`): selection 1 with `[0.5, 1]`, `[1, 2147483648]`, `[3, 1.5]`, no configuration (all must take `default`) and `[1, 1]` (takes `1` once); log 22122. Mutant `switch-invalid-cases-honoured`. | P1 |
| I02 | `flow/for` `initialIndex` that is absent, `3.7` or `2147483648` is the default 0; visible through `index` before the first activation (l.3411-3416). | 4, 5 | Only a valid `initialIndex` (and negative ranges) tested. | **Done** (`flow/for invalid initialIndex`): index of never-activated nodes is 0, 0, 0 and 5 for the valid control. Mutant `for-invalid-initial-honoured`. | P1 |
| I03 | `flow/waitAll` `inputFlows` of 65, -1, 1.5 or absent is the default 0 (no input flows, `remainingInputs` 0); 64 and 3 are valid (l.3538-3552). | 4, 5 | Only `3` tested. | **Done** (`flow/waitAll invalid inputFlows`): `remainingInputs` before activation. Mutant `waitall-invalid-inputflows-honoured`. | P1 |
| I04 | `flow/multiGate`: when EITHER `isRandom` or `isLoop` is not a literal boolean the default configuration is used for BOTH (l.3477-3480). | 2, 4 | Not tested (only valid booleans). | **Done** (`flow/multiGate invalid booleans`): `{isRandom: true, isLoop: "yes"}`, `{isRandom: "yes", isLoop: true}`, no configuration: 7 activations of 5 outputs must log 12345 (a loop gives 1234512, a random order is no 12345 in 119 of 120 cases). Mutant `multigate-invalid-bool-ignored`. | P1 |
| I05 | Omitted `configuration` object = default configuration for every configurable op (l.305-321). | 4 | Never exercised (every cell writes its configuration). | **Done** inside I01-I04 (the omitted variant of each); `config-omitted-defaults`. | P2 |
| I06 | `variable/set` evaluates ALL inputs, then assigns each unique variable: a swap `a = b, b = a` in one node works; mixed int and float3 in one node; an index listed twice is one socket (l.3754-3760). | 3, 2 | Not tested. | **Done** (`variable/set simultaneous assignment`). Mutant `variable-set-sequential`. **Finding: the reference interpreter assigns one variable at a time** (sixth entry of `KNOWN_INTERPRETER_DEVIATIONS`); three.js is red for the same reason. | P1 |
| I07 | `flow/for` evaluates `startIndex` once per activation and `endIndex` again before every iteration (`goto step 3`, l.3417-3436). | 3 | Constant bounds only. | **Done** (`flow/for re-evaluates endIndex`): the body lowers the end variable to 3 at index 1 and raises the start variable at index 0; count 3, index 3. Mutant `for-end-latched`. | P1 |
| I08 | `flow/doN` evaluates `n` on every activation; `n <= 0` never activates `out` (l.3451-3460). | 3, 5 | Constant n = 3 only. | **Done** (`flow/doN n read per activation`). Mutant `donce-n-latched`. | P2 |
| I09 | `flow/throttle` `lastRemainingTime`: NaN, 0 after a passed activation, positive remaining time when throttled, NaN after reset, unchanged by an `err` (l.3586-3607). | 1, 3 | Only the flows tested, not the output. | **Done** (`flow/throttle lastRemainingTime`). Mutants `throttle-reset-ignored`, `throttle-last-remaining-zero`. | P2 |
| I10 | `flow/setDelay`: `done` is scheduled for later even with duration 0 (out first), delays complete in time order, not scheduling order (l.3640-3652). | 3 | One delay at a time. | **Done** (`flow/setDelay done is deferred`): log 1234. Mutant `delay-done-synchronous`. | P2 |
| I11 | `flow/setDelay` with a duration beyond the engine's range (1e300) must not overflow into an immediate `done`; `err` (or a never-firing delay) (l.3628-3634). | 5 | Only NaN, infinite and negative tested. | **Done** (`flow/setDelay huge duration`): exactly one of out / err, done never. Mutant `delay-overflow-immediate`. | P2 |
| I12 | Several custom events sent in a row are separate occurrences with their own payload, in send order (l.348-356, l.4633-4640). | 3 | One send per cell. | **Done** (`custom events queue`): payloads 1, 2, 3 -> log 123. Mutant `event-payload-overwritten`. | P1 |
| I13 | All `event/receive` nodes of one index activate in JSON order with the same values in one occurrence (l.4591-4592). | 3 | `onTick` and `onStart` order tested, receivers not. | **Done** (`custom event receivers`): 4455. Mutant `event-second-receiver-skipped`. | P2 |
| I14 | `event/send` activates `out` before the receiver runs (asynchronous loops, l.348-356). | 3 | Not tested. | **Not implemented**: l.354 leaves custom event semantics to the application, and the reference interpreter (and so three.js) delivers synchronously inside the send (`index.js` `case "event/send"`); the ordering is not normative, so a cell would be a false red. | P3 |
| I15 | `variable/interpolate` of float2, float3, float4 (no slerp), float2x2, float3x3, float4x4 variables: every component linear, exact end value, `done` (l.3794-3800, l.3846-3857). | 2 | Only float and float4 with slerp. | **Done** (`variable/interpolate <sig>`, six cells). Mutant `interpolate-vector-jump`. **Finding: Babylon.js** (see below). | P2 |
| I16 | `variable/interpolate` with duration 0 is valid: nothing at activation, the target and `done` on the next tick (l.3841-3857). | 1, 5 | Not tested (only invalid durations). | **Done** (`variable/interpolate duration 0`). Mutant `interpolate-zero-duration-immediate`. | P2 |
| I17 | Control points with y outside [0, 1] are valid and overshoot (l.3858-3862); only x outside [0, 1] is an error. | 5 | The pointer cells use y in [0, 1]. | **Done** (`variable/interpolate overshoot`, y = 3: value above 1.2 at half time, exact end). Mutants `interpolate-overshoot-clamped`, `interpolate-overshoot-rejected`. | P2 |
| I18 | A `pointer/set` cancels a `pointer/interpolate` of the same EFFECTIVE pointer even when the two nodes use different template forms (l.4153-4155, l.4247-4248). | 6 | Same literal pointer on both. | **Done** (`pointer/set cancels via other template`: literal `/nodes/K/translation` vs `/nodes/[n]/translation`). The reference-typed form `{r}` was not used: Babylon.js and the Sample Renderer do not resolve node references (known, `Interactivity_Ptr_Nodes_01`). Mutant `set-cancels-only-same-template`. | P2 |
| I19 | `animation/start` timestamps outside [0, T]: start beyond T, negative start, `endTime` -Infinity (reverse loop) map through the modulo-T timeline (l.4302-4318, l.4322-4328). | 1, 5 | Only [0, T] and +Infinity. | **Done** (`interactivity.audit.anim`: three cells with the state pointers `playhead` / `virtualPlayhead`). Mutants `anim-start-time-clamped`, `anim-negative-start-clamped`, `anim-neg-infinity-ends`. | P2 |
| I20 | `animation/stopAt` of an animation that is not playing is a plain `out`; a stop time at or beyond the end time never stops (the start `done` fires, the stopAt `done` never) (l.4368-4375, l.4451-4456). | 1, 5 | Only the stop inside the span. | **Done** (`animation/stopAt edge cases`). Mutant `anim-stopat-beyond-end-stops`. | P2 |
| I21 | Dynamic limits (`dynamic-limits-err-flow`, was n/a): read `/extensions/KHR_interactivity/limits/maxActiveDelays` L and schedule L + 1 delays: L times `out`, one `err` (l.402-411, l.4764-4788). | 7 | n/a ("limits are implementation-defined"). | **Done conditionally** (`flow/setDelay dynamic limit`): exercised only when L <= 16, otherwise vacuously green (an engine with an undisclosed limit cannot fail it); status changed from n/a to testable. Mutant `delay-limit-ignored` (reports 3, accepts 4). | P3 |
| I22 | `custom-event-values-reset` (a sender that sets only some payload values). | 7 | n/a. | Stays n/a: the graph's own `event/send` always supplies every value and there is no host-side event API. | P3 |
| I23 | `empty-arrays-omitted`: an empty `types` / `variables` / `events` array is invalid JSON for the extension (l.4893). | 4 | n/a (author rule). | Not implemented: a deliberately invalid asset would need `mustRefuse` and engines accept empty arrays; add to `interactivity.graph` if wanted. | P3 |
| I24 | `pointer/set` of a property an active animation drives: the written value is well defined only until the next animation update (l.4385-4392, l.3880-3892). | 6 | `pointer-animated-state-first` is weak (only "not green"). | Open: read right after a set (the written value), then one tick later (the animated value); needs a second animation target besides the check plate. | P3 |
| I25 | `KHR_node_visibility`: a child's own `visible` pointer stays true while its parent is hidden; pointer interpolation of `visible` (bool) answers `err`. | 6 | Set / get of `visible` tested, not the inheritance. | Open: render-observable (hidden parent, child plate) and a read-back row; belongs next to `ptr.nodes`. | P3 |
| I26 | `animation/start` done flow restarting the same animation (re-entrancy: the entry is removed before `done` runs). | 3 | Not tested. | Open: loop the animation twice from its own `done`; needs a counter row and a longer timeline. | P3 |
| I27 | An animation with T = 0 maps every requested timestamp to 0 (l.4312). | 1 | Not tested. | Open: needs a plate-less animation target (single key). | P3 |

Rows I14, I22 and I23 stay open for the reasons given; I24-I27 are P3 rows that need new staging and were not cheap.

**Engine findings of the new cells** (each is an entry of `expected-failures.json`; the graphs were checked against the spec and the reference interpreter first):
see `docs/interactivity-notes.md` section "Audit rows (B11)".

---

## C. External issues

Sample-Assets issues that request test assets (or expose a rule worth a test), with gltf-cts status.

| Issue | Asks for | gltf-cts status | Gap |
| --- | --- | --- | --- |
| #301 More advanced morph target tests | About 35 morph cases: all-zero base, weights not 0/1, node vs mesh weights, partial targets, colour clamping after the sum, VEC3/VEC4 colour mixes, normal cases, multiple TEXCOORDs. | In progress on branch morph301. | - |
| #308 Morphed tangent space | 32+ cases: original with/without NORMAL and TANGENT, times every delta subset; regenerated flat normals and tangents per target; garbage tangent deltas ignored. | Not covered. `mesh.morphLit` has one NORMAL and one TANGENT pair. Depends on #301 and #307. | after G28-G31 |
| #307 Implicit tangent space | Provided vs generated tangents, missing normals with garbage tangents, normal texture on TEXCOORD_1, triangle modes, indexed or not (36 cases). | Partly: `lit.shading` flat normals (2) and tangent generation (2), all weak pairs on TEXCOORD_0. | G28, G29, G30, G31 |
| #312 Winding order of skinned primitives | Six node / joint / negative-scale combinations, single-sided. | Not covered. | G34 |
| #263 Skinned mesh not at root | Skinned mesh node and its parent carry transforms that must be ignored. | Not covered; deliberately avoided (validator warning). | G33 |
| #132 Skins without inverseBindMatrices | A skin with identity IBMs. | Covered: `skin.static` ibm=absent. | - |
| #317 Slerp coverage | Dot product out of range, negative, zero, near one with renormalized lerp. | Partly: negative dot and wide spans. | G66 |
| #316 Cubic spline coverage | Rotation with negative dot (long path), cubic weights layout, discontinuous tangents, non-unit key spacing, checked against a dense linear copy. | Partly: cubic weights layout, non-unit spacing and the dense-linear oracle exist (lockstep). Long path avoided; discontinuous tangents unverified. | G67, G68 |
| #283 Tests for 2.0.x clarifications | (a) weights animation on a node with `matrix`; (b) morphed and non-morphed primitives in one mesh; (c) cameras under zero / negative / non-uniform scale; (d) URI percent-encoding; (e) empty morph targets. | (a) missing; (b) missing (validator error today); (c) positive non-uniform scale covered by `camera.pose` scaledParent, the rest is undefined; (d) missing; (e) morph301 scope. | G71, G23, G06 |
| #311 Overlapping buffer views | Two accessors over overlapping views; side note on consistent flat normals. | Not covered. | G09, G28 |
| #306 Tricky data URLs | Case-insensitive scheme, percent-encoded payload without `;base64`. | Not covered. | G05 |
| #284 Sampler wrap modes and filters | All wrap modes, NEAREST and LINEAR. | Covered: `sampler.wrap` (9 combinations, self-verifying), `sampler.magFilter` (self-verifying). Min filters weak. | G48 |
| #138 Texture index selection when transforming | `texCoord` override on several material inputs; tangent basis with the alternate set. | Partly: override on baseColor and emissive, 0 to 1 only. | G72, G73, G30 |
| #61 Sparse accessors and morphing | Morph deltas stored sparsely. | Not covered. | G12 |
| #67 Greyscale PNG in colour slots | Greyscale (+alpha) PNG expanded to RGB. | Not covered. | G42 |
| #68 Pixel transfer functions | sRGB vs linear per slot. | Partly: `texture.colorSpace` for baseColor and emissive (self + pair); linear slots only through reverse mutants in pairs. | G49, G52 |
| #69 Colour-space example | baseColorFactor, texture and vertex colours. | Factor and texture covered; vertex colour linearity weak. | G25 |
| #76 GLB with external data | A GLB referencing external buffers or images. | Not covered; avoided. | G07 |
| #55 Complex interpolation samples | CUBICSPLINE on skinned assets. | Covered: `animation.skin` and `animation.trs` include CUBICSPLINE. | - |
| #74 Animated Cube rotation direction | Shortest-path slerp question. | Covered: `animation-rotation-slerp`. | - |
| #179 JPEG problems | Assets lacking JFIF, carrying Exif / ICC. | Asset-validity issue; the client rule (ignore ICC / Exif) is not covered. | G44 |
| #134 MorphPrimitivesTest normals | Normals stay intact when a target has no normal deltas. | Asset issue; the rule is #301 case 2 (morph301). | - |
| #84 metallicRoughness encoding | Asset uses sRGB data. | Asset issue; linear decode covered weakly by a reverse mutant. | G55 |
| #286 Texture wrap in TextureLinearInterpolationTest | Asset should clamp. | Asset issue; default REPEAT covered by `sampler.wrap`. | - |
| #31 Point cloud model | A realistic point cloud. | Not a conformance case; POINTS mode is golden only. | G32 |
| #137, #153, #59, #119, #118 | Wrong tangents / normals in existing assets. | Asset bugs; they show why G31 (handedness, green channel) matters. | G31 |
| Sample-Viewer #696 | Tracks #301 results in the Sample Viewer (single-target animation, fit-to-view of an all-zero base). | morph301. | - |
| glTF #2695, #2547, #2154, #2468, #2245, #2651, #2707, PR #2706 | Spec threads behind #312, #283, #316, #317. | See those rows. | - |

Searches used: `gh issue list -R KhronosGroup/glTF-Sample-Assets --state all --limit 300`, plus the bodies and comments of the rows above;
`gh search issues` on glTF-Sample-Viewer and glTF returned only #696 and #619 (a material question, not a test request).

---

## D. Proposed behaviour-list restructuring

### D1. Split coarse ids

| Current id | Proposed ids |
| --- | --- |
| `skinning-joint-matrices` | `skin-joint-matrix-sum`, `skin-ignores-mesh-node-transform`, `skin-ibm-default-identity`, `skin-winding-from-skeleton-determinant`, `skin-attributes-without-skin-rigid`, `skin-weights-normalized-integers`, `skin-second-joint-set`, `skin-zero-weight-components`, `skin-joint-list-order`, `skin-shared-instances`, `morph-before-skin` |
| `negative-determinant-winding` | `winding-global-determinant`, `winding-even-mirrors-cancel`, `winding-animated-sign-change`, `winding-strip-fan-order` |
| `node-transform-order` | `node-trs-order`, `node-hierarchy-product`, `node-shear-preserved`, `node-normal-matrix`, `node-double-precision` |
| `default-scene` | `scene-selected`, `scene-orphan-nodes-not-rendered` |
| `flat-normals-when-absent` | `flat-normals-indexed-reassembly`, `flat-normals-winding-direction`, `flat-normals-strip-fan`, `tangents-ignored-without-normals` |
| `tangent-generation` | `tangent-generation-mikktspace`, `tangent-generation-uses-normal-texcoord-set`, `tangent-generation-mirrored-uv`, `bitangent-handedness-w`, `normal-texture-green-up`, `normal-scale-xy-then-normalize` |
| `vertex-color-multiplication` | `vertex-color-multiplies`, `vertex-color-linear`, `vertex-color-vec3-alpha-one`, `vertex-color-only-set-0` |
| `alpha-source-product` | `alpha-product`, `alpha-mask-greater-or-equal`, `alpha-cutoff-out-of-range`, `alpha-cutoff-ignored-outside-mask`, `alpha-opaque-ignores-alpha`, `alpha-blend-over`, `alpha-texture-linear` |
| `srgb-color-textures` | `srgb-basecolor`, `srgb-emissive`, `linear-metallic-roughness`, `linear-normal`, `linear-occlusion`, `texture-ignored-channels`, `texture-shared-across-transfer-functions`, `image-embedded-colorspace-ignored` |
| `backface-normal-flip` | `backface-normal-flip`, `backface-normal-flip-with-normal-texture` |
| `default-sampler` | `sampler-undefined-repeat`, `sampler-wrap-omitted-repeat`, `sampler-per-texture-not-per-image`, `sampler-mirror-negative` |
| `mipmap-generation` | `mipmap-generation`, `texture-npot` |
| `default-material` | `default-material`, `material-factor-defaults`, `emissive-factor-default-zero`, `material-texcoord-per-slot`, `occlusion-strength-formula`, `occlusion-indirect-only`, `material-shared-across-attribute-sets` |
| `normalized-integer-decoding` | `normalized-unsigned`, `normalized-signed-clamp`, `normalized-divisor` |
| `sparse-substitution` | `sparse-substitution`, `sparse-on-morph-targets`, `sparse-on-indices`, `sparse-on-animation-data`, `sparse-on-normalized`, `sparse-over-strided-base`, `accessor-without-storage-zero` |
| `data-uri`, `external-uri` | `data-uri-base64`, `data-uri-scheme-case`, `data-uri-percent-encoded`, `uri-percent-decoding`, `uri-non-ascii`, `uri-subdirectory`, `image-media-type-sniffing` |
| `glb-container` | `glb-chunk-walk`, `glb-bin-larger-than-buffer`, `glb-unknown-chunks`, `glb-external-resources` |
| `animation-interpolation-math` | `animation-step`, `animation-linear`, `animation-exact-keyframe`, `animation-default-interpolation` |
| `animation-rotation-slerp` | `slerp-shortest-path`, `slerp-dot-zero`, `slerp-dot-clamp`, `slerp-near-one-lerp-renormalize` |
| `animation-cubic-tangents` | `cubic-layout`, `cubic-tangent-time-scale`, `cubic-rotation-no-flip`, `cubic-rotation-renormalize`, `cubic-unused-end-tangents`, `cubic-discontinuous-tangents` |
| `animation-multiple-channels` | `animation-multiple-channels`, `animation-unanimated-properties-retained`, `animation-channel-without-node-ignored`, `animation-weights-on-matrix-node`, `animation-per-instance-weights` |
| `unknown-extensions-ignored` | `unknown-extension-ignored`, `unknown-required-extension-refused`, `unknown-properties-ignored`, `extras-any-type`, `version-forward-compatible`, `min-version-refused` |
| new area "JSON encoding" | `json-integer-forms`, `json-duplicate-keys` |
| new area "Instancing" | `mesh-instancing-transforms`, `mesh-instancing-weights`, `mesh-multiple-primitives` |
| new area "Images" | `png-greyscale`, `png-trns`, `png-bit-depths`, `png-opaque-without-alpha`, `jpeg-opaque`, `jpeg-greyscale`, `image-exif-ignored` |

Core would go from 38 behaviours to about 124 (the table lists 124 ids, including the ones kept). The morph ids are left to morph301.

### D2. Data model changes

1. Add to `SpecItem`: `specLine` (number, checked against the vendored spec in CI so drift is caught), `level`
   (`MUST` / `SHOULD` / `MAY` / `defined-as`), `lens` (1-7) and `source` (issue numbers such as `SA#312`).
   SHOULD and MAY failures should be reported as quality or capability notes, not conformance failures (G21, G36, G48).
2. Add a status **`designed-around`** next to `weak`: the module contains the feature but chooses values that avoid the
   rule. Today these count as covered. Seed list: G33, G07, G08, G13, G31, G54, G67 and the all-zero morph base.
3. Split `weak` into `pair-only`, `implicit` (no mutant isolates it) and `golden-only`, so the coverage page shows which
   weak items could be upgraded with the light gate / highlight gate designs.
4. Record for every comparePair which side is the reference and require that the reference uses none of the features
   under test (lesson 4). A unit test can check this from the two swatches' JSON.
5. Add an **interaction matrix** area: pairs of features (morph x skin, morph x sparse, skin x negative scale, texture
   transform x slot, compression x morph/skin, visibility x skin, instancing x weights). Each cell is an id; most are
   empty today.
6. Policy: a validator *warning* or *info* on a spec-valid asset is recorded in `acceptedIssue` with the spec line that
   makes it valid; it no longer excludes the case.
7. Re-evaluate the n/a items with the `mustRefuse` oracle and the asset-lights staging in mind (version check,
   `normals-renormalized`, `intensity-units`).

---

## Summary counts

84 gap rows (G01-G84): P1 = 21, P2 = 41, P3 = 22. Section B11 (KHR_interactivity) adds 27 rows (I01-I27): P1 = 7, P2 = 12, P3 = 8 (all P1 and P2 rows and the cheap P3 row I21 are implemented; I14, I22-I27 are open or not testable).
