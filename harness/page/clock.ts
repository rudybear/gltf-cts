/**
 * Deterministic clock for KHR_interactivity renders. The Khronos Sample Renderer and Babylon.js read `performance.now()` to
 * measure ticks and delays; while a request runs, it returns a counter that only `advance` moves (fixed steps of 1 / tickHz).
 * `Date.now()` is faked with the same counter: Babylon's flow/setDelay (and flow/cancelDelay) are built on `AdvancedTimer`
 * (@babylonjs/core Misc/timer.js), which measures elapsed time with `Date.now()`, not `performance.now()`, so with only
 * `performance.now` faked a delay elapses in WALL-CLOCK time (frames of the harness take as long as SwiftShader needs) and the
 * result depends on how fast the machine renders.
 * Three.js does not need it (the adapter's `host.tick(dt)` takes the step explicitly).
 */
export { stepsOf } from "../steps";
let fake = 0;
let installed = false;
const real = performance.now.bind(performance);
const realDateNow = Date.now.bind(Date);
let epoch = 0;

export function installClock(): void {
  if (installed) return;
  installed = true;
  fake = 0;
  epoch = realDateNow();
  performance.now = () => fake;
  Date.now = () => epoch + fake;
}
export function uninstallClock(): void {
  if (!installed) return;
  installed = false;
  performance.now = real;
  Date.now = realDateNow;
}
export const advance = (ms: number): void => {
  fake += ms;
};
