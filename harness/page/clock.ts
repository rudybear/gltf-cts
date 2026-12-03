/**
 * Deterministic clock for KHR_interactivity renders. The Khronos Sample Renderer and Babylon.js read `performance.now()` to
 * measure ticks and delays; while a request runs, it returns a counter that only `advance` moves (fixed steps of 1 / tickHz).
 * Three.js does not need it (the adapter's `host.tick(dt)` takes the step explicitly).
 */
let fake = 0;
let installed = false;
const real = performance.now.bind(performance);

export function installClock(): void {
  if (installed) return;
  installed = true;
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
export const stepsOf = (i: { duration: number; tickHz?: number }): { n: number; ms: number } => {
  const hz = i.tickHz ?? 60;
  return { n: Math.ceil(i.duration * hz), ms: 1000 / hz };
};
