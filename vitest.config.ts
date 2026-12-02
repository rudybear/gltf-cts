import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Several tests generate the whole suite (16 features, ~1800 files) or run the server handler over it;
    // that takes a few seconds locally but can exceed vitest's 5 s default on shared CI runners.
    testTimeout: 60_000,
    hookTimeout: 120_000
  }
});
