/**
 * Deterministic clock for KHR_interactivity renders. The Khronos Sample Renderer and Babylon.js read `performance.now()` to
 * measure ticks and delays; while a request runs, it returns a counter that only `advance` moves (fixed steps of 1 / tickHz).
 * Three.js does not need it (the adapter's `host.tick(dt)` takes the step explicitly).
 */
export { stepsOf } from "../steps";
let fake = 0;
let installed = false;
const real = performance.now.bind(performance);

export function installClock(): void {
  if (installed) return;
  installed = true;
  fake = 0;
  performance.now = () => fake;
}
export function uninstallClock(): void {
  if (!installed) return;
  installed = false;
  performance.now = real;
}
export const advance = (ms: number): void => {
  fake += ms;
};
