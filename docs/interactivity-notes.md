## How the tests work

Every asset is a grid of subtests (cells). A cell has a red X plate and a green check plate whose rest position is hidden behind the backplate. The behaviour graph computes the cell's pass boolean itself and only then reveals the check with a core Object Model write, so "graph not run", "graph rejected", "unsupported node" and "wrong result" all leave the red X (red means fail). The pass boolean is also stored in `TestResult_HasPassed_<cell>` (corpus judge protocol; `Positive/<group>/<asset>/test-Json/<asset>.json` and the root `test-index.json` entry make the assets judgeable headlessly) and, per checked row, in `TestResult_Row_<cell>#<k>`.

Three kinds of assets:

- **Math grids** (`interactivity.math.*`): one cell per (operation, overload) with several value rows. Expected values come from an independent reference implementation (`src/features/interactivity/ref.ts`, written from the spec text, int32 with BigInt, binary64 doubles). Hand-built graph JSON because these cells need exact overload forms and NaN / Infinity / -0 constants (JSON has none: `math/NaN`, `math/Inf`, `math/neg` nodes).
- **Flow / state / event grids** (`interactivity.flow`): hand-built graphs; order logs (`log = log * 10 + digit`) and counters compared in the graph; a flow edge only points to a later node, so reading a node's output before it ran uses a `flow/sequence` ("00" runs the later reader, "01" the earlier node).
- **Compiled scenarios** (`interactivity.feature`, `interactivity.flow.compiled`): written as readable TypeScript in `interactivity/tests/*.ts`, compiled with the owner's gltf-interactivity toolchain (`@gltfi/parse-ts` + `@gltfi/ir` + `@gltfi/verify`, vendored tarballs) into committed JSON under `src/features/interactivity/graphs/` by `pnpm interactivity:compile` (`--check` fails when stale). The generator only reads that JSON. These cells are wired to real glTF features: inputs come from `pointer/get` of node TRS, material factors, `KHR_node_visibility`, `KHR_texture_transform`, `KHR_materials_emissive_strength` and camera properties (carrier nodes / materials), and the result is written to a real property of the check plate (translation, `baseColorFactor` of an alphaMode MASK plate, `KHR_node_visibility/visible`, `KHR_texture_transform/offset`), so the check appears only when the real feature chain works.

Transpiler notes (all verified in the emitted graphs): `rt.doN`, `if`, `switch`, `while`, `m.add/mul/sub/dot/rotate3D/not/abs/combine3`, `rt.ptrGet/ptrSet` lower to the exact nodes claimed; consecutive statements in a handler lower to `flow/sequence`. Limitations hit: local `let` assignments and `for` loops are not accepted in hand-written sources (only the emitted forms are), array literals must be numeric constants (`m.combine3` for computed vectors), and `rt.vars` names are only kept through `rt.withId(name, ...)`. Overload-exact tests (every `math/*` overload, `flow/for`, `flow/multiGate`, `flow/waitAll`, delays, events) are therefore hand-built.

## Comparison methods

`int`, `bool`: `math/eq`. `float`, exact: finite non-zero `math/eq`; NaN `math/isNaN`; infinities `math/eq` with a `math/Inf` node; zero with a mandated sign `math/eq(x, 0)` and `math/eq(1 / x, +-Infinity)`. `float`, approximate (transcendentals, matrix inverse, OkLab: the spec says "implementation-defined approximation"): `abs(x - e) <= max(1e-9 * |e|, 1e-12)` via `math/sub`, `math/abs`, `math/le` (relative 1e-9 still separates binary64 from binary32; OkLab uses 1e-6 because the spec allows other matrix constants). Vectors and matrices: `math/extractN` and the scalar comparison of every component. "float" is a binary64 in the spec (l.274), int a two's complement int32 (l.292); the reference uses exact int32 wrap and double semantics.

## Mutants

Graph rewrites (`src/features/interactivity/mutants.ts`) that evaluate a node the way a buggy engine would: wrong operand order, `select` swapped, integer division that floors, `floatToInt` saturating instead of wrapping, `min`/`max` ignoring NaN, `clamp` assuming b <= c, `mix` in offset form, `round` half-up, `neg` losing -0, floored `rem`, unmasked shift counts, NaN comparing equal, `matMul` per element, row-vector `transform`, pointer writes to the wrong property, pointer reads of the wrong property, `not` as identity, `branch` flows swapped, `switch` always default, `while` off by one, `for` ending early, `doN` N + 1, `sequence` reversed, `multiGate` ignoring `isLoop`, `waitAll` one input short, `throttle` never throttling, delays ten times too long, `cancelDelay` ignored, `onStart` order reversed, variable initial values ignored, event payload lost. `tests/interactivity.test.ts` runs every applicable mutant through the reference interpreter and requires a cell to flip (two mutants mirror the interpreter's own deviation and are exempt); the render harness renders them in every engine and requires red.

## Reference interpreter (`@gltfi/runtime` 0.3.0) deviations from the spec

Found by the headless judge (`KNOWN_INTERPRETER_DEVIATIONS` in `tests/interactivity.test.ts` must stay exactly this set):

| node | deviation | spec |
| --- | --- | --- |
| `math/clamp` (all float types, int) | computes `max(b, min(c, a))`: wrong when b > c | l.759-782: `min(max(a, min(b, c)), max(b, c))` |
| `math/mix` | `a + (b - a) * c` (huge / infinite operands differ) and a scalar `c` for vectors and matrices | l.799: `(1 - c) * a + c * b`, `floatN c` |
| `math/transform` | only (float4x4, float3) and (float4x4 / float4) overloads, either operand order; no float2 / float3 overloads | l.1652-1682 |
| `math/inverse` | singular and NaN matrices do not give an all-zero matrix with `isValid` false | l.1779-1799 |
| validator | rejects scalar `float` for `math/length`, `math/normalize`, `math/dot` although `floatN` includes `float` (l.416-418); the whole graph is rejected (GV165) | l.1477-1570 |
| `flow/for` and others | an output flow whose `socket` is omitted (default `in`, l.5398) is not activated for `flow/for`, `flow/sequence`, ... when the flow is queued from `completed`; every graph here writes the socket explicitly | l.5385-5398 |

Also accepted although the spec has only `floatN`: matrix types for `smoothStep`, `rad`, `deg`, trig, hyperbolic, `exp`, `log*`, `sqrt`, `cbrt`, `pow`, `atan2`; vector types for `isNaN` / `isInf`; `float4` for `math/slerp`. The interpreter rejects the spec's `float2`-`float2x2` and `float3`-`float3x3` `math/transform`.

## Not covered in part 1 (for part 2 and future negative tests)

Object Model sweep over every core and extension pointer, `pointer/interpolate`, `animation/*` nodes, `event/onSelect`, `onHoverIn/Out`, `event/stopPropagation` (needs interaction events), `math/random` value distribution and per-activation update (weak range / stability cell only), `math/quatFromDirections` / `quatToAxisAngle` degenerate inputs (axis choice is implementation-defined), `math/slerp` near-parallel / opposite inputs, `math/matDecompose` with shear or negative determinant (the option taken is implementation-defined), custom (non-spec) types and declarations, additional interactivity extensions, multi-graph assets (`graph` selection, isolation of an invalid graph). Invalid-graph rules (spec l.5515-5750: duplicate declarations or types, forward value references, backward flow references, missing sockets, bad configuration, type mismatches) are future negative tests: the expected result is "graph rejected, no behaviour", which cannot be judged with a green check; each needs a mustRefuse-style oracle.
